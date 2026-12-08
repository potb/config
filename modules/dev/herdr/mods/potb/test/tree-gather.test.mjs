import assert from "node:assert/strict"
import { calls, results, state } from "herdr"
import { childrenOf, fakeContext, idOf, mountView, settle, sleep } from "effect-gpui-test"
import Potb from "../main.js"
import { placeKey } from "../repo/repo.js"
import { gatherStep, initial } from "../sheet-side/tree.js"

const HOME_DIR = "/home/test"
const REPO = `${HOME_DIR}/src/widget`

const stored = new Map([
  ["tree.moves", JSON.stringify([{ terminal: "term-lost", target: "gone", origin: "h" }, { terminal: "term-dead", target: "gone", origin: "h" }])]
])
globalThis.localStorage = {
  getItem: (key) => stored.get(key) ?? null,
  setItem: (key, value) => stored.set(key, value),
  removeItem: (key) => stored.delete(key)
}

const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, shell: false, agent: true }
const zsh = { key: "shell", name: "zsh", icon: null, tint: false, shell: true, agent: false }

const OTHER = `${HOME_DIR}/src/gadget`

const fakeGit = (args = [], cwd = "") => {
  if (cwd !== REPO && cwd !== OTHER) return { code: 128, stdout: "", stderr: "fatal: not a git repository" }
  const joined = args.join(" ")
  if (joined === "rev-parse --path-format=absolute --show-toplevel --git-common-dir") return { code: 0, stdout: `${cwd}\n${cwd}/.git\n`, stderr: "" }
  if (joined === "symbolic-ref -q --short HEAD") return { code: 0, stdout: "main\n", stderr: "" }
  if (joined === "worktree list --porcelain") return { code: 0, stdout: `worktree ${cwd}\n`, stderr: "" }
  if (joined === "config --get remote.origin.url") return { code: 0, stdout: `git@github.com:acme/${cwd === REPO ? "widget" : "gadget"}.git\n`, stderr: "" }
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
const terminal = (address, live = true) => ({ address, state: live ? "live" : "dead", labels: {}, parent: null, status: null, name: "", program: null })
const terminalsOf = (panes) => [...panes.map((p) => terminal(p.terminal)), terminal("term-dead", false)]

const shell = pane("ph1", "h1", HOME_DIR)
const repoShell = pane("ph2", "h2", REPO)
state.spaces = [space("h", "home", [tab("h1"), tab("h2")])]
state.panes = [shell, repoShell]
state.agents = []
state.terminals = [...terminalsOf(state.panes), terminal("term-lost")]
state.focused = { space: "h", tab: "h1", pane: "ph1", terminal: "term-ph1", shown: null, agent: null, cwd: HOME_DIR, selection: null }
state.layout = { name: "main", children: [{ id: "sidebar", size: { px: 268 } }] }

const mounted = await mountView(Potb, { view: "sheet-side", part: "tree" })
const rounds = async (count = 6) => {
  for (let round = 0; round < count; round++) {
    await settle(mounted.view, mounted.cx)
    await sleep(30)
  }
}
const moves = (from = 0) =>
  calls.slice(from).filter(([name, args]) => name === "run" && /^(terminal|tab|space|pane)\./.test(args[0]) && args[1]?.name !== "home").map(([, args]) => args)

await rounds()
assert.deepEqual(
  moves(),
  [["space.select", { id: "h" }], ["terminal.keep", { terminal: "term-lost", place: "tab" }]],
  "a journaled terminal still running without a pane is kept again at start, a dead one is dropped, and nothing else moves"
)
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [], "the journal is emptied")

const typed = pane("ph2", "h2", REPO, claude)
const agentOf = (p, spaceId) => ({
  address: p.terminal,
  pane: p.pane,
  space: spaceId,
  space_name: "",
  tab: p.tab,
  tab_name: "1",
  status: "idle",
  program: claude,
  title: "",
  pinned: false,
  focused: true
})
state.focused = { ...state.focused, tab: "h2", pane: "ph2", terminal: "term-ph2", cwd: REPO }
await rounds()
let from = calls.length
state.panes = [shell, typed]
state.agents = [agentOf(typed, "h")]
await rounds()
assert.deepEqual(
  moves(from),
  [["space.new", { name: "acme/widget", folder: REPO, focus: false }]],
  "claude typed in a home shell inside a repo with no space creates the repo space in the background"
)

from = calls.length
const seedPane = pane("p5", "s5-1", REPO)
state.spaces = [...state.spaces, space("s5", "acme/widget", [tab("s5-1")], REPO)]
state.panes = [shell, typed, seedPane]
state.terminals = terminalsOf(state.panes)
await rounds()
assert.deepEqual(moves(from), [["terminal.park", { terminal: "term-ph2" }]], "once the space shows, the agent's terminal is parked")
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [{ terminal: "term-ph2", target: "s5", origin: "h" }], "and journaled")

