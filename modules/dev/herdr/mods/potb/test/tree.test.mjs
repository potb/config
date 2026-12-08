import assert from "node:assert/strict"
import { calls, results, state } from "herdr"
import { click, find, idOf, listenerOf, mountView, settle, sleep, textOf } from "effect-gpui-test"
import Potb from "../main.js"
import { placeKey } from "../repo/repo.js"
import { tabLabel } from "../sheet-side/common.js"
import { aloneKey, headerFolder, homeKey, labelsFor, treeOf } from "../sheet-side/tree-model.js"
import { homeDue, initial, placesOf, routeStepsOf } from "../sheet-side/tree.js"

const HOME_DIR = "/home/test"
const CONFIG = `${HOME_DIR}/projects/potb/config`
const SECOND = `${HOME_DIR}/projects/demo/second`
const THIRD = `${HOME_DIR}/projects/demo/third`
const WORKTREE = `${HOME_DIR}/worktrees/config-demo`
const DOWNLOADS = `${HOME_DIR}/Downloads`

const program = (key, name, agent) => ({ key, name, icon: null, tint: false, shell: !agent, agent })
const claude = program("claude", "Claude Code", true)
const zsh = program("shell", "zsh", false)

const tab = (id, name = id.slice(-1)) => ({ id, name, named: false, active: false })
const spaces = [
  { id: "s1", name: "config", named: false, machine: null, folder: HOME_DIR, active: true, status: null, tabs: [tab("t1"), tab("t2"), tab("t3")] },
  { id: "s2", name: "config-wt-demo", named: true, machine: null, folder: WORKTREE, active: false, status: null, tabs: [tab("t4")] },
  { id: "s3", name: "demo/third", named: true, machine: null, folder: THIRD, active: false, status: null, tabs: [tab("t5")] },
  { id: "s4", name: "Downloads", named: false, machine: null, folder: DOWNLOADS, active: false, status: null, tabs: [tab("t6")] }
]
const pane = (id, tabId, cwd, prog, focused = false) => ({
  pane: id,
  terminal: `term-${id}`,
  tab: tabId,
  title: prog.name,
  cwd,
  status: prog.agent ? "idle" : null,
  program: prog,
  focused
})
const panes = [
  pane("p1", "t1", CONFIG, claude, true),
  pane("p2", "t1", CONFIG, zsh),
  pane("p3", "t2", CONFIG, zsh),
  pane("p4", "t3", SECOND, zsh),
  pane("p5", "t4", WORKTREE, zsh),
  pane("p6", "t5", THIRD, zsh),
  pane("p7", "t6", DOWNLOADS, zsh)
]
const agents = [
  {
    address: "term-p1",
    pane: "p1",
    space: "s1",
    space_name: "config",
    tab: "t1",
    tab_name: "1",
    status: "idle",
    program: claude,
    title: "Claude Code",
    pinned: false,
    focused: true
  }
]

const repo = (name, common, top, main, branch) => ({
  key: placeKey(null, common),
  name,
  top,
  main,
  branch,
  worktree: top !== main
})
const configRepo = repo("potb/config", `${CONFIG}/.git`, CONFIG, CONFIG, "master")
const repos = {
  [CONFIG]: configRepo,
  [WORKTREE]: repo("potb/config", `${CONFIG}/.git`, WORKTREE, CONFIG, "demo/sidebar-wt"),
  [SECOND]: repo("demo/second", `${SECOND}/.git`, SECOND, SECOND, "main"),
  [THIRD]: repo("demo/third", `${THIRD}/.git`, THIRD, THIRD, "main")
}
const places = Object.fromEntries([
  ...Object.entries(repos).map(([folder, r]) => [placeKey(null, folder), { repo: r, ahead: 0, behind: 0 }]),
  [placeKey(null, DOWNLOADS), null],
  [placeKey(null, HOME_DIR), null]
])

const input = { spaces, panes, agents, terminals: [], places, remote: [], narrow: false, seen: {}, now: 0, pins: {} }

