import { Effect, GpuiCommand, Herdr, Schema } from "../lib/effect-gpui.js"

export const HOME = "home"

export const Repo = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  top: Schema.String,
  main: Schema.String,
  branch: Schema.NullOr(Schema.String),
  worktree: Schema.Boolean
})

export const Known = Schema.Record(Schema.String, Schema.NullOr(Repo))

const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  named: Schema.optional(Schema.Boolean),
  machine: Schema.NullOr(Schema.String),
  folder: Schema.String,
  active: Schema.optional(Schema.Boolean),
  tabs: Schema.Array(Schema.Struct({ id: Schema.String }))
})

const Pane = Schema.Struct({
  tab: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  program: Schema.optional(Schema.NullOr(Schema.Struct({ agent: Schema.Boolean })))
})

const Target = Schema.Struct({
  folder: Schema.String,
  machine: Schema.NullOr(Schema.String),
  argv: Schema.optional(Schema.Array(Schema.String)),
  task: Schema.optional(Schema.String),
  focus: Schema.optional(Schema.Boolean)
})

const Step = Schema.Struct({ name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) })

const NO_MACHINE = Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(null)
const NO_REPO = Schema.decodeUnknownSync(Schema.NullOr(Repo))(null)
const SOME_REPO = Schema.decodeUnknownSync(Repo)({ key: "", name: "", top: "", main: "", branch: null, worktree: false })
const NO_KNOWN = Schema.decodeUnknownSync(Known)({})
const NO_ARGS = Schema.decodeUnknownSync(Schema.Array(Schema.String))([])
const NO_SPACE = Schema.decodeUnknownSync(Space)({ id: "", name: "", machine: null, folder: "", tabs: [] })
const NO_SPACES = Schema.decodeUnknownSync(Schema.Array(Space))([])
const NO_PANES = Schema.decodeUnknownSync(Schema.Array(Pane))([])
const NO_TARGET = Schema.decodeUnknownSync(Target)({ folder: "", machine: null })
const NO_STEPS = Schema.decodeUnknownSync(Schema.Array(Step))([])
const NO_RESULT = { code: 1, stdout: "", stderr: "" }

const WEB = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i
const SCP = /^(?:[^@/\s]+@)?[^:/\s]+:(?!\/)(.+)$/

export const placeKey = (machine = NO_MACHINE, folder = "") => JSON.stringify([machine, folder])

const baseName = (path = "") => path.replace(/\/+$/, "").split("/").pop() ?? ""

export const remoteName = (url = "") => {
  const text = url.trim()
  const path = WEB.exec(text)?.[1] ?? SCP.exec(text)?.[1]
  if (!path) return null
  const parts = path.replace(/\/+$/, "").replace(/\.git$/, "").split("/").filter(Boolean)
  return parts.length >= 2 ? parts.slice(-2).join("/") : null
}

const firstLine = (text = "") => text.split("\n")[0]?.trim() ?? ""

const mainOf = (worktrees = "", common = "", top = "") => {
  const listed = /^worktree (.+)$/m.exec(worktrees)?.[1]
  if (listed) return listed
  return common.endsWith("/.git") ? common.slice(0, -5) : top
}

export const repoOf = (machine = NO_MACHINE, top = "", common = "", branch = NO_RESULT, worktrees = NO_RESULT, origin = NO_RESULT) => {
  const main = mainOf(worktrees.code === 0 ? worktrees.stdout : "", common, top)
  const local = baseName(main).replace(/\.git$/, "")
  return Repo.make({
    key: placeKey(machine, common),
    name: (origin.code === 0 ? remoteName(origin.stdout) : null) ?? (local === HOME ? main : local),
    top,
    main,
    branch: branch.code === 0 ? firstLine(branch.stdout) || null : null,
    worktree: top !== main
  })
}