from = calls.length
state.spaces = [space("h", "home", [tab("h1")]), space("s5", "acme/widget", [tab("s5-1")], REPO)]
state.panes = [shell, seedPane]
state.agents = []
await rounds()
assert.deepEqual(
  moves(from),
  [["space.select", { id: "s5" }], ["terminal.keep", { terminal: "term-ph2", place: "tab" }]],
  "once no pane holds it, it is kept as a tab of the repo space"
)

from = calls.length
const moved = { ...typed, tab: "s5-2" }
state.spaces = [space("h", "home", [tab("h1")]), space("s5", "acme/widget", [tab("s5-1"), tab("s5-2")], REPO)]
state.panes = [shell, seedPane, moved]
state.agents = [agentOf(moved, "s5")]
state.terminals = terminalsOf(state.panes)
await rounds()
assert.deepEqual(
  moves(from),
  [["tab.close", { id: "s5-1" }], ["space.select", { id: "s5" }], ["pane.focus", { terminal: "term-ph2" }]],
  "once it lands, the idle seed shell closes and the view follows the agent"
)
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [], "the journal is emptied")

from = calls.length
state.spaces = [space("h", "home", [tab("h1")]), space("s5", "acme/widget", [tab("s5-2")], REPO)]
state.panes = [{ ...shell, cwd: REPO }, moved]
state.terminals = terminalsOf(state.panes)
await rounds()
assert.deepEqual(moves(from), [], "a home shell that goes into the repo afterwards stays")
mounted.view.close(mounted.cx)

const world = {
  ...initial,
  loaded: true,
  panesLoaded: true,
  terminalsLoaded: true,
  agentsLoaded: true,
  spaces: [{ id: "h", name: "home", named: true, machine: null, folder: HOME_DIR, active: true, status: null, tabs: [{ id: "h2", name: "1", named: false }] }],
  panes: [typed],
  agents: [agentOf(typed, "h")],
  places: { [placeKey(null, HOME_DIR)]: null, [placeKey(null, REPO)]: { repo: { key: placeKey(null, `${REPO}/.git`), name: "acme/widget", top: REPO, main: REPO, branch: "main", worktree: false }, ahead: 0, behind: 0 } },
  slots: [{ name: null, layout: "ready" }],
  snapshot: { agents: [] }
}
assert.deepEqual(gatherStep({ ...world, live: false }).commands, [], "a copy that is not live never moves a tab")
const cold = gatherStep({ ...world, live: true, snapshot: null, agents: [], agentsLoaded: false })
assert.equal(cold.model.snapshot, null, "no first snapshot is taken before the agents are loaded")
const warm = gatherStep({ ...cold.model, agents: world.agents, agentsLoaded: true })
assert.equal(warm.model.move, null, "an agent already running when the view mounts is not moved once the agents load")
assert.deepEqual(warm.model.snapshot, { agents: world.agents.map((agent) => agent.address) })
for (const flag of ["panesLoaded", "terminalsLoaded"]) {
  assert.equal(gatherStep({ ...world, live: true, snapshot: null, [flag]: false }).model.snapshot, null, `no first snapshot before ${flag}`)
}
assert.ok(gatherStep({ ...world, live: true }).model.move, "the live copy does")
const busy = {
  ...world,
  live: true,
  move: { token: 1, phase: "seed", tries: 0, repo: "other", name: "other", folder: "/x", target: null, before: ["h"], seed: null, items: [], focus: null }
}
const second = gatherStep(busy)
assert.equal(second.model.move?.repo, "other", "a second trigger waits while a move is in flight")
assert.deepEqual(second.commands, [])
assert.equal(
  gatherStep({ ...world, live: true, slots: [{ name: null, layout: "loading" }] }).model.move,
  null,
  "nothing moves while this machine's layout is not ready"
)

const held = []
const timed = fakeContext()
const realTimer = timed.timer
timed.timer = {
  after(ms, handler, opts) {
    if (ms < 1000) return realTimer.after(ms, handler, opts)
    let done = false
    const task = { cancel: () => (done = true), is_done: () => done }
    held.push({ ms, task, run: () => (done ? undefined : ((done = true), handler(timed))) })
    return task
  },
  every: (ms, handler, opts) => realTimer.every(ms, handler, opts)
}
const fire = (ms) => {
  const due = held.filter((entry) => entry.ms === ms && !entry.task.is_done())
  for (const entry of due) entry.run()
  return due.length
}
const keepsOf = (from = 0, address = "") => moves(from).filter(([name, args]) => name === "terminal.keep" && args.terminal === address)

