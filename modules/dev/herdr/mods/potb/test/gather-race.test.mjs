import assert from "node:assert/strict"
import { calls, results, state } from "herdr"
import { mountView, settle, sleep } from "effect-gpui-test"
import Potb from "../main.js"

const HOME_DIR = "/home/test"
const REPO = `${HOME_DIR}/src/widget`

const stored = new Map()
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: (key) => stored.delete(key)
}

const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, shell: false, agent: true }
const zsh = { key: "shell", name: "zsh", icon: null, tint: false, shell: true, agent: false }

const fakeGit = (args = [], cwd = "") => {
  if (cwd !== REPO) return { code: 128, stdout: "", stderr: "fatal: not a git repository" }
  const joined = args.join(" ")
  if (joined === "rev-parse --path-format=absolute --show-toplevel --git-common-dir") return { code: 0, stdout: `${cwd}\n${cwd}/.git\n`, stderr: "" }
  if (joined === "symbolic-ref -q --short HEAD") return { code: 0, stdout: "main\n", stderr: "" }
  if (joined === "worktree list --porcelain") return { code: 0, stdout: `worktree ${cwd}\n`, stderr: "" }
  if (joined === "config --get remote.origin.url") return { code: 0, stdout: "git@github.com:acme/widget.git\n", stderr: "" }
  return { code: 0, stdout: "0\t0\n", stderr: "" }
}
const plainGet = results.get.bind(results)
Object.defineProperty(results, "get", {
  value: (command) => {
    const last = calls.at(-1)
    if (command === "git" && last?.[0] === "exec") return fakeGit(last[1][1], last[1][2]?.cwd ?? "")
    return plainGet(command)
  }
})

const tab = (id) => ({ id, name: "1", named: false, active: false })
const space = (id, name, tabs, folder = HOME_DIR) => ({ id, name, named: true, machine: null, folder, active: id === "h", status: null, index: 1, branch: null, tabs })
const pane = (id, tabId, cwd, program = zsh) => ({
  pane: id,
  terminal: `term-${id}`,
  tab: tabId,
  title: program.name,
  cwd,
  status: program.agent ? "idle" : null,
  program,
  focused: false
})
const terminal = (address) => ({ address, state: "live", labels: {}, parent: null, status: null, name: "", program: null })
const agentOf = (p) => ({
  address: p.terminal,
  pane: p.pane,
  space: state.spaces.find((s) => s.tabs.some((t) => t.id === p.tab))?.id ?? "",
  space_name: "",
  tab: p.tab,
  tab_name: "1",
  status: "idle",
  program: claude,
  title: "",
  pinned: false,
  focused: false
})

const parked = new Map()
let selected = "h"
let made = 0
const sync = () => {
  state.agents = state.panes.filter((p) => p.program.agent).map(agentOf)
  state.terminals = [...state.panes.map((p) => terminal(p.terminal)), ...[...parked.keys()].map(terminal)]
}
const host = (from) => {
  for (const [name, args] of calls.slice(from)) {
    if (name !== "run") continue
    const [command, a] = args
    if (command === "space.new" && a?.name !== "home") {
      made++
      const id = `s${made}`
      const seed = pane(`seed${made}`, `${id}-1`, a.folder)
      state.spaces = [...state.spaces, space(id, a.name, [tab(`${id}-1`)], a.folder)]
      state.panes = [...state.panes, seed]
    } else if (command === "terminal.park") {
      const held = state.panes.find((p) => p.terminal === a.terminal)
      if (!held) continue
      parked.set(a.terminal, held)
      state.panes = state.panes.filter((p) => p !== held)
      state.spaces = state.spaces
        .map((s) => ({ ...s, tabs: s.tabs.filter((t) => t.id !== held.tab) }))
        .filter((s) => s.tabs.length > 0 || s.id === "h")
    } else if (command === "space.select") {
      selected = a.id
    } else if (command === "terminal.keep") {
      const held = parked.get(a.terminal)
      if (!held) continue
      parked.delete(a.terminal)
      const target = state.spaces.find((s) => s.id === selected)
      const id = `${selected}-${target.tabs.length + 1}-${held.pane}`
      state.spaces = state.spaces.map((s) => (s.id === selected ? { ...s, tabs: [...s.tabs, tab(id)] } : s))
      state.panes = [...state.panes, { ...held, tab: id }]
    } else if (command === "tab.close") {
      const gone = state.panes.filter((p) => p.tab === a.id)
      state.panes = state.panes.filter((p) => p.tab !== a.id)
      state.spaces = state.spaces.map((s) => ({ ...s, tabs: s.tabs.filter((t) => t.id !== a.id) }))
      for (const p of gone) parked.delete(p.terminal)
    }
  }
  sync()
}

const shell = pane("ph1", "h1", HOME_DIR)
const first = pane("ph2", "h2", REPO)
const second = pane("ph3", "h3", REPO)
state.spaces = [space("h", "home", [tab("h1"), tab("h2"), tab("h3")])]
state.panes = [shell, first, second]
state.focused = { space: "h", tab: "h1", pane: "ph1", terminal: "term-ph1", shown: null, agent: null, cwd: HOME_DIR, selection: null }
state.layout = { name: "main", children: [{ id: "sidebar", size: { px: 268 } }] }
sync()

const mounted = await mountView(Potb, { view: "sheet-side", part: "tree" })
const rounds = async (count = 6) => {
  for (let round = 0; round < count; round++) {
    const from = calls.length
    await settle(mounted.view, mounted.cx)
    await sleep(30)
    host(from)
  }
}
await rounds()

const spaceNews = () => calls.filter(([name, args]) => name === "run" && args[0] === "space.new" && args[1]?.name !== "home").length

state.panes = state.panes.map((p) => (p === first ? { ...first, program: claude, status: "idle" } : p))
sync()
const start = calls.length
await settle(mounted.view, mounted.cx)
await sleep(30)
assert.equal(spaceNews(), 1, "the first agent asks for the repo space")
state.panes = state.panes.map((p) => (p.pane === "ph3" ? { ...second, program: claude, status: "idle" } : p))
host(start)
await rounds(14)

const where = (address) => state.spaces.find((s) => s.tabs.some((t) => t.id === state.panes.find((p) => p.terminal === address)?.tab))?.id
assert.equal(spaceNews(), 1, `a second agent launched while the first one moves joins the same space, saw ${spaceNews()} space.new`)
assert.equal(where("term-ph2"), "s1", "the first agent lands in the repo space")
assert.equal(where("term-ph3"), "s1", "the second agent lands in the same space")
assert.equal(state.spaces.filter((s) => s.name === "acme/widget").length, 1, "there is one space for the repo")
mounted.view.close(mounted.cx)

console.log("gather race: a second agent started during a move joins the space the first move made")