const labels = (items) => items.map((item) => `${item.agent.program?.name}@${item.agent.tab}`)
const shape = (tree) =>
  tree.sections.map((section) => ({
    machine: section.machine,
    groups: section.groups.map((group) => ({
      name: group.name,
      home: group.home,
      rows: labels(group.rows),
      worktrees: group.worktrees.map((wt) => ({ branch: wt.branch, rows: labels(wt.rows) }))
    }))
  }))

const tree = treeOf(input)
assert.deepEqual(shape(tree), [
  {
    machine: null,
    groups: [
      { name: "potb/config", home: false, rows: ["Claude Code@t1", "zsh@t2", "zsh@t3"], worktrees: [] },
      { name: "config-wt-demo", home: false, rows: ["zsh@t4"], worktrees: [] },
      { name: "demo/third", home: false, rows: ["zsh@t5"], worktrees: [] },
      { name: "Downloads", home: false, rows: ["zsh@t6"], worktrees: [] }
    ]
  }
], "each row sits under the header of its space: the repo a space owns, else the space's own name, in order of first tab")
assert.ok(
  tree.sections[0]?.groups.every((group) => group.name !== "demo/second"),
  "a shell of the config space that went into another repo stays under config, and that repo gets no header of its own"
)

const WORKTREE_TAB = tab("t7")
const withWorktree = treeOf({
  ...input,
  spaces: [{ ...spaces[0], tabs: [...spaces[0].tabs, WORKTREE_TAB] }, ...spaces.slice(1)],
  panes: [...panes, pane("p9", "t7", WORKTREE, zsh)]
})
assert.deepEqual(
  shape(withWorktree)[0]?.groups[0],
  { name: "potb/config", home: false, rows: ["Claude Code@t1", "zsh@t2", "zsh@t3"], worktrees: [{ branch: "demo/sidebar-wt", rows: ["zsh@t7"] }] },
  "a row of the space in a worktree of its own repo sits under that worktree's sub-header"
)

const agentAway = treeOf({ ...input, panes: [pane("p1", "t1", SECOND, claude, true), ...panes.slice(1)] })
assert.deepEqual(
  shape(agentAway)[0]?.groups.find((group) => group.rows.includes("Claude Code@t1"))?.rows,
  ["Claude Code@t1", "zsh@t2", "zsh@t3"],
  "an agent that goes into another repo after its launch stays with the rows of its space"
)
const namedAway = treeOf({ ...input, panes: [...panes.slice(0, 5), pane("p6", "t5", SECOND, claude), panes[6]] })
assert.deepEqual(
  shape(namedAway)[0]?.groups[2],
  { name: "demo/third", home: false, rows: ["Claude Code@t5"], worktrees: [] },
  "a space named after its repo keeps its header when its only terminal goes into another repo"
)

const handNamed = { ...spaces[0], name: "config", named: true, folder: CONFIG }
const handAgent = { ...agents[0], address: "term-p3", pane: "p3", tab: "t2" }
const handCd = treeOf({
  ...input,
  spaces: [handNamed, ...spaces.slice(1)],
  panes: [pane("p1", "t1", SECOND, zsh), pane("p3", "t2", CONFIG, claude, true), ...panes.slice(3)],
  agents: [handAgent]
})
assert.deepEqual(
  shape(handCd)[0]?.groups[0],
  { name: "potb/config", home: false, rows: ["zsh@t1", "Claude Code@t2", "zsh@t3"], worktrees: [] },
  "a space opened in a repo and named by hand keeps that repo's header when its first shell goes into another repo"
)

const homeSpace0 ={ id: "h", name: "home", named: true, machine: null, folder: HOME_DIR, active: false, status: null, tabs: [tab("th")] }
const homeCd = treeOf({ ...input, spaces: [homeSpace0, ...spaces], panes: [pane("p0", "th", SECOND, zsh), ...panes] })
assert.deepEqual(
  shape(homeCd)[0]?.groups.at(-1),
  { name: "", home: true, rows: ["zsh@th"], worktrees: [] },
  "a home shell that goes into a repo stays with the home rows"
)
assert.deepEqual(tree.pinned, [], "nothing is pinned")