const seed = pane("p5", "s5-1", REPO)
const stray = pane("ph3", "h3", HOME_DIR)
const owner = space("s5", "acme/widget", [tab("s5-1")], REPO)
state.spaces = [space("h", "home", [tab("h1"), tab("h2"), tab("h3")]), owner]
state.panes = [shell, repoShell, stray, seed]
state.agents = []
state.terminals = terminalsOf(state.panes)
state.focused = { space: "h", tab: "h1", pane: "ph1", terminal: "term-ph1", shown: null, agent: null, cwd: HOME_DIR, selection: null }
stored.set("tree.moves", "[]")
const again = await mountView(Potb, { view: "sheet-side", part: "tree" }, timed)
const turns = async (count = 6) => {
  for (let round = 0; round < count; round++) {
    await settle(again.view, again.cx)
    await sleep(30)
  }
}
await turns()

from = calls.length
state.panes = [shell, typed, stray, seed]
state.agents = [agentOf(typed, "h")]
await turns()
assert.deepEqual(moves(from), [["terminal.park", { terminal: "term-ph2" }]], "an agent typed in a home shell of an owned repo is parked")
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [{ terminal: "term-ph2", target: "s5", origin: "h" }])

from = calls.length
assert.ok(fire(3000) > 0, "the park phase arms a move timer")
await turns()
assert.deepEqual(moves(from), [], "a park that never shows ends the move when its timer fires, with nothing kept")
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [], "and empties the journal")

const late = pane("ph3", "h3", REPO, claude)
state.spaces = [space("h", "home", [tab("h1"), tab("h3")]), owner]
state.panes = [shell, late, seed]
state.agents = [agentOf(late, "h")]
state.terminals = terminalsOf(state.panes)
from = calls.length
await turns()
assert.deepEqual(moves(from), [["terminal.park", { terminal: "term-ph3" }]], "the next agent starts a new move once the stalled one ended")

state.spaces = [space("h", "home", [tab("h1")]), owner]
state.panes = [shell, seed]
state.agents = []
from = calls.length
await turns()
assert.equal(keepsOf(from, "term-ph3").length, 1, "once parked, it is kept in the repo space")

assert.ok(fire(15000) > 0, "the poll timer runs while the move is in flight")
await turns()
from = calls.length
assert.ok(fire(3000) > 0, "a keep that never lands expires")
await turns()
assert.equal(keepsOf(from, "term-ph3").length, 1, "and the keep is tried once more")
from = calls.length
assert.ok(fire(3000) > 0, "the second keep expires too")
await turns()
assert.equal(keepsOf(from, "term-ph3").length, 1, "the fallback keeps the terminal once, and recovery does not repeat it in the same breath")
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [{ terminal: "term-ph3", target: null, origin: "h" }], "the fallback journals it")

from = calls.length
assert.ok(fire(15000) > 0, "the next poll fires")
await turns()
assert.deepEqual(
  moves(from).filter(([name]) => name !== "pane.focus"),
  [["space.select", { id: "h" }], ["terminal.keep", { terminal: "term-ph3", place: "tab" }]],
  "a poll keeps a journaled terminal still running without a pane"
)
assert.deepEqual(JSON.parse(stored.get("tree.moves") ?? "null"), [], "and empties the journal")
again.view.close(again.cx)

const earlier = { terminal: "term-old", target: null, origin: "h" }
const ownedSpace = { id: "s5", name: "acme/widget", named: true, machine: null, folder: REPO, active: false, status: null, tabs: [{ id: "s5-1", name: "1", named: false }] }
const owned = { ...world, live: true, journal: [earlier], spaces: [...world.spaces, ownedSpace], panes: [typed, seedPane] }
const parking = gatherStep(owned)
assert.equal(parking.model.move?.phase, "park", "an agent in a home shell of an owned repo starts a park")
assert.deepEqual(
  parking.model.journal,
  [earlier, { terminal: "term-ph2", target: "s5", origin: "h" }],
  "a new move adds its terminals to the journal and keeps an entry an earlier fallback left"
)
const landedPane = { ...typed, tab: "s5-2" }
const done = gatherStep({
  ...parking.model,
  move: { ...parking.model.move, phase: "keep" },
  spaces: [{ ...world.spaces[0], tabs: [] }, { ...ownedSpace, tabs: [...ownedSpace.tabs, { id: "s5-2", name: "1", named: false }] }],
  panes: [landedPane, seedPane],
  agents: [agentOf(landedPane, "s5")]
})
assert.equal(done.model.move, null, "the move ends once the terminal lands")
assert.deepEqual(done.model.journal, [earlier], "and clears only its own terminals from the journal")

const idsOf = (element) =>
  typeof element === "string" ? [] : [...(idOf(element) ? [idOf(element)] : []), ...childrenOf(element).flatMap(idsOf)]
