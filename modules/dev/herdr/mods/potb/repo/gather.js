import { Schema } from "../lib/effect-gpui.js"
import { isHome, owns, placeKey, Repo } from "./repo.js"

export const MOVE_WAIT = "3 seconds"
export const MOVES_KEY = "tree.moves"

const Tab = Schema.Struct({ id: Schema.String, name: Schema.String, named: Schema.Boolean })

const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  named: Schema.Boolean,
  machine: Schema.NullOr(Schema.String),
  folder: Schema.String,
  tabs: Schema.Array(Tab)
})

const Pane = Schema.Struct({
  pane: Schema.String,
  terminal: Schema.NullOr(Schema.String),
  tab: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  program: Schema.NullOr(Schema.Struct({ shell: Schema.Boolean, agent: Schema.Boolean }))
})

const World = Schema.Struct({
  spaces: Schema.Array(Space),
  panes: Schema.Array(Pane),
  agents: Schema.Array(Schema.Struct({ address: Schema.String, pane: Schema.String, space: Schema.String, tab: Schema.String })),
  terminals: Schema.Array(Schema.Struct({ address: Schema.String, live: Schema.Boolean })),
  places: Schema.Record(Schema.String, Schema.NullOr(Schema.Struct({ repo: Repo }))),
  failed: Schema.Array(Schema.String)
})

export const Item = Schema.Struct({ terminal: Schema.String, space: Schema.String, tab: Schema.String, name: Schema.NullOr(Schema.String) })

export const Parked = Schema.Struct({ terminal: Schema.String, target: Schema.NullOr(Schema.String), origin: Schema.String })

export const Journal = Schema.Array(Parked)

export const Snapshot = Schema.Struct({ agents: Schema.Array(Schema.String) })

export const Focus = Schema.NullOr(Schema.Struct({ space: Schema.String, pane: Schema.NullOr(Schema.String), terminal: Schema.NullOr(Schema.String) }))

export const Move = Schema.Struct({
  token: Schema.Number,
  phase: Schema.Literals(["seed", "park", "keep"]),
  machine: Schema.NullOr(Schema.String),
  tries: Schema.Number,
  repo: Schema.String,
  name: Schema.String,
  folder: Schema.String,
  target: Schema.NullOr(Schema.String),
  before: Schema.Array(Schema.String),
  seed: Schema.NullOr(Schema.String),
  items: Schema.Array(Item),
  focus: Focus
})

const Plan = Schema.Struct({ repo: Repo, machine: Schema.NullOr(Schema.String), target: Schema.NullOr(Schema.String), items: Schema.Array(Item) })

const Step = Schema.Struct({ name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) })

const NO_WORLD = Schema.decodeUnknownSync(World)({ spaces: [], panes: [], agents: [], terminals: [], places: {}, failed: [] })
const NO_REPO = Schema.decodeUnknownSync(Repo)({ key: "", name: "", top: "", main: "", branch: null, worktree: false })
const NO_SPACE = Schema.decodeUnknownSync(Space)({ id: "", name: "", named: false, machine: null, folder: "", tabs: [] })
const NO_TAB = Schema.decodeUnknownSync(Tab)({ id: "", name: "", named: false })
const NO_PANE = Schema.decodeUnknownSync(Schema.UndefinedOr(Pane))(undefined)
const NO_SNAPSHOT = Schema.decodeUnknownSync(Schema.NullOr(Snapshot))(null)
const NO_PLAN = Schema.decodeUnknownSync(Schema.NullOr(Plan))(null)
const SOME_PLAN = Schema.decodeUnknownSync(Plan)({ repo: NO_REPO, machine: null, target: null, items: [] })
const NO_MOVE = Schema.decodeUnknownSync(Schema.NullOr(Move))(null)
const SOME_MOVE = Schema.decodeUnknownSync(Move)({
  token: 0,
  phase: "park",
  machine: null,
  tries: 0,
  repo: "",
  name: "",
  folder: "",
  target: null,
  before: [],
  seed: null,
  items: [],
  focus: null
})
const NO_FOCUS = Schema.decodeUnknownSync(Focus)(null)
const NO_STEPS = Schema.decodeUnknownSync(Schema.Array(Step))([])
const NO_JOURNAL = Schema.decodeUnknownSync(Journal)([])
const UNCHANGED = Schema.decodeUnknownSync(Schema.NullOr(Journal))(null)
const NO_ARGS = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))({})
const NO_TEXT = Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(null)

const step = (name = "", args = NO_ARGS) => ({ name, args })

const result = (move = NO_MOVE, steps = NO_STEPS, journal = UNCHANGED, timer = false) => ({ move, steps, journal, timer })

const knownOf = (world = NO_WORLD) => Object.fromEntries(Object.entries(world.places).map(([key, place]) => [key, place?.repo ?? null]))

const machineSpaces = (world = NO_WORLD, machine = NO_TEXT) => world.spaces.filter((space) => space.machine === machine)

const addressMachine = (address = "") => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null)