const named = labelsFor(tree.entries, tree.leads, spaces, { "term-p1": "Fix the login page" })
assert.equal(named.get("term-p3")?.label, "zsh", "a shell in an unnamed tab is named after its program, as in the tab bar")
assert.equal(named.get("term-p1")?.label, "Fix the login page", "an agent with no telling title takes its session title, as in the tab bar")
assert.equal(
  tabLabel({ name: "1", named: false, title: "Claude Code", terminal: "term-p1", program: "Claude Code", key: "claude", session: "Fix the login page" }),
  "Fix the login page",
  "the tab bar computes the same name"
)

const config = tree.sections[0]?.groups[0]
assert.equal(config?.owner, "s1", "the space whose first terminal is in the repo and that holds an agent there owns its header")
assert.equal(tree.sections[0]?.groups[2]?.owner, "s3", "so does a space named after the repo")
const strayed = treeOf({ ...input, spaces: [spaces[3]], panes: [pane("p7", "t6", CONFIG, zsh)], agents: [] }).sections[0]
assert.deepEqual(
  strayed?.groups.map((group) => [group.name, group.owner, labels(group.rows)]),
  [["Downloads", "s4", ["zsh@t6"]]],
  "a space outside any repo whose shell went into a repo keeps its own header, and that repo gets none"
)
assert.deepEqual(config?.spaces, ["s1"], "the config header holds the rows of its space only")
assert.equal(tree.sections[0]?.groups[1]?.owner, "s2", "a space in a repo it does not own has a header of its own")
const twin = { ...spaces[1], id: "s8", name: "potb/config", tabs: [tab("t8")] }
const merged = treeOf({ ...input, spaces: [...spaces, twin], panes: [...panes, pane("p8", "t8", CONFIG, zsh)] }).sections[0]
assert.deepEqual(merged?.groups[0]?.spaces, ["s1", "s8"], "two herdr spaces that own the same repo merge under one header")
assert.deepEqual(merged?.loose.map((space) => space.id), ["s8"], "and the second one gets a line of its own")

assert.deepEqual(tree.sections[0]?.loose.map((space) => space.id), [], "every space with a row has a header")
const empty = { id: "s5", name: "empty", named: true, machine: null, folder: HOME_DIR, active: false, status: null, tabs: [] }
assert.deepEqual(
  treeOf({ ...input, spaces: [...spaces, empty] }).sections[0]?.loose.map((space) => space.id),
  ["s5"],
  "a space with no terminal still has a line"
)
const worktreeOnly = treeOf({ ...input, spaces: [{ ...spaces[1], name: "potb/config" }], panes: [panes[4]], agents: [] }).sections[0]?.groups[0]
assert.equal(worktreeOnly?.rows.length, 0)
assert.equal(headerFolder(worktreeOnly), CONFIG, "+ on a repo header opens at the main checkout, not in a worktree")

const plusSteps = (over) => routeStepsOf({ ...initial, ...over }, configRepo.key)
assert.deepEqual(
  plusSteps({ spaces: [{ ...spaces[1], name: "potb/config" }], panes: [panes[4]], places: { [placeKey(null, WORKTREE)]: places[placeKey(null, WORKTREE)] } }),
  [{ name: "tab.new", args: { space: "s2", folder: CONFIG, focus: true } }],
  "+ on a repo whose terminals are all in worktrees opens in its repo space"
)
const SOURCE = `${CONFIG}/src`
assert.deepEqual(
  plusSteps({
    spaces: [{ ...spaces[0], name: "potb/config", named: true }],
    panes: [pane("p1", "t1", SOURCE, zsh)],
    places: { [placeKey(null, SOURCE)]: { repo: configRepo, ahead: 0, behind: 0 }, [placeKey(null, HOME_DIR)]: null }
  }),
  [{ name: "tab.new", args: { space: "s1", folder: CONFIG, focus: true } }],
  "+ on a repo whose terminals sit in a subfolder opens in its repo space"
)

