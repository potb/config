import assert from "node:assert/strict"
import "effect-gpui-test"
import { advance, begin, expire, nextMove, ownerOf, recover } from "../repo/gather.js"
import { placeKey } from "../repo/repo.js"

const REPO = "/src/widget"
const WORKTREE = "/wt/widget-feature"
const OTHER = "/src/gadget"
const HOME_DIR = "/home/me"

const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, shell: false, agent: true }
const zsh = { key: "shell", name: "zsh", icon: null, tint: false, shell: true, agent: false }

const repo = (name, common, top, main) => ({ key: placeKey(null, common), name, top, main, branch: "main", worktree: top !== main })
const widget = repo("acme/widget", `${REPO}/.git`, REPO, REPO)
const gadget = repo("acme/gadget", `${OTHER}/.git`, OTHER, OTHER)
const places = {
  [placeKey(null, REPO)]: { repo: widget, ahead: 0, behind: 0 },
  [placeKey(null, WORKTREE)]: { repo: { ...widget, top: WORKTREE, worktree: true }, ahead: 0, behind: 0 },
  [placeKey(null, OTHER)]: { repo: gadget, ahead: 0, behind: 0 },
  [placeKey(null, HOME_DIR)]: null,
  [placeKey("box", REPO)]: { repo: { ...widget, key: placeKey("box", `${REPO}/.git`) }, ahead: 0, behind: 0 },
  [placeKey("box", OTHER)]: { repo: { ...gadget, key: placeKey("box", `${OTHER}/.git`) }, ahead: 0, behind: 0 }
}

const tab = (id, name = "1", named = false) => ({ id, name, named })
const space = (id, name, tabs, over = {}) => ({ id, name, named: true, machine: null, folder: HOME_DIR, active: false, status: null, tabs, ...over })
const pane = (id, tabId, cwd, program = zsh, over = {}) => ({
  pane: id,
  terminal: `term-${id}`,
  tab: tabId,
  title: program.name,
  cwd,
  status: null,
  program,
  focused: false,
  ...over
})
const agent = (p, spaceId) => ({
  address: p.terminal,
  pane: p.pane,
  space: spaceId,
  space_name: "",
  tab: p.tab,
  tab_name: "",
  status: "idle",
  program: claude,
  title: "",
  pinned: false,
  focused: false
})
const live = (panes) => panes.flatMap((p) => (p.terminal ? [{ address: p.terminal, live: true, pinned: false, parent: null, status: null, name: "", program: p.program }] : []))
const world = (spaces, panes, agents = [], extra = []) => ({ spaces, panes, agents, terminals: [...live(panes), ...extra], places, failed: [] })

const home = space("h", "home", [tab("h1"), tab("h2"), tab("h3", "notes", true)])
const homePanes = [pane("ph1", "h1", HOME_DIR), pane("ph2", "h2", REPO), pane("ph3", "h3", WORKTREE)]

const owner = space("s1", "acme/widget", [tab("s1-1")], { folder: REPO })
const ownerPanes = [pane("ps1", "s1-1", REPO, claude)]

const mixed = space("s2", "mixed", [tab("s2-1"), tab("s2-2"), tab("s2-3"), tab("s2-4")], { named: false })
const mixedPanes = [
  pane("pm1", "s2-1", OTHER),
  pane("pm2", "s2-2", REPO),
  pane("pm3", "s2-2", REPO),
  pane("pm4", "s2-3", REPO),
  pane("pm5", "s2-3", OTHER),
  { pane: "pm6", terminal: null, tab: "s2-4", title: "mod", cwd: null, status: null, program: null, focused: false }
]
const remote = space("box/s3", "box", [tab("box/t1")], { machine: "box", folder: REPO })
const remotePanes = [pane("box/p1", "box/t1", REPO)]

const all = world([home, owner, mixed, remote], [...homePanes, ...ownerPanes, ...mixedPanes, ...remotePanes], [agent(ownerPanes[0], "s1")])

assert.equal(ownerOf(all, widget), "s1", "the space named after the repo with its first terminal there owns it")

