import assert from "node:assert/strict"
import { calls, results, sendCommand, state } from "herdr"
import { byId, click, mountView, settle, sleep, until } from "effect-gpui-test"
import { Effect, Gpui, Stream } from "../lib/effect-gpui.js"
import Potb from "../main.js"
import { fallbackSteps, named, plan, targetPlace } from "../new-menu/entry.js"
import { commandsFrom, newTabStream } from "../sheet-tabs/commands.js"

const repoAt = (top) => ({ code: 0, stdout: `${top}\n${top}/.git\n`, stderr: "" })
const notRepo = { code: 128, stdout: "", stderr: "fatal: not a git repository" }

const space = (id, over = {}) => ({
  id,
  name: id,
  named: true,
  machine: null,
  folder: "/work/r",
  active: false,
  status: null,
  tabs: [{ id: `${id}-t`, name: "main", active: true }],
  ...over
})

const setup = (spaces, panes, focused = { space: spaces[0].id, tab: `${spaces[0].id}-t`, pane: "p1" }) => {
  state.spaces = spaces
  state.panes = panes
  state.terminals = []
  state.focused = focused
  state.knownAgents = [{
    key: "claude",
    name: "Claude",
    icon: null,
    tint: false,
    tile: null,
    color: null,
    shell: false,
    agent: true,
    run: ["claude"],
    installed: true
  }]
  calls.length = 0
}

const pane = (id, tab, cwd) => ({ pane: id, tab, terminal: `term-${id}`, cwd, focused: true, zoomed: false, program: null })

const runs = () => calls.filter(([name, args]) => name === "run" && /^(tab|space)\.new$/.test(args[0])).map(([, args]) => args)

const launched = async (props, id) => {
  const mounted = await mountView(Potb, { view: "new-menu", ...props })
  await settle(mounted.view, mounted.cx)
  await sleep(20)
  const root = mounted.view.render(mounted.cx)
  click(byId(root, id), mounted.cx)
  await until(() => runs().length > 0, "a new tab or space command", 2000)
  mounted.view.close(mounted.cx)
  return runs()
}

results.set("git", repoAt("/work/r"))

setup([space("s1", { name: "r", active: true }), space("s2", { name: "other", folder: "/work/r" })], [pane("p1", "s1-t", "/work/r/sub")])
assert.deepEqual(
  await launched({}, "terminal"),
  [["tab.new", { space: "s1", folder: "/work/r/sub", focus: true }]],
  "the terminal row opens a tab in the space that holds the focused repo"
)

setup([space("s1", { name: "home", active: true, folder: "/home/u" })], [pane("p1", "s1-t", "/work/r")])
assert.deepEqual(
  await launched({}, "terminal"),
  [["tab.new", { space: "s1", folder: "/work/r", focus: true }]],
  "a shell in a repo with no space opens in home and creates no space"
)

setup([space("s1", { name: "r", active: true })], [pane("p1", "s1-t", "/work/r")])
assert.deepEqual(
  await launched({}, "claude"),
  [["tab.new", { space: "s1", folder: "/work/r", argv: ["claude"], focus: true, name: "Claude" }]],
  "an agent row keeps its tab name and argv"
)

setup([space("s1", { name: "home", active: true, folder: "/home/u" })], [pane("p1", "s1-t", "/work/r")])
assert.deepEqual(
  await launched({}, "claude"),
  [["space.new", { name: "r", folder: "/work/r", argv: ["claude"], focus: true, tab: "Claude" }]],
  "an agent in a repo with no space names the new space after the repo and the first tab after the agent"
)

results.set("git", notRepo)
setup([space("h", { name: "home", active: true, folder: "/home/u" })], [pane("p1", "h-t", "/tmp/x")])
assert.deepEqual(
  await launched({}, "terminal"),
  [["tab.new", { space: "h", folder: "/tmp/x", focus: true }]],
  "outside a repo the tab goes to the home space"
)

setup([space("s1", { active: true })], [pane("p1", "s1-t", "/tmp/x")])
assert.deepEqual(
  await launched({}, "terminal"),
  [["space.new", { name: "home", folder: "/tmp/x", focus: true }]],
  "outside a repo with no home space creates it"
)

const homeSpace = (over = {}) => space("h", { name: "home", active: true, folder: "/home/u", ...over })

results.set("git", repoAt("/elsewhere"))
setup([homeSpace()], [pane("p1", "h-t", "/work/r")])
assert.deepEqual(
  await launched({ folder: "/elsewhere" }, "terminal"),
  [["tab.new", { space: "h", folder: "/elsewhere", focus: true }]],
  "a menu opened for a folder uses that folder, not the focused pane"
)

results.set("git", repoAt("/work/r"))
setup([homeSpace(), space("s2", { name: "r", folder: "/work/r" })], [pane("p1", "h-t", "/home/u"), pane("p2", "s2-t", "/work/r")])
assert.deepEqual(
  await launched({ space: "s2" }, "terminal"),
  [["tab.new", { space: "s2", folder: "/work/r", focus: true }]],
  "a menu opened for a space uses that space's folder, not the focused pane"
)