const homeSpace = { id: "h", name: "home", named: true, machine: null, folder: HOME_DIR, active: false, status: null, tabs: [tab("th")] }
assert.deepEqual(
  routeStepsOf({ ...initial, spaces: [homeSpace, spaces[0]], panes: [pane("p0", "th", SECOND, zsh), ...panes.slice(0, 4)], agents, places }, placeKey(null, `${SECOND}/.git`)),
  [],
  "a repo reached only by shells of other spaces has no header, so no + either"
)
assert.deepEqual(
  routeStepsOf({ ...initial, spaces: [homeSpace, spaces[0]], panes: [pane("p0", "th", SECOND, zsh), ...panes.slice(0, 4)], agents, places }, homeKey(null)),
  [],
  "the home rows have no header, so no + either"
)
assert.deepEqual(
  routeStepsOf({ ...initial, spaces: [spaces[1]], panes: [panes[4]], places }, aloneKey("s2")),
  [{ name: "tab.new", args: { space: "s2", folder: WORKTREE, focus: true } }],
  "+ on the header of a space that owns no repo opens in that space"
)

assert.deepEqual(
  routeStepsOf({ ...initial, spaces: [spaces[3]], panes: [panes[6]], places }, aloneKey("s4")),
  [{ name: "tab.new", args: { space: "s4", folder: DOWNLOADS, focus: true } }],
  "+ on a space outside any repo opens in that space"
)

const ready = { ...initial, slots: [{ name: null, layout: "ready" }], homeAt: -10000, homeFolder: "/home/me" }
const asSpace = (space) => ({ ...space, tabs: space.tabs.map(({ id, name, named }) => ({ id, name, named })) })
assert.equal(homeDue({ ...ready, spaces: spaces.map(asSpace) }, 0), true, "home is created even when this machine has other spaces")
assert.equal(homeDue({ ...ready, homeFolder: "", spaces: spaces.map(asSpace) }, 0), false, "home waits for the home folder so it never opens in the focused folder")
assert.equal(
  homeDue({ ...ready, spaces: [...spaces, { ...empty, name: "home" }].map(asSpace) }, 0),
  false,
  "and not when home exists"
)

const pending = treeOf({ ...input, places: { ...places, [placeKey(null, THIRD)]: undefined }, now: 1000, seen: { [placeKey(null, THIRD)]: 0 } })
assert.ok(
  pending.sections[0]?.groups.every((group) => !labels(group.rows).includes("zsh@t5")),
  "a tab whose folder is not resolved yet stays hidden for a moment"
)
const late = treeOf({ ...input, places: { ...places, [placeKey(null, THIRD)]: undefined }, now: 2000, seen: { [placeKey(null, THIRD)]: 0 } })
assert.deepEqual(
  late.sections[0]?.groups.filter((group) => group.alone).map((group) => [group.name, labels(group.rows)]),
  [["config-wt-demo", ["zsh@t4"]], ["demo/third", ["zsh@t5"]], ["Downloads", ["zsh@t6"]]],
  "then shows under its space name until it resolves"
)
const homeFolderKey = placeKey(null, HOME_DIR)
const folderPending = treeOf({ ...input, places: { ...places, [homeFolderKey]: undefined }, now: 1000, seen: { [homeFolderKey]: 0 } })
assert.ok(
  folderPending.sections[0]?.groups.every((group) => !group.spaces.includes("s1")),
  "a tab whose space folder is not resolved yet stays hidden for a moment, even when its own folder is"
)
const folderLate = treeOf({ ...input, places: { ...places, [homeFolderKey]: undefined }, now: 2000, seen: { [homeFolderKey]: 0 } })
assert.deepEqual(
  shape(folderLate)[0]?.groups[0],
  { name: "potb/config", home: false, rows: ["Claude Code@t1", "zsh@t2", "zsh@t3"], worktrees: [] },
  "then shows under the header of its space"
)
assert.equal(
  placesOf({ ...initial, spaces: [spaces[0]], panes: panes.slice(0, 4) }).get(homeFolderKey),
  null,
  "the folder of each space is resolved, next to the folders of its panes"
)

const pinned = treeOf({ ...input, agents: agents.map((agent) => ({ ...agent, pinned: true })) })
assert.deepEqual(labels(pinned.pinned), ["Claude Code@t1"], "a pinned agent leaves its repo for the pinned group")
assert.deepEqual(labels(pinned.sections[0]?.groups[0]?.rows ?? []), ["zsh@t2", "zsh@t3"])