const quietHome = world([home], homePanes)
const baseline = nextMove(quietHome, null)
assert.equal(baseline.move, null, "the first look only records what is there")
assert.deepEqual(baseline.snapshot, { agents: [] }, "the snapshot holds the agents seen so far, nothing else")

const cd = nextMove(world([home], [homePanes[0], pane("ph2", "h2", OTHER), homePanes[2]]), baseline.snapshot)
assert.equal(cd.move, null, "a shell that goes into a repo moves nothing")

const typed = pane("ph2", "h2", REPO, claude)
const seeded = nextMove(world([home], [homePanes[0], typed, homePanes[2]], [agent(typed, "h")]), baseline.snapshot)
assert.deepEqual(
  seeded.move,
  { repo: widget, machine: null, target: null, items: [{ terminal: "term-ph2", space: "h", tab: "h2", name: null }] },
  "an agent started in a home shell in a repo with no space asks for the repo space and moves its own tab only"
)
assert.equal(nextMove(world([home], [homePanes[0], typed, homePanes[2]], [agent(typed, "h")]), seeded.snapshot).move, null, "that agent is handled once")

const ownedBase = nextMove(world([home, owner], [...homePanes, ...ownerPanes], [agent(ownerPanes[0], "s1")]), null)
const intoOwner = nextMove(
  world([home, owner], [homePanes[0], typed, homePanes[2], ...ownerPanes], [agent(ownerPanes[0], "s1"), agent(typed, "h")]),
  ownedBase.snapshot
)
assert.deepEqual(intoOwner.move?.target, "s1", "an agent started outside the repo space moves into it")
assert.deepEqual(intoOwner.move?.items.map((item) => item.tab), ["h2"], "alone: other tabs in the repo stay where they are")

const config = space("s1", "acme/widget", [tab("s1-1"), tab("s1-2")], { folder: REPO })
const strayShell = pane("ps2", "s1-2", OTHER)
const configBase = nextMove(world([home, config], [...homePanes, ...ownerPanes, strayShell], [agent(ownerPanes[0], "s1")]), null)
const strayAgent = pane("ps2", "s1-2", OTHER, claude)
const launched = nextMove(
  world([home, config], [...homePanes, ...ownerPanes, strayAgent], [agent(ownerPanes[0], "s1"), agent(strayAgent, "s1")]),
  configBase.snapshot
)
assert.deepEqual(
  launched.move,
  { repo: gadget, machine: null, target: null, items: [{ terminal: "term-ps2", space: "s1", tab: "s1-2", name: null }] },
  "an agent launched in a repo space from a shell that went into another repo asks for that repo's space"
)
const gadgetSpace = space("s7", "acme/gadget", [tab("s7-1")], { folder: OTHER })
const gadgetPanes = [pane("p7", "s7-1", OTHER)]
const gadgetBase = nextMove(world([home, config, gadgetSpace], [...homePanes, ...ownerPanes, strayShell, ...gadgetPanes], [agent(ownerPanes[0], "s1")]), null)
assert.equal(
  nextMove(
    world([home, config, gadgetSpace], [...homePanes, ...ownerPanes, strayAgent, ...gadgetPanes], [agent(ownerPanes[0], "s1"), agent(strayAgent, "s1")]),
    gadgetBase.snapshot
  ).move?.target,
  "s7",
  "and moves into it when it exists"
)
const lone = space("s1", "acme/widget", [tab("s1-1")], { folder: REPO })
const loneCd = [pane("ps1", "s1-1", OTHER)]
const loneBase = nextMove(world([home, lone], [...homePanes, ...loneCd]), null)
const loneAgent = pane("ps1", "s1-1", OTHER, claude)
const loneWorld = world([home, lone], [...homePanes, loneAgent], [agent(loneAgent, "s1")])
assert.deepEqual(
  nextMove(loneWorld, loneBase.snapshot).move,
  { repo: gadget, machine: null, target: null, items: [{ terminal: "term-ps1", space: "s1", tab: "s1-1", name: null }] },
  "an agent launched from the only shell of a repo space, after a cd into another repo, asks for that repo's space"
)
assert.equal(ownerOf(loneWorld, gadget), null, "and that agent does not make the repo space the owner of the other repo")
assert.equal(ownerOf(loneWorld, widget), "s1", "which still owns its own repo")
const unnamedLone = { ...lone, name: "widget", named: false }
const unnamedWorld = world([home, unnamedLone], [...homePanes, loneAgent], [agent(loneAgent, "s1")])
assert.equal(
  nextMove(unnamedWorld, nextMove(world([home, unnamedLone], [...homePanes, ...loneCd]), null).snapshot).move?.repo,
  gadget,
  "so does one from a space opened in a repo that herdr named itself"
)