const shelter = (world = NO_WORLD, machine = NO_TEXT) =>
  machine === null ? world.spaces.find((space) => isHome(space))?.id : machineSpaces(world, machine)[0]?.id

const panesOf = (world = NO_WORLD, tab = "") => world.panes.filter((pane) => pane.tab === tab)

const holder = (world = NO_WORLD, terminal = "") => world.panes.find((pane) => pane.terminal === terminal)

const spaceOfTab = (world = NO_WORLD, tab = "") => world.spaces.find((space) => space.tabs.some((t) => t.id === tab))

const hasSpace = (world = NO_WORLD, id = "") => world.spaces.some((space) => space.id === id)

const inSpace = (world = NO_WORLD, id = NO_TEXT, tab = "") => id !== null && (world.spaces.find((space) => space.id === id)?.tabs.some((t) => t.id === tab) ?? false)

const placeAt = (world = NO_WORLD, space = NO_SPACE, pane = NO_PANE) => world.places[placeKey(space.machine, pane?.cwd || space.folder)]

export const ownerOf = (world = NO_WORLD, repo = NO_REPO, machine = NO_TEXT) => {
  const known = knownOf(world)
  return machineSpaces(world, machine).find((space) => owns(space, world.panes, known, repo))?.id ?? null
}

const itemOf = (world = NO_WORLD, space = NO_SPACE, tab = NO_TAB) => {
  const panes = panesOf(world, tab.id)
  const only = panes[0]
  return panes.length === 1 && only && only.terminal !== null
    ? [{ terminal: only.terminal, space: space.id, tab: tab.id, name: tab.named ? tab.name : null }]
    : []
}

const unresolved = (world = NO_WORLD, space = NO_SPACE, pane = NO_PANE) => {
  const key = placeKey(space.machine, pane?.cwd || space.folder)
  return !(key in world.places) && !world.failed.includes(key)
}

export const nextMove = (world = NO_WORLD, snapshot = NO_SNAPSHOT) => {
  if (snapshot === null) return { snapshot: { agents: world.agents.map((agent) => agent.address) }, move: NO_PLAN }
  const known = knownOf(world)
  const handled = [...snapshot.agents]
  const waiting = new Set(snapshot.agents.slice(0, 0))
  for (const agent of world.agents) {
    if (handled.includes(agent.address)) continue
    const space = world.spaces.find((candidate) => candidate.id === agent.space)
    const tab = space?.tabs.find((candidate) => candidate.id === agent.tab)
    const pane = world.panes.find((candidate) => candidate.pane === agent.pane)
    if (space && tab && unresolved(world, space, pane)) {
      waiting.add(agent.address)
      continue
    }
    handled.push(agent.address)
    if (!space || !tab) continue
    const place = placeAt(world, space, pane)
    if (!place || owns(space, world.panes, known, place.repo)) continue
    const owner = ownerOf(world, place.repo, space.machine)
    const item = itemOf(world, space, tab)
    if (owner === space.id || !item.length) continue
    return { snapshot: { agents: handled }, move: { ...SOME_PLAN, repo: place.repo, machine: space.machine, target: owner, items: item } }
  }
  const current = new Set(world.agents.map((agent) => agent.address))
  return { snapshot: { agents: handled.filter((address) => current.has(address) && !waiting.has(address)) }, move: NO_PLAN }
}

const landed = (world = NO_WORLD, move = SOME_MOVE, terminal = "") => {
  const pane = holder(world, terminal)
  return pane !== undefined && inSpace(world, move.target, pane.tab)
}

const journalOf = (move = SOME_MOVE) => move.items.map((item) => ({ terminal: item.terminal, target: move.target, origin: item.space }))

const toPark = (world = NO_WORLD, move = SOME_MOVE, token = 0) => {
  const parking = move.items.filter((item) => holder(world, item.terminal) && !landed(world, move, item.terminal))
  const tabs = new Set(parking.map((item) => holder(world, item.terminal)?.tab))
  const home = world.spaces.find((space) => isHome(space))
  const guard = home && home.tabs.length > 0 && home.tabs.every((tab) => tabs.has(tab.id))
    ? [step("tab.new", { space: home.id, focus: false })]
    : []
  return result(
    { ...move, phase: "park", token },
    [...guard, ...parking.map((item) => step("terminal.park", { terminal: item.terminal }))],
    journalOf(move),
    true
  )
}

const restore = (world = NO_WORLD, move = SOME_MOVE) => {
  const focus = move.focus
  if (!focus) return NO_STEPS
  const followed = focus.terminal !== null && move.items.some((item) => item.terminal === focus.terminal)
  const pane = focus.terminal === null ? undefined : holder(world, focus.terminal)
  if (followed && pane) {
    const space = spaceOfTab(world, pane.tab)
    return [step("space.select", { id: space?.id ?? move.target }), step("pane.focus", { terminal: focus.terminal })]
  }
  if (!hasSpace(world, focus.space)) return NO_STEPS
  const back = focus.pane !== null && world.panes.some((p) => p.pane === focus.pane)
  return [step("space.select", { id: focus.space }), ...(back ? [step("pane.focus", { pane: focus.pane })] : [])]
}

