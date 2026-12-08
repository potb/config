import assert from "node:assert/strict"
import "effect-gpui-test"
import { Effect, Exit, Gpui, Layer } from "../lib/effect-gpui.js"
import { displayName, HOME, isHome, owns, placeKey, placeOf, remember, remoteName, repoOf, resolve, route, spaceRepo, toCommands } from "../repo/repo.js"

assert.equal(remoteName("git@github.com:acme/widget.git"), "acme/widget")
assert.equal(remoteName("git@github.com:acme/widget"), "acme/widget")
assert.equal(remoteName("ssh://git@github.com/acme/widget.git"), "acme/widget")
assert.equal(remoteName("ssh://git@github.com:22/acme/widget"), "acme/widget")
assert.equal(remoteName("https://github.com/acme/widget"), "acme/widget")
assert.equal(remoteName("https://github.com/acme/widget.git/\n"), "acme/widget")
assert.equal(remoteName("https://someone:token@github.com/acme/widget.git"), "acme/widget")
assert.equal(remoteName("git://github.com/acme/widget.git"), "acme/widget")
assert.equal(remoteName("/srv/git/widget.git"), null)
assert.equal(remoteName("../widget"), null)
assert.equal(remoteName(""), null)

const checkouts = {
  "/src/widget": { top: "/src/widget", branch: "main" },
  "/src/widget/lib": { top: "/src/widget", branch: "main" },
  "/wt/widget-feature": { top: "/wt/widget-feature", branch: "feature" },
  "/src/gadget": { top: "/src/gadget", branch: null, origin: null }
}
const commons = { "/src/widget": "/src/widget/.git", "/wt/widget-feature": "/src/widget/.git", "/src/gadget": "/src/gadget/.git" }
const mains = { "/src/widget/.git": "/src/widget", "/src/gadget/.git": "/src/gadget" }
const origins = { "/src/widget/.git": "git@github.com:acme/widget.git", "/src/gadget/.git": null }
const calls = []