const ownBase = nextMove(world([home, config], [...homePanes, ...ownerPanes, pane("ps2", "s1-2", REPO)], [agent(ownerPanes[0], "s1")]), null)
const ownAgent = pane("ps2", "s1-2", REPO, claude)
assert.equal(
  nextMove(world([home, config], [...homePanes, ...ownerPanes, ownAgent], [agent(ownerPanes[0], "s1"), agent(ownAgent, "s1")]), ownBase.snapshot).move,
  null,
  "an agent launched in the repo of its own space stays"
)
const worktreeAgent = pane("ps2", "s1-2", WORKTREE, claude)
assert.equal(
  nextMove(world([home, config], [...homePanes, ...ownerPanes, worktreeAgent], [agent(ownerPanes[0], "s1"), agent(worktreeAgent, "s1")]), ownBase.snapshot).move,
  null,
  "so does one launched in a worktree of that repo"
)
const wandered = pane("ps1", "s1-1", OTHER, claude)
assert.equal(
  nextMove(world([home, config], [...homePanes, wandered, strayShell], [agent(wandered, "s1")]), configBase.snapshot).move,
  null,
  "an agent that goes into another repo after its launch stays"
)

const multi = space("h", "home", [tab("h1"), tab("h2")])
const multiPanes = [homePanes[0], typed, pane("ph4", "h2", REPO)]
const multiBase = nextMove(world([multi], [homePanes[0], homePanes[1], multiPanes[2]]), null)
assert.equal(nextMove(world([multi], multiPanes, [agent(typed, "h")]), multiBase.snapshot).move, null, "an agent in a tab of several panes stays")

const before = nextMove(quietHome, null)
const appeared = nextMove(world([home, owner], [...homePanes, ...ownerPanes], [agent(ownerPanes[0], "s1")]), before.snapshot)
assert.equal(appeared.move, null, "a repo that gains a space moves no other tab into it")

const plainOwner = space("s1", "acme/widget", [tab("s1-1")], { folder: REPO })
const away = [pane("ps1", "s1-1", HOME_DIR)]
const awayBase = nextMove(world([home, plainOwner], [...homePanes, ...away]), null)
const back = nextMove(world([home, plainOwner], [...homePanes, pane("ps1", "s1-1", REPO)]), awayBase.snapshot)
assert.equal(back.move, null, "a repo space whose shell comes back into the repo moves nothing")