export const resolve = (folder = "", machine = NO_MACHINE) =>
  Effect.gen(function*() {
    const git = (args = NO_ARGS) => Herdr.exec("git", args, { cwd: folder, on: machine })
    const where = yield* git(["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])
    if (where.code !== 0) return NO_REPO
    const [top = "", common = ""] = where.stdout.split("\n").map((line) => line.trim())
    if (!top || !common) return NO_REPO
    const [branch, worktrees, origin] = yield* Effect.all(
      [
        git(["symbolic-ref", "-q", "--short", "HEAD"]),
        git(["worktree", "list", "--porcelain"]),
        git(["config", "--get", "remote.origin.url"])
      ],
      { concurrency: 3 }
    )
    return repoOf(machine, top, common, branch, worktrees, origin)
  })

export const remember = (known = NO_KNOWN, machine = NO_MACHINE, folder = "", repo = NO_REPO) => ({
  ...known,
  [placeKey(machine, folder)]: repo
})

const lookup = (known = NO_KNOWN, key = "") => (key in known ? known[key] ?? null : undefined)

export const placeOf = (space = NO_SPACE, panes = NO_PANES) => {
  const tabs = new Set(space.tabs.map((tab) => tab.id))
  const live = panes.find((pane) => tabs.has(pane.tab) && pane.cwd)?.cwd
  return { machine: space.machine, folder: live || space.folder }
}

export const spaceRepo = (space = NO_SPACE, panes = NO_PANES, known = NO_KNOWN) => {
  const place = placeOf(space, panes)
  return lookup(known, placeKey(place.machine, place.folder))
}

export const isHome = (space = NO_SPACE) => space.machine === null && space.named !== false && space.name === HOME

const standsFor = (space = NO_SPACE, panes = NO_PANES, known = NO_KNOWN, repo = SOME_REPO) => {
  if (space.named !== false && space.name === repo.name) return true
  const tabs = new Set(space.tabs.map((tab) => tab.id))
  return panes.some((pane) =>
    tabs.has(pane.tab) && pane.program?.agent === true && pane.cwd !== null &&
    lookup(known, placeKey(space.machine, pane.cwd))?.key === repo.key
  )
}

export const standingRepo = (space = NO_SPACE, panes = NO_PANES, known = NO_KNOWN) => {
  if (isHome(space)) return NO_REPO
  const folder = lookup(known, placeKey(space.machine, space.folder))
  const repo = folder ?? spaceRepo(space, panes, known)
  return repo && standsFor(space, panes, known, repo) ? repo : NO_REPO
}

export const owns = (space = NO_SPACE, panes = NO_PANES, known = NO_KNOWN, repo = SOME_REPO) =>
  standingRepo(space, panes, known)?.key === repo.key

const ownsAny = (space = NO_SPACE, panes = NO_PANES, known = NO_KNOWN) => standingRepo(space, panes, known) !== null

export const displayName = (space = NO_SPACE) => (isHome(space) ? "" : space.name)

const launch = (target = NO_TARGET) => ({
  ...(target.argv ? { argv: [...target.argv] } : {}),
  ...(target.task !== undefined ? { task: target.task } : {}),
  focus: target.focus ?? true
})

const onMachine = (machine = NO_MACHINE) => (machine === null ? {} : { machine })

export const route = (target = NO_TARGET, spaces = NO_SPACES, known = NO_KNOWN, panes = NO_PANES) => {
  const folder = target.folder
  const repo = lookup(known, placeKey(target.machine, folder))
  if (repo) {
    const owner = spaces.find((space) => space.machine === target.machine && owns(space, panes, known, repo))
    if (owner) return [{ name: "tab.new", args: { space: owner.id, folder, ...launch(target) } }]
    if (target.argv) return [{ name: "space.new", args: { name: repo.name, folder, ...onMachine(target.machine), ...launch(target) } }]
  }
  if (target.machine !== null) {
    const free = spaces.filter((space) => space.machine === target.machine && !ownsAny(space, panes, known))
    const there = free.find((space) => space.active) ?? free[0]
    return there
      ? [{ name: "tab.new", args: { space: there.id, folder, ...launch(target) } }]
      : [{ name: "space.new", args: { folder, machine: target.machine, ...launch(target) } }]
  }
  const home = spaces.find((space) => isHome(space))
  return home
    ? [{ name: "tab.new", args: { space: home.id, folder, ...launch(target) } }]
    : [{ name: "space.new", args: { name: HOME, folder, ...launch(target) } }]
}

export const toCommands = (steps = NO_STEPS) => steps.map((step) => GpuiCommand.run(step.name, step.args))