const planned = (wish) => Effect.runPromise(plan(wish).pipe(Effect.provide(Gpui.hostLayer)))

setup([space("s1", { name: "r", active: true })], [pane("p1", "s1-t", "/work/r/deep")])
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s1", folder: "/work/r/deep", focus: true } }],
  "potb.new-tab opens a shell tab in the repo space of the focused pane"
)

results.set("git", repoAt("/work/new"))
setup([homeSpace()], [pane("p1", "h-t", "/work/new")])
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "h", folder: "/work/new", focus: true } }],
  "potb.new-tab in a repo without a space opens a shell in home and creates no space"
)
assert.deepEqual(
  await planned({ fallback: "menu", name: "Claude", argv: ["claude"] }),
  [{ name: "space.new", args: { name: "new", folder: "/work/new", argv: ["claude"], focus: true, tab: "Claude" } }],
  "an agent in a repo without a space creates the repo space"
)

setup(
  [homeSpace(), space("s9", { name: "new", folder: "/work/new" })],
  [pane("p1", "h-t", "/work/new"), pane("p9", "s9-t", "/work/new")]
)
assert.deepEqual(
  await planned({ fallback: "menu", name: "Claude", argv: ["claude"] }),
  [{ name: "tab.new", args: { space: "s9", folder: "/work/new", argv: ["claude"], focus: true, name: "Claude" } }],
  "an agent launched while a move has just made the repo space (its seed shell still there) joins that space"
)

setup([homeSpace(), space("r1", { machine: "box", folder: "/srv" })], [pane("p1", "h-t", "/home/u"), pane("p2", "r1-t", "/srv")], {
  space: "r1",
  tab: "r1-t",
  pane: "p2"
})
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "r1", folder: "/srv", focus: true } }],
  "potb.new-tab follows the machine of the focused pane"
)

setup([space("s1", { name: "new", active: true, folder: "/work/r" })], [])
state.focused = null
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s1", folder: "/work/r", focus: true } }],
  "without a focused pane the space folder is used"
)

setup([space("s1", { active: true, folder: "" })], [])
state.focused = null
assert.deepEqual(await planned({ fallback: "tab" }), [{ name: "tab.new", args: {} }], "no folder to resolve falls back to tab.new")
assert.deepEqual(
  await planned({ fallback: "tab", name: "Claude", argv: ["claude"] }),
  [{ name: "tab.new", args: { name: "Claude", argv: ["claude"] } }],
  "the tab fallback keeps the name and argv"
)

const places = [space("a", { active: true }), space("b", { machine: "box", folder: "/srv" })]
assert.deepEqual(
  fallbackSteps({ machine: null, fallback: "menu", name: "Claude", argv: ["claude"] }, places),
  [{ name: "tab.new", args: { space: "a", name: "Claude", argv: ["claude"] } }],
  "the menu fallback keeps the old tab.new rule"
)
assert.deepEqual(
  fallbackSteps({ machine: "box", fallback: "menu" }, places),
  [{ name: "tab.new", args: { space: "b" } }],
  "the menu fallback picks a space on the chosen machine"
)
assert.deepEqual(
  fallbackSteps({ machine: "far", fallback: "menu", name: "Claude" }, places),
  [{ name: "space.new", args: { machine: "far", tab: "Claude" } }],
  "the menu fallback starts a space on a machine with none"
)

assert.deepEqual(
  named([{ name: "tab.new", args: { folder: "/x" } }, { name: "space.new", args: { folder: "/x" } }], "Claude"),
  [{ name: "tab.new", args: { folder: "/x", name: "Claude" } }, { name: "space.new", args: { folder: "/x", tab: "Claude" } }],
  "the agent name goes to the tab, or the first tab of a new space"
)

assert.deepEqual(
  targetPlace({ machine: "box" }, places, [], { space: "a", tab: "a-t", pane: "p1" }),
  { machine: "box", folder: "/srv" },
  "a chosen machine uses its own space, not the focused pane on another machine"
)

const fed = (commands) => Effect.runPromise(Stream.runCollect(Stream.take(newTabStream(commandsFrom(commands)), 2)))
const queue = ["focus", "new-tab", "other", "new-tab"]
assert.deepEqual([...(await fed(async () => queue.shift()))], ["new-tab", "new-tab"], "only new-tab commands reach the mod")
assert.deepEqual([...(await Effect.runPromise(Stream.runCollect(commandsFrom(null))))], [], "no host command source ends quietly")

let gitAt = null
const plainGet = results.get.bind(results)
Object.defineProperty(results, "get", {
  value: (command) => {
    const last = calls.at(-1)
    if (command === "git" && gitAt !== null && last?.[0] === "exec") return gitAt(last[1][2]?.cwd ?? "")
    return plainGet(command)
  }
})
const execsOn = (machine) => calls.filter(([name, args]) => name === "exec" && (args[2]?.on ?? null) === machine)