const widgetKey = placeKey(null, `${REPO}/.git`)
const gadgetKey = placeKey(null, `${OTHER}/.git`)
const lines = (view) =>
  idsOf(view.view.render(view.cx)).filter((id) => /^tree-(group|row)-/.test(id)).map((id) => id.replace(/^tree-(group|row)-/, ""))

const homeShell = pane("ph1", "h1", HOME_DIR)
const agentPane = pane("pw1", "w1", REPO, claude)
const shellPane = pane("pw2", "w2", REPO)
const widgetSpace = space("s6", "acme/widget", [tab("w1"), tab("w2")], REPO)
state.spaces = [space("h", "home", [tab("h1")]), widgetSpace]
state.panes = [homeShell, agentPane, shellPane]
state.agents = [agentOf(agentPane, "s6")]
state.terminals = terminalsOf(state.panes)
state.focused = { space: "s6", tab: "w2", pane: "pw2", terminal: "term-pw2", shown: null, agent: null, cwd: REPO, selection: null }
stored.set("tree.moves", "[]")
const third = await mountView(Potb, { view: "sheet-side", part: "tree" })
const steps = async (count = 6) => {
  for (let round = 0; round < count; round++) {
    await settle(third.view, third.cx)
    await sleep(30)
  }
}
await steps()
assert.deepEqual(lines(third), [widgetKey, "term-pw1", "term-pw2", "term-ph1"], "a shell opened in the repo space shows under its header")

from = calls.length
const wentAway = { ...shellPane, cwd: OTHER }
state.panes = [homeShell, agentPane, wentAway]
await steps()
assert.deepEqual(moves(from), [], "a shell that goes into another repo moves nothing")
assert.deepEqual(lines(third), [widgetKey, "term-pw1", "term-pw2", "term-ph1"], "and still shows under the header of its space, with no header for the other repo")

from = calls.length
const launched = { ...wentAway, title: claude.name, status: "idle", program: claude }
state.panes = [homeShell, agentPane, launched]
state.agents = [agentOf(agentPane, "s6"), agentOf(launched, "s6")]
await steps()
assert.deepEqual(
  moves(from),
  [["space.new", { name: "acme/gadget", folder: OTHER, focus: false }]],
  "an agent launched in that shell creates the space of its repo in the background"
)

from = calls.length
const gadgetSeed = pane("pg1", "g1", OTHER)
state.spaces = [...state.spaces, space("s7", "acme/gadget", [tab("g1")], OTHER)]
state.panes = [homeShell, agentPane, launched, gadgetSeed]
state.terminals = terminalsOf(state.panes)
await steps()
assert.deepEqual(moves(from), [["terminal.park", { terminal: "term-pw2" }]], "then parks the agent's terminal")

from = calls.length
state.spaces = [space("h", "home", [tab("h1")]), { ...widgetSpace, tabs: [tab("w1")] }, space("s7", "acme/gadget", [tab("g1")], OTHER)]
state.panes = [homeShell, agentPane, gadgetSeed]
state.agents = [agentOf(agentPane, "s6")]
await steps()
assert.deepEqual(moves(from), [["space.select", { id: "s7" }], ["terminal.keep", { terminal: "term-pw2", place: "tab" }]], "and keeps it in the new space")

from = calls.length
const arrived = { ...launched, tab: "g2" }
state.spaces = [space("h", "home", [tab("h1")]), { ...widgetSpace, tabs: [tab("w1")] }, space("s7", "acme/gadget", [tab("g1"), tab("g2")], OTHER)]
state.panes = [homeShell, agentPane, gadgetSeed, arrived]
state.agents = [agentOf(agentPane, "s6"), agentOf(arrived, "s7")]
state.terminals = terminalsOf(state.panes)
await steps()
assert.deepEqual(
  moves(from),
  [["tab.close", { id: "g1" }], ["space.select", { id: "s7" }], ["pane.focus", { terminal: "term-pw2" }]],
  "once it lands, the seed shell closes and the view follows the agent"
)

state.spaces = [space("h", "home", [tab("h1")]), { ...widgetSpace, tabs: [tab("w1")] }, space("s7", "acme/gadget", [tab("g2")], OTHER)]
state.panes = [homeShell, agentPane, arrived]
state.terminals = terminalsOf(state.panes)
await steps()
assert.deepEqual(lines(third), [widgetKey, "term-pw1", gadgetKey, "term-pw2", "term-ph1"], "the agent now shows under the header of its new space")

from = calls.length
state.panes = [homeShell, agentPane, { ...arrived, cwd: REPO }]
await steps()
assert.deepEqual(moves(from), [], "an agent that goes elsewhere after its launch moves nothing")
assert.deepEqual(lines(third), [widgetKey, "term-pw1", gadgetKey, "term-pw2", "term-ph1"], "and stays under its space")
third.view.close(third.cx)
