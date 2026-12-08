import { Effect, Herdr, Schema } from "../lib/effect-gpui.js"
import { isHome, placeKey, placeOf, remember, resolve, route } from "../repo/repo.js"

export const Step = Schema.Struct({ name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) })

export const Wish = Schema.Struct({
  machine: Schema.optional(Schema.NullOr(Schema.String)),
  folder: Schema.optional(Schema.String),
  space: Schema.optional(Schema.String),
  tab: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
  argv: Schema.optional(Schema.Array(Schema.String)),
  fallback: Schema.Literals(["menu", "tab"])
})

const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  named: Schema.optional(Schema.Boolean),
  machine: Schema.NullOr(Schema.String),
  folder: Schema.String,
  active: Schema.Boolean,
  tabs: Schema.Array(Schema.Struct({ id: Schema.String }))
})
const Pane = Schema.Struct({ pane: Schema.String, tab: Schema.String, cwd: Schema.NullOr(Schema.String) })
const Focus = Schema.NullOr(Schema.Struct({ space: Schema.String, tab: Schema.String, pane: Schema.NullOr(Schema.String) }))

const NO_WISH = Schema.decodeUnknownSync(Wish)({ machine: null, fallback: "tab" })
const NO_SPACES = Schema.decodeUnknownSync(Schema.Array(Space))([])
const NO_PANES = Schema.decodeUnknownSync(Schema.Array(Pane))([])
const NO_FOCUS = Schema.decodeUnknownSync(Focus)(null)
const NO_STEPS = Schema.decodeUnknownSync(Schema.Array(Step))([])
const NO_NAME = Schema.decodeUnknownSync(Schema.UndefinedOr(Schema.String))(undefined)

export const targetPlace = (wish = NO_WISH, spaces = NO_SPACES, panes = NO_PANES, focused = NO_FOCUS) => {
  const machine = wish.machine ?? null
  const asked = wish.space === undefined ? undefined : spaces.find((space) => space.id === wish.space)
  const inTab = wish.tab === undefined ? undefined : panes.find((pane) => pane.tab === wish.tab && pane.cwd)?.cwd
  if (asked && asked.machine === machine && inTab) return { machine, folder: inTab }
  if (asked && asked.machine === machine) return placeOf(asked, panes)
  if (wish.folder !== undefined) return { machine, folder: wish.folder }
  const current = spaces.find((space) => space.id === focused?.space)
  if (current && current.machine === machine) {
    const pane = panes.find((candidate) => candidate.pane === focused?.pane)
    return pane?.cwd ? { machine, folder: pane.cwd } : placeOf(current, panes)
  }
  const there = spaces.find((space) => space.machine === machine && space.active) ??
    spaces.find((space) => space.machine === machine)
  return there ? placeOf(there, panes) : { machine, folder: "" }
}

export const named = (steps = NO_STEPS, name = NO_NAME) =>
  name === undefined
    ? steps
    : steps.map((step) =>
      step.name === "tab.new"
        ? { ...step, args: { ...step.args, name } }
        : step.name === "space.new"
        ? { ...step, args: { ...step.args, tab: name } }
        : step
    )

export const fallbackSteps = (wish = NO_WISH, spaces = NO_SPACES) => {
  const argv = wish.argv ? { argv: [...wish.argv] } : {}
  if (wish.fallback === "tab") {
    return [{
      name: "tab.new",
      args: {
        ...(wish.space === undefined ? {} : { space: wish.space }),
        ...(wish.folder === undefined ? {} : { folder: wish.folder }),
        ...(wish.name === undefined ? {} : { name: wish.name }),
        ...argv
      }
    }]
  }
  const active = spaces.find((space) => space.active)
  const space = active && active.machine === wish.machine
    ? active
    : spaces.find((candidate) => candidate.machine === wish.machine)
  return space
    ? [{ name: "tab.new", args: { space: space.id, ...(wish.name === undefined ? {} : { name: wish.name }), ...argv } }]
    : [{
      name: "space.new",
      args: { machine: wish.machine ?? "", ...(wish.name === undefined ? {} : { tab: wish.name }), ...argv }
    }]
}

const within = (folder = "", root = "") => root !== "" && (folder === root || folder.startsWith(`${root}/`))

export const plan = (asked = NO_WISH) =>
  Effect.gen(function*() {
    const spaces = yield* Herdr.spaces
    const panes = yield* Herdr.panes
    const focused = yield* Herdr.focused
    const from = asked.space ?? focused?.space
    const machine = asked.machine === undefined
      ? spaces.find((space) => space.id === from)?.machine ?? null
      : asked.machine
    const wish = { ...asked, machine }
    const place = targetPlace(wish, spaces, panes, focused)
    const mates = spaces.filter((space) => !isHome(space) && space.machine === place.machine)
    const mateTabs = new Set(mates.flatMap((space) => space.tabs.map((tab) => tab.id)))
    const others = [
      ...mates.map((space) => ({ ...placeOf(space, panes), name: space.name })),
      ...panes.filter((pane) => pane.program?.agent === true && pane.cwd && mateTabs.has(pane.tab))
        .map((pane) => ({ machine: place.machine, folder: pane.cwd ?? "", name: "" }))
    ]
    const seen = new Set()
    const self = { ...place, name: "" }
    const unique = [self, ...others].filter((candidate) => {
      const key = placeKey(candidate.machine, candidate.folder)
      if (candidate.folder === "" || seen.has(key)) return false
      seen.add(key)
      return true
    })
    const outcomes = yield* Effect.all(
      unique.map((candidate) =>
        resolve(candidate.folder, candidate.machine).pipe(
          Effect.match({
            onSuccess: (repo) => ({ candidate, repo, failed: false }),
            onFailure: () => ({ candidate, repo: null, failed: true })
          })
        )
      ),
      { concurrency: 4 }
    )
    const mine = outcomes.find((outcome) =>
      outcome.candidate.folder === place.folder && outcome.candidate.machine === place.machine
    )
    if (mine === undefined || mine.failed) return fallbackSteps(wish, spaces)
    const known = outcomes.filter((outcome) => !outcome.failed).reduce(
      (all, outcome) => remember(all, outcome.candidate.machine, outcome.candidate.folder, outcome.repo),
      {}
    )
    const steps = route(
      { folder: place.folder, machine: place.machine, ...(wish.argv ? { argv: [...wish.argv] } : {}) },
      spaces,
      known,
      panes
    )
    const repo = mine.repo
    const mayOwn = (candidate = self) =>
      repo !== null && (candidate.name === repo.name || [repo.main, repo.top].some((root) => within(candidate.folder, root)))
    const unsure = wish.argv !== undefined && steps[0]?.name === "space.new" && outcomes.some((outcome) => outcome.failed && mayOwn(outcome.candidate))
    return unsure ? fallbackSteps({ ...wish, folder: place.folder }, spaces) : named(steps, wish.name)
  })