results.set("git", repoAt("/work/r"))
setup([space("s1", { name: "r", active: true }), space("r1", { machine: "box", folder: "/srv" })], [pane("p1", "s1-t", "/work/r"), pane("p2", "r1-t", "/srv")])
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s1", folder: "/work/r", focus: true } }]
)
assert.deepEqual(execsOn("box"), [], "a local new tab never runs git on another machine")

setup([space("s1", { name: "r", active: true, folder: "/home/u" })], [pane("p1", "s1-t", "/work/r")], { space: "s1", tab: "s1-t", pane: null })
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s1", folder: "/work/r", focus: true } }],
  "a focused pane with no folder falls back to the first terminal of the space, not its start folder"
)

gitAt = (cwd) => (cwd === "/gone" ? Promise.reject(new Error("the folder is gone")) : cwd.startsWith("/work/r") ? repoAt("/work/r") : notRepo)
setup([homeSpace(), space("s2", { name: "r", folder: "/gone", tabs: [] })], [pane("p1", "h-t", "/work/r")])
assert.deepEqual(
  await planned({ fallback: "tab", argv: ["claude"] }),
  [{ name: "tab.new", args: { folder: "/work/r", argv: ["claude"] } }],
  "an agent in a repo whose owner may be a space that failed to resolve gets a plain tab in its folder, not a second space"
)
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "h", folder: "/work/r", focus: true } }],
  "a shell opens in home whatever failed to resolve, since it creates no space"
)

setup([homeSpace(), space("s2", { name: "stale", folder: "/gone", tabs: [] })], [pane("p1", "h-t", "/work/r")])
assert.deepEqual(
  await planned({ fallback: "tab", argv: ["claude"] }),
  [{ name: "space.new", args: { name: "r", folder: "/work/r", argv: ["claude"], focus: true } }],
  "a space that failed to resolve outside the repo and not named after it does not stop the repo space"
)

const agentPane = (id, tab, cwd) => ({ ...pane(id, tab, cwd), program: { key: "claude", name: "Claude", icon: null, tint: false, shell: false, agent: true } })
gitAt = (cwd) => (cwd.startsWith("/work/r") ? repoAt("/work/r") : notRepo)
setup(
  [homeSpace(), space("s2", { name: "misc", named: false, folder: "/tmp", tabs: [{ id: "s2-t", name: "1", active: true }] })],
  [pane("p1", "h-t", "/work/r"), pane("p2", "s2-t", "/work/r/a"), agentPane("p3", "s2-t", "/work/r/b")]
)
assert.deepEqual(
  await planned({ fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s2", folder: "/work/r", focus: true } }],
  "a space whose first terminal is in the repo and that holds an agent there owns the repo"
)

gitAt = () => Promise.reject(new Error("git is gone"))
setup([homeSpace(), space("s2", { name: "r", folder: "/work/r" })], [pane("p1", "h-t", "/home/u"), pane("p2", "s2-t", "/work/r")])
assert.deepEqual(
  await planned({ space: "s2", tab: "s2-t", fallback: "tab" }),
  [{ name: "tab.new", args: { space: "s2" } }],
  "New tab on the menu of a tab in another space falls back to that space"
)

gitAt = (cwd) => (cwd === "/work/r" ? repoAt("/work/r") : cwd === "/work/cv" ? repoAt("/work/cv") : notRepo)
setup(
  [space("s1", { name: "r", active: true, tabs: [{ id: "s1-t", name: "1", active: true }, { id: "s1-t2", name: "2", active: false }] }), homeSpace({ active: false })],
  [pane("p1", "s1-t", "/work/r"), pane("p2", "s1-t2", "/work/cv"), pane("p3", "h-t", "/home/u")]
)
assert.deepEqual(
  await launched({ view: "menu", tab: "tab", target: { id: "s1-t2", space: "s1" } }, "mi-1"),
  [["tab.new", { space: "h", folder: "/work/cv", focus: true }]],
  "New tab on a tab's menu routes the folder of that tab"
)

const gate = Promise.withResolvers()
gitAt = () => gate.promise
setup([homeSpace()], [pane("p1", "h-t", "/work/cv")])
const tabs = await mountView(Potb, { view: "sheet-tabs" })
await settle(tabs.view, tabs.cx)
sendCommand("new-tab")
await sleep(30)
sendCommand("new-tab")
await sleep(30)
gate.resolve(repoAt("/work/cv"))
await until(() => runs().length > 0, "the first new tab", 2000)
await sleep(60)
assert.equal(runs().length, 1, "a second press while the first is still planned starts no second space")
sendCommand("new-tab")
await until(() => runs().length > 1, "a later press", 2000)
tabs.view.close(tabs.cx)