const remote = treeOf({
  ...input,
  remote: ["box"],
  spaces: [...spaces, { id: "box/s9", name: "home", named: true, machine: "box", folder: "/home/me", active: false, status: null, tabs: [tab("box/t9")] }],
  panes: [...panes, { ...pane("box/p9", "box/t9", "/home/me", zsh), terminal: "box/term-p9" }],
  places: { ...places, [placeKey("box", "/home/me")]: null }
})
assert.deepEqual(remote.sections.map((section) => section.machine), [null, "box"], "this machine first, then the remote machines")
assert.deepEqual(shape(remote)[1]?.groups, [{ name: "", home: true, rows: ["zsh@box/t9"], worktrees: [] }])

const boxRepo = { ...configRepo, key: placeKey("box", `${CONFIG}/.git`) }
const remoteRepo = treeOf({
  ...input,
  remote: ["box"],
  spaces: [
    ...spaces,
    { id: "box/s9", name: "potb/config", named: true, machine: "box", folder: CONFIG, active: false, status: null, tabs: [tab("box/t9"), tab("box/t10")] },
    { id: "box/s10", name: "box", named: false, machine: "box", folder: "/home/me", active: false, status: null, tabs: [tab("box/t11")] }
  ],
  panes: [
    ...panes,
    { ...pane("box/p9", "box/t9", CONFIG, zsh), terminal: "box/term-p9" },
    { ...pane("box/p10", "box/t10", "/home/me", zsh), terminal: "box/term-p10" },
    { ...pane("box/p11", "box/t11", CONFIG, zsh), terminal: "box/term-p11" }
  ],
  places: { ...places, [placeKey("box", CONFIG)]: { repo: boxRepo, ahead: 0, behind: 0 }, [placeKey("box", "/home/me")]: null }
})
assert.deepEqual(
  shape(remoteRepo)[1]?.groups,
  [
    { name: "potb/config", home: false, rows: ["zsh@box/t9", "zsh@box/t10"], worktrees: [] },
    { name: "", home: true, rows: ["zsh@box/t11"], worktrees: [] }
  ],
  "on a remote machine too a row sits under its space: a shell of the repo space that left the repo stays, one of another space that went in stays out"
)