const idleSeed = (world = NO_WORLD, tab = "") => {
  const panes = panesOf(world, tab)
  return spaceOfTab(world, tab) !== undefined && panes.length > 0 &&
    panes.every((pane) => pane.program?.shell === true && pane.program.agent !== true && pane.status !== "working")
}

const finish = (world = NO_WORLD, move = SOME_MOVE, journal = NO_JOURNAL) => {
  const renames = move.items.flatMap((item) => {
    const pane = holder(world, item.terminal)
    return item.name !== null && pane && landed(world, move, item.terminal) ? [step("tab.rename", { id: pane.tab, name: item.name })] : []
  })
  const close = move.seed !== null && idleSeed(world, move.seed) ? [step("tab.close", { id: move.seed })] : []
  return result(null, [...renames, ...close, ...restore(world, move)], journal, false)
}

const fallback = (world = NO_WORLD, move = SOME_MOVE) => {
  const loose = move.items.filter((item) => !holder(world, item.terminal))
  const keeps = loose.flatMap((item) => {
    const where = hasSpace(world, item.space) ? item.space : shelter(world, move.machine)
    return [...(where ? [step("space.select", { id: where })] : []), step("terminal.keep", { terminal: item.terminal, place: "tab" })]
  })
  const done = finish(world, move, loose.map((item) => ({ terminal: item.terminal, target: null, origin: item.space })))
  return result(null, [...keeps, ...done.steps], done.journal, false)
}

const toKeep = (world = NO_WORLD, move = SOME_MOVE, token = 0) => {
  if (move.target === null || !hasSpace(world, move.target)) return fallback(world, move)
  const loose = move.items.filter((item) => !holder(world, item.terminal))
  return result(
    { ...move, phase: "keep", token },
    [step("space.select", { id: move.target }), ...loose.map((item) => step("terminal.keep", { terminal: item.terminal, place: "tab" }))],
    UNCHANGED,
    true
  )
}

export const begin = (world = NO_WORLD, plan = SOME_PLAN, focus = NO_FOCUS, token = 0) => {
  const move = {
    ...SOME_MOVE,
    token,
    machine: plan.machine,
    repo: plan.repo.key,
    name: plan.repo.name,
    folder: plan.repo.main,
    target: plan.target,
    before: world.spaces.map((space) => space.id),
    items: plan.items,
    focus
  }
  return plan.target === null
    ? result(
      { ...move, phase: "seed" },
      [step("space.new", { name: move.name, folder: move.folder, ...(move.machine === null ? {} : { machine: move.machine }), focus: false })],
      UNCHANGED,
      true
    )
    : toPark(world, move, token)
}

export const advance = (world = NO_WORLD, move = SOME_MOVE) => {
  if (move.phase === "seed") {
    const made = world.spaces.find((space) =>
      space.machine === move.machine && !move.before.includes(space.id) && space.name === move.name && space.tabs.length > 0
    )
    const first = made?.tabs[0]
    return made && first ? toPark(world, { ...move, target: made.id, seed: first.id }, move.token + 1) : null
  }
  if (move.phase === "park") {
    const ready = move.items.every((item) => !holder(world, item.terminal) || landed(world, move, item.terminal))
    return ready ? toKeep(world, move, move.token + 1) : null
  }
  return move.items.every((item) => landed(world, move, item.terminal)) ? finish(world, move) : null
}

export const expire = (world = NO_WORLD, move = SOME_MOVE) => {
  if (move.phase === "seed") return result()
  if (move.phase === "park") {
    const parked = move.items.filter((item) => !holder(world, item.terminal))
    if (!parked.length) return move.tries === 0 ? result(null, NO_STEPS, NO_JOURNAL) : finish(world, move)
    const kept = move.items.filter((item) => !holder(world, item.terminal) || landed(world, move, item.terminal))
    return toKeep(world, { ...move, items: kept }, move.token + 1)
  }
  if (move.tries === 0 && move.target !== null && hasSpace(world, move.target)) return toPark(world, { ...move, tries: 1 }, move.token + 1)
  return fallback(world, move)
}

export const recover = (world = NO_WORLD, journal = NO_JOURNAL) => {
  const steps = journal.flatMap((entry) => {
    const terminal = world.terminals.find((candidate) => candidate.address === entry.terminal)
    if (!terminal || !terminal.live || holder(world, entry.terminal)) return []
    const where = entry.target !== null && hasSpace(world, entry.target)
      ? entry.target
      : hasSpace(world, entry.origin)
      ? entry.origin
      : shelter(world, addressMachine(entry.terminal))
    return [...(where ? [step("space.select", { id: where })] : []), step("terminal.keep", { terminal: entry.terminal, place: "tab" })]
  })
  return { journal: NO_JOURNAL, steps }
}