const boxGadget = space("box/h", "acme/gadget", [tab("box/t1"), tab("box/t2")], { machine: "box", folder: OTHER })
const remoteOnly = world([boxGadget], [pane("box/p1", "box/t1", OTHER), pane("box/p2", "box/t2", REPO)])
const remoteBase = nextMove(remoteOnly, null)
const remoteTyped = pane("box/p2", "box/t2", REPO, claude)
const boxWidget = places[placeKey("box", REPO)].repo
const remoteMove = nextMove(world(remoteOnly.spaces, [remoteOnly.panes[0], remoteTyped], [agent(remoteTyped, "box/h")]), remoteBase.snapshot).move
assert.deepEqual(
  remoteMove,
  { repo: boxWidget, machine: "box", target: null, items: [{ terminal: "term-box/p2", space: "box/h", tab: "box/t2", name: null }] },
  "an agent launched on another machine moves on that machine"
)
const remoteSeed = begin(remoteOnly, remoteMove, null, 3)
assert.deepEqual(
  remoteSeed.steps,
  [{ name: "space.new", args: { name: "acme/widget", folder: REPO, machine: "box", focus: false } }],
  "its repo space is made on that machine"
)
const localTwin = space("lw", "acme/widget", [tab("lw-1")], { folder: REPO })
const remoteMade = space("box/s9", "acme/widget", [tab("box/t9")], { machine: "box", folder: REPO })
const madeWorld = world([localTwin, ...remoteOnly.spaces, remoteMade], [pane("plw", "lw-1", REPO), remoteOnly.panes[0], remoteTyped, pane("box/p9", "box/t9", REPO)])
const remotePark = advance(madeWorld, remoteSeed.move)
assert.equal(remotePark?.move?.target, "box/s9", "the space made on that machine is the target, not a local one with the same name")
const boxOwner = space("box/s8", "acme/widget", [tab("box/t8")], { machine: "box", folder: REPO })
const ownedWorld = world([localTwin, ...remoteOnly.spaces, boxOwner], [pane("plw", "lw-1", REPO), remoteOnly.panes[0], remoteTyped, pane("box/p8", "box/t8", REPO)], [agent(remoteTyped, "box/h")])
assert.equal(nextMove(ownedWorld, remoteBase.snapshot).move?.target, "box/s8", "a repo space on that machine owns it, a local one never does")
assert.equal(ownerOf(ownedWorld, boxWidget, null), null, "a local space never owns a repo of another machine")
const slowTyped = pane("slow/p1", "slow/t1", REPO, claude)
const slowSpace = space("slow/s", "slow", [tab("slow/t1")], { machine: "slow", folder: REPO })
const localTyped = pane("ph2", "h2", REPO, claude)
const slowBase = nextMove(world([home, slowSpace], homePanes), null)
const slowLook = nextMove(world([home, slowSpace], [homePanes[0], localTyped, homePanes[2], slowTyped], [agent(slowTyped, "slow/s"), agent(localTyped, "h")]), slowBase.snapshot)
assert.equal(slowLook.move?.items[0]?.terminal, "term-ph2", "an agent on a machine still resolving does not hold back a local move")
assert.ok(!slowLook.snapshot.agents.includes("term-slow/p1"), "and it is looked at again once its folder resolves")
const remoteJournal = [{ terminal: "box/t5", target: "box/gone", origin: "box/gone" }]
assert.deepEqual(
  recover(world([home, ...remoteOnly.spaces], homePanes, [], [{ address: "box/t5", live: true, pinned: false, parent: null, status: null, name: "", program: null }]), remoteJournal).steps,
  [{ name: "space.select", args: { id: "box/h" } }, { name: "terminal.keep", args: { terminal: "box/t5", place: "tab" } }],
  "a remote terminal whose spaces are gone is kept in a space of its own machine, not in the local home"
)

const focusHome = { space: "h", pane: "ph1", terminal: "term-ph1" }
const plan = {
  repo: widget,
  machine: null,
  target: "s1",
  items: [{ terminal: "term-ph2", space: "h", tab: "h2", name: null }, { terminal: "term-ph3", space: "h", tab: "h3", name: "notes" }]
}
const started = begin(all, plan, focusHome, 7)
assert.equal(started.move?.phase, "park")
assert.equal(started.move?.token, 7)
assert.equal(started.timer, true)
assert.deepEqual(started.journal, [
  { terminal: "term-ph2", target: "s1", origin: "h" },
  { terminal: "term-ph3", target: "s1", origin: "h" }
], "the parked terminals are journaled before any command")
assert.deepEqual(started.steps, [
  { name: "terminal.park", args: { terminal: "term-ph2" } },
  { name: "terminal.park", args: { terminal: "term-ph3" } }
])
const move = started.move
assert.ok(move)
assert.equal(advance(all, move), null, "it waits while a pane still holds a terminal")