const GIT = new Map([
  [CONFIG, { common: `${CONFIG}/.git`, branch: "master", origin: "git@github.com:potb/config.git" }],
  [WORKTREE, { common: `${CONFIG}/.git`, branch: "demo/sidebar-wt", origin: "git@github.com:potb/config.git" }],
  [SECOND, { common: `${SECOND}/.git`, branch: "main", origin: "https://github.com/demo/second.git" }],
  [THIRD, { common: `${THIRD}/.git`, branch: "main", origin: "git@github.com:demo/third.git" }]
])
const NOT_A_REPO = { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git\n" }
const fakeGit = (args = [], cwd = "") => {
  const found = GIT.get(cwd)
  if (!found) return NOT_A_REPO
  const joined = args.join(" ")
  if (joined === "rev-parse --path-format=absolute --show-toplevel --git-common-dir") return { code: 0, stdout: `${cwd}\n${found.common}\n`, stderr: "" }
  if (joined === "symbolic-ref -q --short HEAD") return { code: 0, stdout: `${found.branch}\n`, stderr: "" }
  if (joined === "worktree list --porcelain") return { code: 0, stdout: `worktree ${CONFIG}\n\nworktree ${WORKTREE}\n`, stderr: "" }
  if (joined === "config --get remote.origin.url") return { code: 0, stdout: `${found.origin}\n`, stderr: "" }
  if (joined === "rev-list --left-right --count HEAD...@{upstream}") return { code: 0, stdout: cwd === CONFIG ? "2\t1\n" : "0\t0\n", stderr: "" }
  return { code: 2, stdout: "", stderr: `unexpected git ${joined}` }
}
const plainGet = results.get.bind(results)
Object.defineProperty(results, "get", {
  value: (command) => {
    const last = calls.at(-1)
    if (command === "git" && last?.[0] === "exec") return fakeGit(last[1][1], last[1][2]?.cwd ?? "")
    return plainGet(command)
  }
})

state.spaces = [...spaces, empty].map((space, index) => ({ ...space, index: index + 1, branch: null }))
state.panes = panes
state.agents = agents
state.terminals = []
state.focused = { space: "s1", tab: "t1", pane: "p1", terminal: "term-p1", shown: null, agent: null, cwd: CONFIG, selection: null }
state.layout = { name: "main", children: [{ id: "sidebar", size: { px: 268 } }] }

const mounted = await mountView(Potb, { view: "sheet-side", part: "tree" })
for (let round = 0; round < 6; round++) {
  await settle(mounted.view, mounted.cx)
  await sleep(30)
}
const resolved = calls.filter(([name, args]) => name === "exec" && args[1][0] === "rev-parse").map(([, args]) => args[2].cwd)
assert.deepEqual([...resolved].sort(), [...new Set(resolved)].sort(), "each folder is resolved once")
assert.ok([CONFIG, SECOND, WORKTREE, THIRD, DOWNLOADS].every((folder) => resolved.includes(folder)), "every tab folder is resolved")
const root = mounted.view.render(mounted.cx)
const text = textOf(root)
const order = ["potb/config", "Claude Code", "config-wt-demo", "demo/third", "Downloads", "empty"]
const at = order.map((word) => text.indexOf(word))
assert.ok(at.every((index) => index >= 0), `the tree shows ${order.join(", ")}: ${text}`)
assert.deepEqual([...at].sort((a, b) => a - b), at, `in that order: ${text}`)
assert.doesNotMatch(text, /\bhome\b|Agents|Error|Defect/, "no home label, no agents heading and no failure")
assert.match(text, /↑2/, "the repo header shows the ahead count of its main checkout")

const byKey = (id) => find(root, (element) => idOf(element) === id)
const thirdKey = placeKey(null, `${THIRD}/.git`)
assert.ok(listenerOf(byKey(`tree-group-${configRepo.key}`), "on_mouse_down", "right"), "an owned header opens its space menu")
assert.equal(byKey(`tree-group-${placeKey(null, `${SECOND}/.git`)}`), undefined, "a repo reached only by a shell that went into it has no header")
assert.equal(byKey("tree-space-s4"), undefined, "a space outside any repo has a header, not a second line")
const downloads = byKey(`tree-group-${aloneKey("s4")}`)
assert.ok(listenerOf(downloads, "on_mouse_down", "right"), "its header opens its space menu")
assert.ok(listenerOf(byKey(`tree-group-${aloneKey("s2")}`), "on_mouse_down", "right"), "so does the header of a space in a repo it does not own")
for (const id of ["s5"]) {
  const line = byKey(`tree-space-${id}`)
  assert.ok(line, `space ${id} has a line`)
  assert.ok(listenerOf(line, "on_mouse_down", "right"), `space ${id} opens its space menu`)
  assert.ok(listenerOf(line, "on_mouse_down", "left"), `space ${id} can be dragged`)
}

const beforeFold = calls.length
click(byKey(`tree-fold-${thirdKey}`), mounted.cx)
await settle(mounted.view, mounted.cx)
assert.deepEqual(calls.slice(beforeFold).filter(([name]) => name === "run"), [], "the fold button selects nothing")
assert.equal(
  find(mounted.view.render(mounted.cx), (element) => idOf(element) === "tree-row-term-p6"),
  undefined,
  "it folds the header"
)
click(byKey(`tree-fold-${thirdKey}`), mounted.cx)
await settle(mounted.view, mounted.cx)

const pointer = { click_count: 1, position: { x: 3, y: 4 }, local_position: { x: 1, y: 2 }, bounds: { x: 0, y: 0, width: 10, height: 10 }, modifiers: {} }
const mouse = async (id, method, button) => {
  const element = find(mounted.view.render(mounted.cx), (candidate) => idOf(candidate) === id)
  const listener = listenerOf(element, method, button)
  assert.equal(typeof listener, "function", `${id} listens with ${method} ${button ?? ""}`)
  listener({ ...pointer, button, pressed_button: button }, { stop_propagation() {} })
  await settle(mounted.view, mounted.cx)
}
const rowShown = (id) => find(mounted.view.render(mounted.cx), (element) => idOf(element) === id) !== undefined
const beforePress = calls.length
await mouse(`tree-group-${thirdKey}`, "on_mouse_down", "left")
await mouse(`tree-group-${thirdKey}`, "on_mouse_up", "left")
assert.deepEqual(calls.slice(beforePress).filter(([name]) => name === "run"), [], "a click on an owned header selects nothing")
assert.equal(rowShown("tree-row-term-p6"), false, "it folds the header")
await mouse(`tree-group-${thirdKey}`, "on_mouse_down", "left")
await mouse(`tree-group-${thirdKey}`, "on_mouse_up", "left")
assert.equal(rowShown("tree-row-term-p6"), true, "a second click unfolds it")
const beforeDrag = calls.length
await mouse(`tree-group-${thirdKey}`, "on_mouse_down", "left")
await mouse(`tree-group-${configRepo.key}`, "on_mouse_move")
await mouse(`tree-group-${configRepo.key}`, "on_mouse_up", "left")
assert.deepEqual(
  calls.slice(beforeDrag).filter(([name]) => name === "run").map(([, args]) => args[0]),
  ["space.move"],
  "a drag from one header to another moves the space"
)
assert.ok(rowShown("tree-row-term-p6") && rowShown("tree-row-term-p1"), "and folds neither header")

const add =find(root, (element) => idOf(element) === `tree-add-${configRepo.key}`)
assert.ok(add, "the repo header has a + button")
const before = calls.length
click(add, mounted.cx)
await settle(mounted.view, mounted.cx)
const routed = calls.slice(before).filter(([name]) => name === "run").map(([, args]) => args)
assert.deepEqual(routed, [["tab.new", { space: "s1", folder: CONFIG, focus: true }]], "+ opens a tab in the space that owns the repo")

const row = find(root, (element) => idOf(element) === "tree-row-term-p7")
assert.ok(row, "the row under the Downloads header is drawn")
const beforeRow = calls.length
click(row, mounted.cx)
await settle(mounted.view, mounted.cx)
const focused = calls.slice(beforeRow).filter(([name]) => name === "run").map(([, args]) => args)
assert.deepEqual(focused, [["space.select", { id: "s4" }], ["pane.focus", { pane: "p7" }]], "a row selects its space and focuses its pane")

const MUSIC = `${HOME_DIR}/Music`
state.spaces = state.spaces.filter((space) => space.id !== "s4")
state.panes = panes.filter((p) => p.pane !== "p7")
for (let round = 0; round < 4; round++) {
  await settle(mounted.view, mounted.cx)
  await sleep(30)
}
const dropped = mounted.view.render(mounted.cx)
assert.equal(find(dropped, (element) => idOf(element) === "tree-row-term-p7"), undefined, "a space removed after the mount loses its rows")
assert.equal(find(dropped, (element) => idOf(element) === `tree-group-${aloneKey("s4")}`), undefined, "and its header")
state.spaces = [...state.spaces, { id: "s6", name: "Music", named: false, machine: null, folder: MUSIC, active: false, status: null, index: 6, branch: null, tabs: [tab("t8")] }]
state.panes = [...state.panes, pane("p8", "t8", MUSIC, zsh)]
for (let round = 0; round < 8; round++) {
  await settle(mounted.view, mounted.cx)
  await sleep(30)
}
const grown = mounted.view.render(mounted.cx)
assert.ok(find(grown, (element) => idOf(element) === "tree-row-term-p8"), `a space added after the mount shows its rows: ${textOf(grown)}`)
assert.match(textOf(grown), /Music/, "under its own header")
assert.deepEqual(
  calls.filter(([name, args]) => name === "run" && /^terminal\.|^tab\.close/.test(args[0])),
  [],
  "nothing in this window moves a tab"
)
mounted.view.close(mounted.cx)