const fakeGit = (args = [], cwd = "") => {
  const found = checkouts[cwd]
  if (!found) return { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git\n" }
  const common = commons[found.top]
  const joined = args.join(" ")
  if (joined === "rev-parse --path-format=absolute --show-toplevel --git-common-dir") {
    return { code: 0, stdout: `${found.top}\n${common}\n`, stderr: "" }
  }
  if (joined === "symbolic-ref -q --short HEAD") {
    return found.branch ? { code: 0, stdout: `${found.branch}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" }
  }
  if (joined === "worktree list --porcelain") {
    return { code: 0, stdout: `worktree ${mains[common]}\nHEAD 0000\nbranch refs/heads/main\n\nworktree /wt/widget-feature\n`, stderr: "" }
  }
  if (joined === "config --get remote.origin.url") {
    const url = origins[common]
    return url ? { code: 0, stdout: `${url}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" }
  }
  return { code: 2, stdout: "", stderr: `unexpected git ${joined}` }
}

const host = Layer.succeed(Gpui.Host, {
  exec: async (command, args, options) => {
    calls.push({ command, args, options })
    assert.equal(command, "git")
    if (options?.on === "gone") throw new Error("the machine is unreachable")
    return fakeGit(args, options?.cwd)
  }
})

const run = (folder, machine) => Effect.runPromise(resolve(folder, machine).pipe(Effect.provide(host)))

const main = await run("/src/widget/lib", null)
assert.deepEqual(main, {
  key: JSON.stringify([null, "/src/widget/.git"]),
  name: "acme/widget",
  top: "/src/widget",
  main: "/src/widget",
  branch: "main",
  worktree: false
})
assert.ok(calls.every((call) => call.options.cwd === "/src/widget/lib" && call.options.on === null), "git runs in the folder on its machine")

const worktree = await run("/wt/widget-feature", null)
assert.equal(worktree?.key, main?.key, "a worktree and its main checkout share one key")
assert.equal(worktree?.worktree, true)
assert.equal(worktree?.top, "/wt/widget-feature")
assert.equal(worktree?.main, "/src/widget")
assert.equal(worktree?.name, "acme/widget")
assert.equal(worktree?.branch, "feature")

const unnamed = await run("/src/gadget", null)
assert.equal(unnamed?.name, "gadget", "without an origin the name is the main worktree's folder")
assert.equal(unnamed?.branch, null)

assert.equal(await run("/tmp/downloads", null), null, "a folder outside a repo has no repo")

const remote = await run("/src/widget", "box")
assert.equal(remote?.key, JSON.stringify(["box", "/src/widget/.git"]))
assert.notEqual(remote?.key, main?.key, "the same path on another machine is another repo")
assert.equal(calls.at(-1)?.options.on, "box")

assert.ok(Exit.isFailure(await Effect.runPromiseExit(resolve("/src/widget", "gone").pipe(Effect.provide(host)))), "an unreachable machine fails instead of caching no repo")

let known = remember({}, null, "/src/widget/lib", main)
known = remember(known, null, "/src/widget", main)
known = remember(known, null, "/wt/widget-feature", worktree)
known = remember(known, null, "/home/me", null)
known = remember(known, null, "/tmp/downloads", null)
known = remember(known, null, "/src/gadget", unnamed)
known = remember(known, "box", "/src/widget", remote)
assert.equal(known[placeKey(null, "/home/me")], null)

const space = (id = "", name = "", folder = "", tabs = [""], extra = {}) => ({
  id,
  name,
  named: false,
  machine: null,
  folder,
  tabs: tabs.map((tab) => ({ id: tab })),
  ...extra
})
const pane = (tab = "", cwd = "", terminal = `t-${tab}`) => ({ pane: `p-${tab}-${cwd}`, tab, terminal, cwd })
const agentPane = (tab = "", cwd = "") => ({ ...pane(tab, cwd), program: { agent: true } })

const widgetSpace = space("s1", "acme/widget", "/home/me", ["t1", "t2"], { named: true })
const worktreeSpace = space("s2", "widget-feature", "/wt/widget-feature", ["t3"])
const downloads = space("s3", "downloads", "/tmp/downloads", ["t4"])
const homeSpace = space("s4", HOME, "/home/me", ["t5"], { named: true })
const remoteSpace = space("box/s5", "acme/widget", "/src/widget", ["box/t6"], { machine: "box", named: true })
const panes = [
  pane("t1", "/src/widget/lib"),
  pane("t1", "/tmp/downloads"),
  pane("t2", "/src/gadget"),
  pane("t3", "/wt/widget-feature"),
  pane("t4", "/tmp/downloads"),
  pane("t5", "/home/me"),
  pane("box/t6", "/src/widget")
]

assert.deepEqual(placeOf(widgetSpace, panes), { machine: null, folder: "/src/widget/lib" }, "a space is where its first terminal is now")
assert.deepEqual(placeOf(space("s9", "empty", "/src/gadget", ["t9"]), panes), { machine: null, folder: "/src/gadget" }, "a space without a terminal is where it was made")
assert.deepEqual(placeOf(widgetSpace, [{ ...pane("t1", ""), cwd: null }, pane("t2", "/src/gadget")]), { machine: null, folder: "/src/gadget" })
assert.equal(spaceRepo(widgetSpace, panes, known)?.key, main?.key, "a space opened at home is adopted by the repo of its first terminal")
assert.equal(spaceRepo(worktreeSpace, panes, known)?.key, main?.key)
assert.equal(spaceRepo(downloads, panes, known), null)
assert.equal(spaceRepo(space("s9", "x", "/nowhere", ["t9"]), panes, known), undefined, "an unresolved place is not yet known")
assert.equal(spaceRepo(remoteSpace, panes, known)?.key, remote?.key)

assert.equal(isHome(homeSpace), true)
assert.equal(isHome({ ...homeSpace, machine: "box" }), false, "home is the local space")
assert.equal(isHome({ ...homeSpace, named: false }), false, "an unnamed space in a folder called home is not home")
assert.equal(displayName(homeSpace), "")
assert.equal(displayName(widgetSpace), "acme/widget")

const spaces = [widgetSpace, worktreeSpace, downloads, homeSpace, remoteSpace]

assert.deepEqual(
  route({ folder: "/src/widget", machine: null, argv: ["claude"], task: "fix it" }, spaces, known, panes),
  [{ name: "tab.new", args: { space: "s1", folder: "/src/widget", argv: ["claude"], task: "fix it", focus: true } }],
  "a repo with a space gets a tab there"
)

assert.deepEqual(
  route({ folder: "/wt/widget-feature", machine: null, focus: false }, spaces, known, panes),
  [{ name: "tab.new", args: { space: "s1", folder: "/wt/widget-feature", focus: false } }],
  "a worktree opens as a tab of its repo's space"
)

assert.deepEqual(
  route({ folder: "/src/gadget", machine: null, argv: ["claude"] }, [downloads, homeSpace], known, panes),
  [{ name: "space.new", args: { name: "gadget", folder: "/src/gadget", argv: ["claude"], focus: true } }],
  "an agent in a repo without a space gets a new space named after the repo"
)

assert.deepEqual(
  route({ folder: "/src/gadget", machine: null }, [downloads, homeSpace], known, panes),
  [{ name: "tab.new", args: { space: "s4", folder: "/src/gadget", focus: true } }],
  "a shell in a repo without a space opens in home and creates no space"
)

assert.deepEqual(
  route({ folder: "/wt/widget-feature", machine: null, argv: ["claude"] }, [downloads, homeSpace], known, panes),
  [{ name: "space.new", args: { name: "acme/widget", folder: "/wt/widget-feature", argv: ["claude"], focus: true } }],
  "an agent in a worktree of a repo without a space names the new space after the repo"
)

const strayed = space("s7", "downloads", "/tmp/downloads", ["t8"])
const strayPanes = [...panes, pane("t8", "/src/widget")]
assert.equal(owns(strayed, strayPanes, known, main), false, "a space whose shell went into a repo does not own it")
assert.deepEqual(
  route({ folder: "/src/widget", machine: null }, [strayed, homeSpace], known, strayPanes),
  [{ name: "tab.new", args: { space: "s4", folder: "/src/widget", focus: true } }],
  "so a shell in that repo still opens in home"
)
assert.deepEqual(
  route({ folder: "/src/widget", machine: null, argv: ["claude"] }, [strayed, homeSpace], known, strayPanes),
  [{ name: "space.new", args: { name: "acme/widget", folder: "/src/widget", argv: ["claude"], focus: true } }],
  "and an agent in it gets the repo its own space"
)
const withAgent = [...strayPanes, agentPane("t8", "/src/widget")]
assert.equal(owns(strayed, withAgent, known, main), true, "a space holding an agent in the repo of its first terminal owns that repo")
assert.equal(owns({ ...strayed, name: "acme/widget", named: true }, strayPanes, known, main), true, "so does a space named after the repo")
assert.equal(owns({ ...strayed, name: "acme/widget", named: false }, strayPanes, known, main), false, "but not one that herdr named itself")
assert.equal(owns({ ...homeSpace, tabs: [{ id: "t8" }] }, withAgent, known, main), false, "home owns no repo")

assert.deepEqual(
  route({ folder: "/tmp/downloads", machine: null, argv: ["zsh"] }, spaces, known, panes),
  [{ name: "tab.new", args: { space: "s4", folder: "/tmp/downloads", argv: ["zsh"], focus: true } }],
  "a folder outside a repo goes to home, not to a space that happens to be there"
)

assert.deepEqual(
  route({ folder: "/tmp/downloads", machine: null }, [widgetSpace, downloads], known, panes),
  [{ name: "space.new", args: { name: HOME, folder: "/tmp/downloads", focus: true } }],
  "home is created when it is missing"
)

assert.deepEqual(
  route({ folder: "/src/widget", machine: "box" }, spaces, known, panes),
  [{ name: "tab.new", args: { space: "box/s5", folder: "/src/widget", focus: true } }],
  "a remote repo with a space on its machine gets a tab there"
)

assert.deepEqual(
  route({ folder: "/src/widget", machine: "box", argv: ["claude"] }, [widgetSpace, homeSpace], known, panes),
  [{ name: "space.new", args: { name: "acme/widget", folder: "/src/widget", machine: "box", argv: ["claude"], focus: true } }],
  "a local space of the same path is not the remote repo's space"
)

assert.deepEqual(
  route({ folder: "/src/widget", machine: "box" }, [widgetSpace, homeSpace], known, panes),
  [{ name: "space.new", args: { folder: "/src/widget", machine: "box", focus: true } }],
  "a remote shell in a repo without a space on a machine with no free space gets an unnamed space"
)

const boxScratch = space("box/s8", "scratch", "/srv/scratch", ["box/t8"], { machine: "box" })
const boxIdle = space("box/s9", "idle", "/srv/idle", ["box/t9"], { machine: "box", active: true })
const boxKnown = { ...known, [placeKey("box", "/srv/scratch")]: null, [placeKey("box", "/srv/idle")]: null }
const boxPanes = [...panes, pane("box/t8", "/srv/scratch"), pane("box/t9", "/srv/idle")]
assert.deepEqual(
  route({ folder: "/src/widget", machine: "box" }, [widgetSpace, homeSpace, boxScratch, boxIdle], boxKnown, boxPanes),
  [{ name: "tab.new", args: { space: "box/s9", folder: "/src/widget", focus: true } }],
  "a remote shell in a repo without a space opens in a space of that machine that owns no repo, the active one first"
)
assert.deepEqual(
  route({ folder: "/srv/other", machine: "box" }, [remoteSpace, boxScratch], { ...boxKnown, [placeKey("box", "/srv/other")]: null }, boxPanes),
  [{ name: "tab.new", args: { space: "box/s8", folder: "/srv/other", focus: true } }],
  "a remote folder outside a repo opens in a space of that machine that owns no repo, never in a repo space"
)

assert.deepEqual(
  route({ folder: "/srv/scratch", machine: "box" }, spaces, { ...known, [placeKey("box", "/srv/scratch")]: null }, panes),
  [{ name: "space.new", args: { folder: "/srv/scratch", machine: "box", focus: true } }],
  "a remote folder outside a repo gets its own space on its machine"
)

assert.equal(toCommands(route({ folder: "/src/widget", machine: null }, spaces, known, panes)).length, 1)

const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" })
const homeRepo = repoOf(null, "/src/home", "/src/home/.git", ok("main\n"), ok("worktree /src/home\n"), { code: 1, stdout: "", stderr: "" })
assert.notEqual(homeRepo.name, HOME, "a repo in a folder called home is not named like the home space")
assert.equal(repoOf(null, "/src/home", "/src/home/.git", ok("main\n"), ok("worktree /src/home\n"), ok("git@github.com:acme/home.git\n")).name, "acme/home")