const parkedHome = { ...home, tabs: [tab("h1")] }
const parkedPanes = [homePanes[0], ...ownerPanes]
const parked = advance(world([parkedHome, owner], parkedPanes), move)
assert.deepEqual(parked?.steps, [
  { name: "space.select", args: { id: "s1" } },
  { name: "terminal.keep", args: { terminal: "term-ph2", place: "tab" } },
  { name: "terminal.keep", args: { terminal: "term-ph3", place: "tab" } }
], "once no pane holds them it shows the repo space and keeps them there as tabs")
assert.equal(parked?.move?.phase, "keep")
assert.equal(parked?.timer, true)
const keeping = parked?.move
assert.ok(keeping)

const landedOwner = { ...owner, tabs: [tab("s1-1"), tab("s1-2"), tab("s1-3")] }
const landedPanes = [homePanes[0], ...ownerPanes, pane("ph2", "s1-2", REPO), pane("ph3", "s1-3", WORKTREE)]
const landed = advance(world([parkedHome, landedOwner], landedPanes), keeping)
assert.deepEqual(landed?.steps, [
  { name: "tab.rename", args: { id: "s1-3", name: "notes" } },
  { name: "space.select", args: { id: "h" } },
  { name: "pane.focus", args: { pane: "ph1" } }
], "once they land it names the tabs that had a name and goes back where the focus was")
assert.equal(landed?.move, null)
assert.deepEqual(landed?.journal, [])

const following = advance(world([parkedHome, landedOwner], landedPanes), { ...keeping, focus: { space: "h", pane: "ph2", terminal: "term-ph2" } })
assert.deepEqual(following?.steps.slice(-2), [
  { name: "space.select", args: { id: "s1" } },
  { name: "pane.focus", args: { terminal: "term-ph2" } }
], "a moved terminal that had the focus is followed into the repo space")

const lastTab = { ...home, tabs: [tab("h2")] }
const guarded = begin(world([lastTab, owner], [homePanes[1], ...ownerPanes]), { repo: widget, machine: null, target: "s1", items: [{ terminal: "term-ph2", space: "h", tab: "h2", name: null }] }, null, 1)
assert.deepEqual(guarded.steps[0], { name: "tab.new", args: { space: "h", focus: false } }, "a park that would empty home first opens a tab there")

const stuck = expire(all, move)
assert.equal(stuck.move, null, "a park that never shows gives up")
assert.deepEqual(stuck.steps, [], "without a keep")
assert.deepEqual(stuck.journal, [])

const wrong = { ...home, tabs: [tab("h1"), tab("h9")] }
const wrongPanes = [homePanes[0], ...ownerPanes, pane("ph2", "h9", REPO), pane("ph3", "s1-3", WORKTREE)]
const wrongOwner = { ...owner, tabs: [tab("s1-1"), tab("s1-3")] }
assert.equal(advance(world([wrong, wrongOwner], wrongPanes), keeping), null, "a terminal kept in the wrong space is not done")
const retried = expire(world([wrong, wrongOwner], wrongPanes), keeping)
assert.deepEqual(retried.steps, [{ name: "terminal.park", args: { terminal: "term-ph2" } }], "it is parked again once")
assert.equal(retried.move?.phase, "park")
assert.equal(retried.move?.tries, 1)
const again = retried.move
assert.ok(again)
const reparked = advance(world([{ ...home, tabs: [tab("h1")] }, wrongOwner], [homePanes[0], ...ownerPanes, pane("ph3", "s1-3", WORKTREE)]), again)
assert.deepEqual(reparked?.steps, [
  { name: "space.select", args: { id: "s1" } },
  { name: "terminal.keep", args: { terminal: "term-ph2", place: "tab" } }
], "and kept again, alone")
const second = reparked?.move
assert.ok(second)
const givenUp = expire(world([wrong, wrongOwner], wrongPanes), second)
assert.equal(givenUp.move, null, "a second miss ends the move")
assert.ok(givenUp.steps.every((step) => step.name !== "terminal.park"), "without a third try")

const gone = expire(world([{ ...home, tabs: [tab("h1")] }], [homePanes[0]]), keeping)
assert.deepEqual(gone.steps.slice(0, 4), [
  { name: "space.select", args: { id: "h" } },
  { name: "terminal.keep", args: { terminal: "term-ph2", place: "tab" } },
  { name: "space.select", args: { id: "h" } },
  { name: "terminal.keep", args: { terminal: "term-ph3", place: "tab" } }
], "when the repo space is gone the parked terminals go back to where they came from")
assert.equal(gone.move, null)

const seedPlan = { repo: widget, machine: null, target: null, items: [{ terminal: "term-ph2", space: "h", tab: "h2", name: null }] }
const seeding = begin(world([home], homePanes), seedPlan, { space: "h", pane: "ph2", terminal: "term-ph2" }, 3)
assert.deepEqual(seeding.steps, [{ name: "space.new", args: { name: "acme/widget", folder: REPO, focus: false } }], "a repo with no space gets one in the background")
assert.equal(seeding.move?.phase, "seed")
assert.equal(seeding.journal, null, "nothing is parked yet")
const seed = seeding.move
assert.ok(seed)
assert.equal(advance(world([home], homePanes), seed), null, "it waits for the space")
assert.equal(expire(world([home], homePanes), seed).move, null, "and gives up without a park when the space never shows")
const seedSpace = space("s5", "acme/widget", [tab("s5-1")], { folder: REPO })
const seedPane = pane("p5", "s5-1", REPO)
const shown = advance(world([home, seedSpace], [...homePanes, seedPane]), seed)
assert.deepEqual(shown?.steps, [{ name: "terminal.park", args: { terminal: "term-ph2" } }], "then parks the agent's terminal")
assert.equal(shown?.move?.target, "s5")
assert.equal(shown?.move?.seed, "s5-1")
const kept = advance(world([{ ...home, tabs: [tab("h1"), tab("h3")] }, seedSpace], [homePanes[0], homePanes[2], seedPane]), shown?.move ?? seed)
const done = (seedPanes = [seedPane]) =>
  advance(
    world([{ ...home, tabs: [tab("h1"), tab("h3")] }, { ...seedSpace, tabs: [tab("s5-1"), tab("s5-2")] }], [homePanes[0], homePanes[2], ...seedPanes, pane("ph2", "s5-2", REPO, claude)]),
    kept?.move ?? seed
  )
assert.deepEqual(done()?.steps, [
  { name: "tab.close", args: { id: "s5-1" } },
  { name: "space.select", args: { id: "s5" } },
  { name: "pane.focus", args: { terminal: "term-ph2" } }
], "then closes the idle seed shell and follows the agent")
assert.ok(
  done([{ ...seedPane, program: { ...zsh, shell: false, name: "vim" } }])?.steps.every((step) => step.name !== "tab.close"),
  "a seed tab that runs something stays"
)
assert.ok(
  done([pane("p5", "s5-1", REPO, claude)])?.steps.every((step) => step.name !== "tab.close"),
  "a seed tab that holds an agent stays"
)

const journal = [
  { terminal: "term-lost", target: "s1", origin: "h" },
  { terminal: "term-dead", target: "s1", origin: "h" },
  { terminal: "term-ph1", target: "s1", origin: "h" }
]
const lost = { address: "term-lost", live: true, pinned: false, parent: null, status: null, name: "", program: null }
const dead = { ...lost, address: "term-dead", live: false }
const recovered = recover(world([home, owner], [...homePanes, ...ownerPanes], [], [lost, dead]), journal)
assert.deepEqual(recovered.steps, [
  { name: "space.select", args: { id: "s1" } },
  { name: "terminal.keep", args: { terminal: "term-lost", place: "tab" } }
], "a journaled terminal still running without a pane is kept again; a dead one or one in a pane is dropped")
assert.deepEqual(recovered.journal, [])
assert.deepEqual(
  recover(world([home], homePanes, [], [lost]), journal).steps,
  [{ name: "space.select", args: { id: "h" } }, { name: "terminal.keep", args: { terminal: "term-lost", place: "tab" } }],
  "into its first space when the repo space is gone"
)
