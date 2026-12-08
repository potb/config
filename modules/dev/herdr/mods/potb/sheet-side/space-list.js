import { Clock, Command, Component, Effect, Gpui, GpuiCommand, Herdr, HerdrState, Option, Schema, Storage, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"
import {
  chromeCases,
  colorsCollectable,
  assignColors,
  CoreMachine,
  emojiOf,
  expanded,
  formatShortcut,
  hcError,
  heading,
  icon,
  letterMark,
  MACHINES_ARGS,
  machineState,
  MachinesFolded,
  MachinesReconnecting,
  markFill,
  openSpaceMenu,
  parseMachines,
  pruneReconnecting,
  rebuilt,
  reconnectArgs,
  repoName,
  searchRow,
  settleReconnecting,
  sidebarOf,
  SpaceColors,
  withoutEmoji
} from "./common.js"

export const AT_ONCE = 6
const FALLBACK = 60000
const SHOW_AFTER = 1500
const ORDER_AFTER = 1000
const HOME_AFTER = 5000
const RAIL_CELL = 32
const SIDE_MIN = 48
const SCROLL = "spaces"

const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  machine: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  folder: Schema.String,
  tabs: Schema.Array(Schema.Struct({ id: Schema.String }))
})

const Pane = Schema.Struct({
  pane: Schema.String,
  tab: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  terminal: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  shell: Schema.Boolean,
  agent: Schema.Boolean
})

const Slot = Schema.Struct({ name: Schema.NullOr(Schema.String), layout: Schema.String })

const Git = Schema.Struct({
  name: Schema.String,
  branch: Schema.String,
  ahead: Schema.Number,
  behind: Schema.Number,
  repo: Schema.String,
  linked: Schema.Boolean
})

const Ordering = Schema.Struct({
  key: Schema.String,
  at: Schema.NullOr(Schema.Number),
  machines: Schema.Array(Schema.NullOr(Schema.String))
})

const Revealed = Schema.Struct({ id: Schema.NullOr(Schema.String), at: Schema.Number, narrow: Schema.Boolean })

const Row = Schema.Struct({ w: Space, g: Schema.NullOr(Git), tree: Schema.Boolean })

const Model = Schema.Struct({
  live: Schema.Boolean,
  seeded: Schema.Boolean,
  visible: Schema.Boolean,
  active: Schema.Boolean,
  mac: Schema.Boolean,
  fullscreen: Schema.Boolean,
  letters: Schema.Boolean,
  paletteKeys: Schema.String,
  width: Schema.Number,
  spaces: Schema.Array(Space),
  panes: Schema.Array(Pane),
  slots: Schema.Array(Slot),
  colors: SpaceColors.schema,
  colorsLoaded: Schema.Boolean,
  machines: Schema.Array(CoreMachine),
  machinesLoaded: Schema.Boolean,
  reconnecting: MachinesReconnecting.schema,
  folded: MachinesFolded.schema,
  git: Schema.Record(Schema.String, Schema.NullOr(Git)),
  checked: Schema.Record(Schema.String, Schema.Number),
  unsure: Schema.Array(Schema.String),
  pending: Schema.Array(Schema.String),
  running: Schema.Array(Schema.String),
  ready: Schema.Record(Schema.String, Schema.Boolean),
  at: Schema.Record(Schema.String, Schema.String),
  busy: Schema.Record(Schema.String, Schema.Boolean),
  born: Schema.Record(Schema.String, Schema.Number),
  shown: Schema.Array(Schema.String),
  homeAt: Schema.Number,
  ordering: Schema.NullOr(Ordering),
  pressed: Schema.NullOr(Schema.String),
  over: Schema.NullOr(Schema.String),
  activeAt: Schema.Number,
  revealed: Schema.NullOr(Revealed),
  copiedLogin: Schema.NullOr(Schema.String)
})

const Message = UiSchema.TaggedEnum({
  ...chromeCases,
  Started: { live: Schema.Boolean, reconnecting: MachinesReconnecting.schema, folded: MachinesFolded.schema },
  SpacesChanged: { spaces: Schema.Array(Space) },
  PanesChanged: { panes: Schema.Array(Pane) },
  SlotsChanged: { slots: Schema.Array(Slot) },
  WindowChanged: { visible: Schema.Boolean, active: Schema.Boolean, mac: Schema.Boolean, fullscreen: Schema.Boolean },
  LettersChanged: { letters: Schema.Boolean },
  KeysChanged: { keys: Schema.String },
  WidthChanged: { width: Schema.Number },
  ColorsChanged: { colors: SpaceColors.schema },
  RefreshMachines: {},
  MachinesLoaded: { machines: Schema.NullOr(Schema.Array(CoreMachine)) },
  CheckNew: { now: Schema.Number },
  KeepHome: { now: Schema.Number },
  FolderChanged: { repo: Schema.String },
  GitChecked: { key: Schema.String, at: Schema.Number, git: Schema.NullOr(Git), sure: Schema.Boolean },
  Reconnect: { name: Schema.String },
  MachineRemoved: { name: Schema.String, add: Schema.Array(Schema.String) },
  MachineAdded: { name: Schema.String },
  ReconnectFailed: { name: Schema.String, error: Schema.String },
  Fold: { machine: Schema.NullOr(Schema.String) },
  Run: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) },
  LogoutFix: {},
  SpaceMenu: { id: Schema.String },
  DragStart: { id: Schema.String },
  DragOver: { over: Schema.NullOr(Schema.String) },
  DragEnd: { id: Schema.String },
  DragCancel: {},
  CopyLogin: { login: Schema.String },
  ListSized: {}
})

export const initial = Model.make({
  live: false,
  seeded: false,
  visible: true,
  active: false,
  mac: false,
  fullscreen: false,
  letters: false,
  paletteKeys: "",
  width: sidebarOf(undefined).width,
  spaces: [],
  panes: [],
  slots: [],
  colors: {},
  colorsLoaded: false,
  machines: [],
  machinesLoaded: false,
  reconnecting: {},
  folded: [],
  git: {},
  checked: {},
  unsure: [],
  pending: [],
  running: [],
  ready: {},
  at: {},
  busy: {},
  born: {},
  shown: [],
  homeAt: 0,
  ordering: null,
  pressed: null,
  over: null,
  activeAt: -1,
  revealed: null,
  copiedLogin: null
})

const NO_SPACES = Schema.decodeUnknownSync(Schema.Array(Space))([])
const NO_PANES = Schema.decodeUnknownSync(Schema.Array(Pane))([])
const NO_ROWS = Schema.decodeUnknownSync(Schema.Array(Row))([])
const NO_ROW = Schema.decodeUnknownSync(Row)({ w: Space.make({ id: "", name: "", machine: null, active: false, status: null, folder: "", tabs: [] }), g: null, tree: false })
const NO_GIT = Git.make({ name: "", branch: "", ahead: 0, behind: 0, repo: "", linked: false })
const NO_TEXT_PAIRS = Schema.decodeUnknownSync(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))([])
const NO_PLACES = Schema.decodeUnknownSync(Schema.Array(Schema.Tuple([Schema.String, Schema.NullOr(Schema.String)])))([])
const NO_NAMES = Schema.decodeUnknownSync(Schema.Array(Schema.NullOr(Schema.String)))([])
const NO_NAME = Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(null)
const NO_TIME = Schema.decodeUnknownSync(Schema.NullOr(Schema.Number))(null)
const NO_KEYS = Schema.decodeUnknownSync(Schema.Array(Schema.String))([])
const GitStart = Schema.Struct({ key: Schema.String, on: Schema.NullOr(Schema.String), cwd: Schema.String })
const NO_STARTS = Schema.decodeUnknownSync(Schema.Array(GitStart))([])
const NO_RESULT = { code: 0, stdout: "", stderr: "" }
const Place = Schema.fromJsonString(Schema.Tuple([Schema.NullOr(Schema.String), Schema.String]))
const decodePlace = Schema.decodeUnknownOption(Place)
const decodeMachine = Schema.decodeUnknownOption(CoreMachine)

const slotKey = (name = NO_NAME) => name ?? ""
const placeKey = (machine = NO_NAME, cwd = "") => JSON.stringify([machine, cwd])
const without = (list = NO_KEYS, drop = "") => list.filter((item) => item !== drop)
const withItem = (list = NO_KEYS, item = "") => (list.includes(item) ? list : [...list, item])

export const locate = (spaces = NO_SPACES, panes = NO_PANES) => {
  const spaceByTab = new Map(NO_TEXT_PAIRS)
  const cwdBySpace = new Map(NO_TEXT_PAIRS)
  for (const space of spaces) for (const tab of space.tabs) spaceByTab.set(tab.id, space.id)
  for (const pane of panes) {
    const id = spaceByTab.get(pane.tab)
    if (id && pane.cwd && !cwdBySpace.has(id)) cwdBySpace.set(id, pane.cwd)
  }
  const locations = spaces.map((space) => {
    const cwd = cwdBySpace.get(space.id) ?? space.folder
    return { machine: space.machine, cwd, key: placeKey(space.machine, cwd) }
  })
  return { spaceByTab, locations }
}

export const orderedRows = (model = initial) => {
  const { locations } = locate(model.spaces, model.panes)
  const list = model.spaces.map((w, i) => ({ w, g: model.git[locations[i]?.key ?? ""] ?? null }))
  const mains = new Set(list.flatMap((r) => (r.g && !r.g.linked ? [r.g.repo] : [])))
  const nested = (g = NO_ROW.g) => Boolean(g?.linked && mains.has(g.repo))
  const out = [...NO_ROWS]
  const placed = new Set(NO_KEYS)
  for (const r of list) {
    if (nested(r.g)) continue
    out.push({ ...r, tree: false })
    if (!r.g || r.g.linked || placed.has(r.g.repo)) continue
    const repo = r.g.repo
    placed.add(repo)
    for (const k of list) if (nested(k.g) && k.g?.repo === repo) out.push({ ...k, tree: true })
  }
  return out
}

const orderingDue = (ordering = initial.ordering, now = 0, slots = initial.slots) =>
  ordering !== null &&
  ordering.at !== null &&
  now - ordering.at >= ORDER_AFTER &&
  ordering.machines.every((name) => slots.some((slot) => slot.name === name && slot.layout === "ready"))

export const planOrdering = (model = initial, now = NO_TIME) => {
  const out = orderedRows(model)
  const order = model.spaces.map((w) => w.id)
  const target = out.map((r) => r.w.id)
  const key = JSON.stringify([order, target, model.slots])
  if (order.every((id, i) => id === target[i])) return { ordering: null, moves: [] }
  const ordering = model.ordering
  if (ordering?.key !== key || (now !== null && orderingDue(ordering, now, model.slots))) {
    const moved = new Set(NO_NAMES)
    const moves = out.flatMap((r, i) => {
      const from = order.indexOf(r.w.id)
      if (from === i) return []
      moved.add(r.w.machine)
      order.splice(i, 0, ...order.splice(from, 1))
      return [{ id: r.w.id, index: i + 1 }]
    })
    return { ordering: { key, at: now, machines: [...moved] }, moves }
  }
  if (now !== null && ordering.at === null) return { ordering: { ...ordering, at: now }, moves: [] }
  return { ordering, moves: [] }
}

const sameRepo = (git = initial.git, key = "", keys = new Set([""])) => {
  const repo = git[key]?.repo
  return [key, ...(repo ? [...keys].filter((k) => git[k]?.repo === repo) : [])]
}

export const dueKeys = (model = initial, now = 0) => {
  const { spaceByTab, locations } = locate(model.spaces, model.panes)
  const at = model.spaces.reduce((all, space, i) => ({ ...all, [space.id]: locations[i]?.key ?? "" }), initial.at)
  const placeByKey = new Map(NO_PLACES)
  for (const loc of locations) if (loc.cwd) placeByKey.set(loc.key, loc.machine)
  const keys = new Set(placeByKey.keys())
  const git = Storage.prune(model.git, (_value, k) => keys.has(k))
  const checked = Storage.prune(model.checked, (_value, k) => keys.has(k))
  const unsure = model.unsure.filter((k) => keys.has(k))
  const due = new Set([...keys].filter((k) => !(k in git)))
  for (const [id, k] of Object.entries(at)) if (model.at[id] && model.at[id] !== k && keys.has(k)) due.add(k)
  const busy = model.panes.reduce((all, p) => {
    const space = spaceByTab.get(p.tab)
    if (!p.terminal || !space) return all
    const working = p.status === "working" || !(p.shell || p.agent)
    if (model.busy[p.pane] && !working) for (const k of sameRepo(git, at[space] ?? "", keys)) due.add(k)
    return { ...all, [p.pane]: working }
  }, initial.busy)
  const returned = new Set(model.slots.filter((m) => m.layout === "ready" && model.ready[slotKey(m.name)] === false).map((m) => m.name))
  const ready = model.slots.reduce((all, m) => ({ ...all, [slotKey(m.name)]: m.layout === "ready" }), model.ready)
  for (const [key, machine] of placeByKey) {
    if (returned.has(machine)) due.add(key)
    if (
      model.active &&
      (git[key] || unsure.includes(key)) &&
      !model.folded.includes(machine) &&
      now - (checked[key] ?? 0) > FALLBACK
    ) due.add(key)
  }
  return { due: [...due], fields: { git, checked, unsure, at, busy, ready } }
}

export const enqueue = (model = initial, keys = NO_KEYS) => ({
  ...model,
  pending: keys.reduce((pending, key) => withItem(pending, key), model.pending)
})

export const pump = (model = initial) => {
  const running = [...model.running]
  const pending = [...NO_KEYS]
  const starts = [...NO_STARTS]
  for (const key of model.pending) {
    const place = Option.getOrUndefined(decodePlace(key))
    if (running.length >= AT_ONCE || running.includes(key) || !place) {
      if (place) pending.push(key)
      continue
    }
    running.push(key)
    starts.push({ key, on: place[0], cwd: place[1] })
  }
  return { model: { ...model, running, pending }, starts }
}

export const settleGit = (model = initial, key = "", at = 0, git = NO_ROW.g, sure = false) => ({
  ...model,
  running: without(model.running, key),
  checked: { ...model.checked, [key]: at },
  unsure: sure ? without(model.unsure, key) : withItem(model.unsure, key),
  git: { ...model.git, [key]: git ?? (sure ? null : model.git[key] ?? null) }
})

const trimLine = (text = "") => text.replace(/\n$/, "")

export const gitInfo = (on = NO_NAME, top = "", common = "", branch = NO_RESULT, counts = NO_RESULT) => {
  const root = trimLine(top)
  const repo = trimLine(common)
  const [ahead = 0, behind = 0] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0]
  return Git.make({
    name: repoName(repo),
    branch: branch.code === 0 ? branch.stdout.trim().replace(/^refs[/]heads[/]/, "") : "(detached)",
    ahead,
    behind,
    repo: placeKey(on, repo),
    linked: repo !== `${root}/.git`
  })
}

export const localRepos = (model = initial) => [
  ...new Set(
    Object.values(model.git).flatMap((g) =>
      Option.match(g ? decodePlace(g.repo) : Option.none(), {
        onNone: () => [],
        onSome: ([on, repo]) => (on === null ? [repo] : [])
      })
    )
  )
]

export const bear = (model = initial, now = 0) => {
  const unborn = model.spaces.filter((s) => !model.shown.includes(s.id) && !(s.id in model.born))
  return unborn.length ? unborn.reduce((all, s) => ({ ...all, [s.id]: now }), model.born) : model.born
}

export const reveal = (model = initial, now = NO_TIME) => {
  const { locations } = locate(model.spaces, model.panes)
  const fresh = model.spaces.filter(
    (s, i) =>
      !model.shown.includes(s.id) &&
      ((locations[i]?.key ?? "") in model.git || (now !== null && now - (model.born[s.id] ?? now) > SHOW_AFTER))
  )
  return fresh.length ? { ...model, shown: [...model.shown, ...fresh.map((s) => s.id)] } : model
}

const loadingOf = (model = initial, m = NO_NAME) => {
  const layout = model.slots.find((k) => k.name === m)?.layout
  return (
    layout === "loading" ||
    (!layout && model.machines.some((k) => k.name === m && k.state === "connected")) ||
    model.spaces.some((s) => s.machine === m && !model.shown.includes(s.id))
  )
}

const machineOf = (model = initial, m = NO_NAME) => {
  const repair = m === null ? undefined : model.reconnecting[m]
  const known = model.machines.find((k) => k.name === m)
  return { repair, machine: known ?? (repair ? Option.getOrUndefined(decodeMachine(repair.machine)) : undefined) }
}

const groupOf = (model = initial, m = NO_NAME, rows = NO_ROWS, collapsed = false) => {
  const mine = rows.filter((r) => r.w.machine === m)
  const { repair, machine } = machineOf(model, m)
  const connected = !m || machine?.state === "connected"
  const broken = rebuilt(machine?.state ?? "", machine?.why ?? "") || Boolean(repair)
  const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null
  const folded = model.folded.includes(m)
  const headOnly = !collapsed && broken
  const guidance = !collapsed && login !== null
  const body = folded ? "none" : mine.length ? "rows" : loadingOf(model, m) ? "loading" : "empty"
  return { m, mine, repair, machine, connected, broken, login, folded, headOnly, guidance, body }
}

const groupsOf = (model = initial, collapsed = false) => {
  const rows = orderedRows(model).filter((r) => model.shown.includes(r.w.id))
  const remote = [
    ...new Set([
      ...rows.flatMap((r) => (r.w.machine ? [r.w.machine] : [])),
      ...model.machines.map((m) => m.name),
      ...Object.keys(model.reconnecting)
    ])
  ].sort()
  const flat = remote.length === 0
  return {
    rows,
    flat,
    loading: flat && loadingOf(model, null) && rows.length === 0,
    groups: flat ? [] : [null, ...remote].map((m) => groupOf(model, m, rows, collapsed))
  }
}

export const activeAtOf = (model = initial, collapsed = false) => {
  const { rows, flat, loading, groups } = groupsOf(model, collapsed)
  if (flat) return loading ? -1 : rows.findIndex((r) => r.w.active)
  let before = 0
  let activeAt = -1
  for (const g of groups) {
    if (g.headOnly) {
      before += 1
      continue
    }
    const extra = g.guidance ? 1 : 0
    const first = g.folded ? -1 : g.mine.findIndex((r) => r.w.active)
    if (first >= 0) activeAt = before + 1 + extra + first
    before += 1 + extra + (g.body === "rows" ? g.mine.length : g.body === "none" ? 0 : 1)
  }
  return activeAt
}

export const homeDue = (model = initial, now = 0) =>
  model.slots.find((m) => m.name === null)?.layout === "ready" &&
  !model.spaces.some((s) => s.machine === null) &&
  now - model.homeAt >= HOME_AFTER

export const startReconnect = (model = initial, name = "") => {
  const state = model.reconnecting[name]
  if (state?.busy) return null
  const { machine } = machineOf(model, name)
  if (!machine) return null
  const removed = state?.removed ?? false
  return {
    model: {
      ...model,
      reconnecting: { ...model.reconnecting, [name]: { machine: state?.machine ?? { ...machine }, removed, busy: true, error: null } }
    },
    next: removed ? "add" : "rm",
    add: reconnectArgs(machine)
  }
}

const patchReconnect = (model = initial, name = "", patch = { removed: false, busy: false, error: NO_NAME }) => {
  const state = model.reconnecting[name]
  return state ? { ...model, reconnecting: { ...model.reconnecting, [name]: { ...state, ...patch } } } : model
}

export const markRemoved = (model = initial, name = "") => {
  const state = model.reconnecting[name]
  return state ? patchReconnect(model, name, { removed: true, busy: state.busy, error: state.error ?? null }) : model
}

export const failReconnect = (model = initial, name = "", error = "") => {
  const state = model.reconnecting[name]
  return state ? patchReconnect(model, name, { removed: state.removed, busy: false, error }) : model
}

export const finishReconnect = (model = initial, name = "") => ({
  ...model,
  folded: model.folded.filter((m) => m !== name),
  reconnecting: Storage.prune(model.reconnecting, (_state, key) => key !== name)
})

export const paint = (model = initial) => {
  if (!model.live || !model.colorsLoaded || !model.spaces.length) return null
  const collect = colorsCollectable(model.spaces, model.slots, model.machines, model.machinesLoaded)
  const { colors, changed } = assignColors(model.spaces, model.colors, collect)
  return changed ? colors : null
}

export const revealStep = (model = initial) => {
  const narrow = !expanded(model.width)
  const activeAt = activeAtOf(model, narrow)
  const id = model.spaces.find((s) => s.active)?.id ?? null
  const last = model.revealed
  if (last && last.id === id && last.at === activeAt && last.narrow === narrow && model.activeAt === activeAt) return null
  const revealed = { id, at: activeAt, narrow }
  const moved = !last || last.id !== id || last.at !== activeAt || last.narrow !== narrow
  return { revealed, activeAt, scroll: moved && activeAt >= 0 ? activeAt : -1 }
}

const save = Command.make(
  "SpaceList.saveReconnecting",
  { args: { value: MachinesReconnecting.schema } },
  ({ value }) => Storage.set(MachinesReconnecting.key, MachinesReconnecting.schema, value).pipe(Effect.as(Component.noop))
)

const saveFolded = Command.make(
  "SpaceList.saveFolded",
  { args: { value: MachinesFolded.schema } },
  ({ value }) => Storage.set(MachinesFolded.key, MachinesFolded.schema, value).pipe(Effect.as(Component.noop))
)

const Start = Command.make("SpaceList.start", {}, () =>
  Effect.gen(function*() {
    const checking = yield* Herdr.checking
    const reconnecting = yield* Storage.get(MachinesReconnecting.key, MachinesReconnecting.schema)
    const folded = yield* Storage.get(MachinesFolded.key, MachinesFolded.schema)
    return Message.Started({
      live: !checking,
      reconnecting: settleReconnecting(Option.getOrElse(reconnecting, () => initial.reconnecting)),
      folded: Option.getOrElse(folded, () => initial.folded)
    })
  }))

const LoadMachines = Command.make("SpaceList.loadMachines", {}, () =>
  Herdr.hc(MACHINES_ARGS).pipe(
    Effect.map((result) => Message.MachinesLoaded({ machines: parseMachines(result) })),
    Effect.orElseSucceed(() => Message.MachinesLoaded({ machines: null }))
  ))

const hcStep = (args = NO_KEYS) =>
  Herdr.hc([...args, "--json"]).pipe(
    Effect.flatMap((result) => (result.code === 0 ? Effect.succeed(null) : Effect.succeed(hcError(result)))),
    Effect.catch((error) => Effect.succeed(error.message || "Couldn't connect."))
  )

const RemoveMachine = Command.make(
  "SpaceList.removeMachine",
  { args: { name: Schema.String, add: Schema.Array(Schema.String) } },
  ({ add, name }) =>
    hcStep(["machine", "rm", name]).pipe(
      Effect.map((error) => (error === null ? Message.MachineRemoved({ name, add }) : Message.ReconnectFailed({ name, error })))
    )
)

const AddMachine = Command.make(
  "SpaceList.addMachine",
  { args: { name: Schema.String, add: Schema.Array(Schema.String) } },
  ({ add, name }) =>
    hcStep(add).pipe(
      Effect.map((error) => (error === null ? Message.MachineAdded({ name }) : Message.ReconnectFailed({ name, error })))
    )
)

const GitCheck = Command.make(
  "SpaceList.gitCheck",
  { args: { key: Schema.String, on: Schema.NullOr(Schema.String), cwd: Schema.String } },
  ({ cwd, key, on }) =>
    Effect.gen(function*() {
      const at = yield* Clock.currentTimeMillis
      const git = (args = [""]) => Herdr.exec("git", args, { cwd, on })
      const found = yield* Effect.gen(function*() {
        const [top, common] = yield* Effect.all(
          [
            git(["rev-parse", "--path-format=absolute", "--show-toplevel"]),
            git(["rev-parse", "--path-format=absolute", "--git-common-dir"])
          ],
          { concurrency: 2 }
        )
        if (top.code !== 0 || common.code !== 0) {
          const sure = /not a git repository/i.test(top.code !== 0 ? top.stderr : common.stderr)
          return Message.GitChecked({ key, at, git: null, sure })
        }
        const [branch, counts] = yield* Effect.all(
          [git(["symbolic-ref", "-q", "HEAD"]), git(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"])],
          { concurrency: 2 }
        )
        return Message.GitChecked({ key, at, git: gitInfo(on, top.stdout, common.stdout, branch, counts), sure: true })
      })
      return found
    }).pipe(
      Effect.catch(() =>
        Clock.currentTimeMillis.pipe(Effect.map((at) => Message.GitChecked({ key, at, git: null, sure: false })))
      )
    )
)

const settle = (model = initial) => {
  if (!model.live) return { model, commands: [] }
  const shown = reveal(model, null)
  const reordered = planOrdering(shown, null)
  const colors = paint(shown)
  const painted = { ...shown, colors: colors ?? shown.colors, ordering: reordered.ordering }
  const revealing = revealStep(painted)
  const settled = revealing ? { ...painted, revealed: revealing.revealed, activeAt: revealing.activeAt } : painted
  return {
    model: Gpui.structural(settled, model) ? model : settled,
    commands: [
      ...reordered.moves.map((move) => GpuiCommand.run("space.move", move)),
      ...(colors ? [GpuiCommand.setShared(SpaceColors.key, colors)] : []),
      ...(revealing && revealing.scroll >= 0 ? [GpuiCommand.scrollToItem(SCROLL, revealing.scroll)] : [])
    ]
  }
}

const gitStarts = (model = initial) => {
  const pumped = pump(model)
  return { model: pumped.model, commands: pumped.starts.map((start) => GitCheck.make(start)) }
}

const tick = (model = initial, now = 0) => {
  const born = bear(model, now)
  const { due, fields } = dueKeys(model, now)
  const queued = enqueue({ ...model, ...fields, born }, due)
  const shown = reveal(queued, now)
  const ordered = planOrdering(shown, now)
  return { ...gitStarts({ ...shown, ordering: ordered.ordering }), moves: ordered.moves }
}

const SpaceList = Gpui.component({ name: "SheetSpaces", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(Start.make({})),
  update: ($, message) => {
    const model = $.model
    const step = Message.match(message, {
      Pressed: ({ id }) =>
        id === "sheet-new-space"
          ? $.run(GpuiCommand.run("space.new"))
          : id === "sheet-search"
          ? $.run(GpuiCommand.run("app.palette"))
          : $,
      Started: ({ folded, live, reconnecting }) => {
        const next = $.evolve({ live, reconnecting, folded })
        return live ? next.run(LoadMachines.make({})) : next
      },
      SpacesChanged: ({ spaces }) =>
        model.seeded ? $.evolve({ spaces }) : $.evolve({ spaces, seeded: true, shown: spaces.map((s) => s.id) }),
      PanesChanged: ({ panes }) => $.evolve({ panes }),
      SlotsChanged: ({ slots }) => $.evolve({ slots }),
      WindowChanged: ({ active, fullscreen, mac, visible }) => $.evolve({ active, fullscreen, mac, visible }),
      LettersChanged: ({ letters }) => $.evolve({ letters }),
      KeysChanged: ({ keys }) => $.evolve({ paletteKeys: keys }),
      WidthChanged: ({ width }) => $.evolve({ width }),
      ColorsChanged: ({ colors }) => $.evolve({ colors, colorsLoaded: true }),
      RefreshMachines: () => $.run(LoadMachines.make({})),
      MachinesLoaded: ({ machines }) => {
        if (machines === null) return $
        const reconnecting = pruneReconnecting(model.reconnecting, machines)
        const next = $.evolve({ machines, machinesLoaded: true, reconnecting })
        return Gpui.structural(reconnecting, model.reconnecting) ? next : next.run(save.make({ value: reconnecting }))
      },
      CheckNew: ({ now }) => {
        const out = tick(model, now)
        return $.set(out.model).run(...out.commands, ...out.moves.map((move) => GpuiCommand.run("space.move", move)))
      },
      KeepHome: ({ now }) => {
        const ordered = planOrdering(model, now)
        const next = ordered.ordering === model.ordering ? $ : $.evolve({ ordering: ordered.ordering })
        const moved = next.run(...ordered.moves.map((move) => GpuiCommand.run("space.move", move)))
        return homeDue(model, now)
          ? moved.evolve({ homeAt: now }).run(GpuiCommand.run("space.new", { name: "home", focus: false }))
          : moved
      },
      FolderChanged: ({ repo }) => {
        const mine = placeKey(null, repo)
        const keys = Object.keys(model.git).filter((k) => model.git[k]?.repo === mine)
        const out = gitStarts(enqueue(model, keys))
        return $.set(out.model).run(...out.commands)
      },
      GitChecked: ({ at, git, key, sure }) => {
        const out = gitStarts(settleGit(model, key, at, git, sure))
        return $.set(out.model).run(...out.commands)
      },
      Reconnect: ({ name }) => {
        const out = startReconnect(model, name)
        if (!out) return $
        const next = out.next === "rm" ? RemoveMachine.make({ name, add: out.add }) : AddMachine.make({ name, add: out.add })
        return $.set(out.model).run(save.make({ value: out.model.reconnecting }), next)
      },
      MachineRemoved: ({ add, name }) => {
        const next = markRemoved(model, name)
        return $.set(next).run(save.make({ value: next.reconnecting }), AddMachine.make({ name, add }))
      },
      MachineAdded: ({ name }) => {
        const next = finishReconnect(model, name)
        return $.set(next).run(
          saveFolded.make({ value: next.folded }),
          save.make({ value: next.reconnecting }),
          LoadMachines.make({})
        )
      },
      ReconnectFailed: ({ error, name }) => {
        const next = failReconnect(model, name, error)
        return $.set(next).run(save.make({ value: next.reconnecting }), LoadMachines.make({}))
      },
      Fold: ({ machine }) => {
        const folded = model.folded.includes(machine) ? model.folded.filter((m) => m !== machine) : [...model.folded, machine]
        return $.evolve({ folded }).run(saveFolded.make({ value: folded }))
      },
      Run: ({ args, name }) => $.run(GpuiCommand.run(name, args)),
      LogoutFix: () => $.run(GpuiCommand.openOverlay({ mod: "machine-add", kind: "dialog", width: 560 })),
      SpaceMenu: ({ id }) => $.run(openSpaceMenu(id)),
      DragStart: ({ id }) => $.evolve({ pressed: id, over: id }),
      DragOver: ({ over }) => (model.pressed === null || model.over === over ? $ : $.evolve({ over })),
      DragEnd: ({ id }) => {
        const from = model.pressed
        const next = $.evolve({ pressed: null, over: null })
        if (from !== null && model.over === id && from !== id) {
          const index = model.spaces.findIndex((s) => s.id === id)
          return index === -1 ? next : next.run(GpuiCommand.run("space.move", { id: from, index: index + 1 }))
        }
        return from === id ? next.run(GpuiCommand.run("space.select", { id })) : next
      },
      DragCancel: () => (model.pressed === null ? $ : $.evolve({ pressed: null, over: null })),
      CopyLogin: ({ login }) => $.evolve({ copiedLogin: login }).run(GpuiCommand.copy(login)),
      ListSized: () =>
        model.live && model.activeAt >= 0 ? $.run(GpuiCommand.scrollToItem(SCROLL, model.activeAt)) : $
    })
    const settled = settle(step.model)
    const out = settled.model === step.model ? step : step.set(settled.model)
    return settled.commands.length ? out.run(...settled.commands) : out
  },
  subscriptions: ($) => {
    const model = $.model
    return [
      HerdrState.spaces((spaces) =>
        Message.SpacesChanged({
          spaces: spaces.map((s) => ({
            id: s.id,
            name: s.name,
            machine: s.machine ?? null,
            active: s.active,
            status: s.status ?? null,
            folder: s.folder,
            tabs: s.tabs.map((t) => ({ id: t.id }))
          }))
        })
      ),
      HerdrState.panes((panes) =>
        Message.PanesChanged({
          panes: panes.map((p) => ({
            pane: p.pane,
            tab: p.tab,
            cwd: p.cwd ?? null,
            terminal: p.terminal ?? null,
            status: p.status ?? null,
            shell: Boolean(p.program?.shell),
            agent: Boolean(p.program?.agent)
          }))
        })
      ),
      HerdrState.machines((slots) => Message.SlotsChanged({ slots: slots.map((s) => ({ name: s.name ?? null, layout: s.layout })) })),
      HerdrState.window((w) =>
        Message.WindowChanged({
          visible: !(w && "visible" in w && w.visible === false),
          active: Boolean(w?.active),
          mac: w?.platform === "macos",
          fullscreen: Boolean(w?.fullscreen)
        })
      ),
      HerdrState.layoutOptions((options) => Message.LettersChanged({ letters: options["space_marks"] === "letter" })),
      HerdrState.keys((keys) =>
        Message.KeysChanged({ keys: keys.find((k) => k.section === "global" && k.action === "app.palette")?.keys ?? "" })
      ),
      HerdrState.layout((root) => Message.WidthChanged({ width: sidebarOf(root).width })),
      HerdrState.shared(SpaceColors.key, (value) =>
        Message.ColorsChanged({
          colors: Option.getOrElse(Schema.decodeUnknownOption(SpaceColors.schema)(value), () => initial.colors)
        })
      ),
      model.live && HerdrState.every("spaces.machines", "15 seconds", Message.RefreshMachines(), { whenVisible: true }),
      model.live && model.visible &&
      Subscription.make(
        "spaces.checkNew",
        Stream.tick("250 millis").pipe(
          Stream.mapEffect(() => Clock.currentTimeMillis),
          Stream.map((now) => Message.CheckNew({ now }))
        )
      ),
      model.live &&
      Subscription.make(
        "spaces.keepHome",
        Stream.tick("1 second").pipe(
          Stream.mapEffect(() => Clock.currentTimeMillis),
          Stream.map((now) => Message.KeepHome({ now }))
        )
      ),
      ...(model.live ? localRepos(model).map((repo) => HerdrState.folder(`spaces.folder:${repo}`, repo, () => Message.FolderChanged({ repo }))) : [])
    ]
  },
  view: (_h, model) => list(model)
})

const scroll = Gpui.scrollRef(SCROLL)

const tone = {
  dim: Gpui.themed((t) => t.dim),
  muted: Gpui.themed((t) => t.muted),
  foreground: Gpui.themed((t) => t.foreground),
  blocked: Gpui.themed((t) => t.blocked),
  accent: Gpui.themed((t) => t.accent),
  selected: Gpui.themed((t) => t.selected),
  raised: Gpui.themed((t) => t.raised),
  chrome: Gpui.themed((t) => t.chrome),
  live: Gpui.themed((t) => t.ansi2)
}

const statusTone = (status = NO_NAME) =>
  Gpui.themed((t) =>
    status === "working" ? t.working : status === "blocked" ? t.blocked : status === "done" ? t.done : status === "idle" ? t.idle : t.unknown
  )

const glyph = (status = NO_NAME) => (status === "blocked" || status === "done" ? "●" : "·")

const gitTail = Gpui.helper((h) => (g = NO_GIT, tree = false, name = "") => {
  const raw = g.branch || "detached"
  const fullName = name.toLowerCase()
  const label = withoutEmoji(name).trim().toLowerCase()
  const same = (text = "") => {
    const lower = text.toLowerCase()
    return lower === fullName || lower === label
  }
  const branch = same(raw) || raw === "master" || raw === "main" ? "" : raw
  const repo = tree || same(g.name) ? "" : g.name
  const where = [repo, branch].filter(Boolean).join(" · ")
  return h.row
    .flex_auto()
    .min_w(where ? SIDE_MIN : 0)
    .gap(5)
    .justify_end()
    .items_center()
    .text_size(11.5)
    .text_color(tone.dim)
    .children(
      where ? h.div.min_w(0).max_w(110).truncate().tooltip(where).children(where) : null,
      g.ahead > 0 ? h.div.flex_none().children(`↑${g.ahead}`) : null,
      g.behind > 0 ? h.div.flex_none().children(`↓${g.behind}`) : null
    )
})

const spaceRow = Gpui.helper(Message, (h) => (model = initial, r = NO_ROW, index = 0, fromIndex = -1) => {
  const { g, tree, w } = r
  const on = w.active
  const emoji = emojiOf(w.name)
  const fill = markFill(model.colors[w.id] ?? "", model.letters)
  const pressed = model.pressed
  const source = pressed === null ? undefined : model.spaces.find((s) => s.id === pressed)
  const base = h.col
    .key(`space-${w.id}`)
    .relative()
    .id(`space-${w.id}`)
    .px(8)
    .h(tree ? 28 : 30)
    .flex_none()
    .justify_center()
    .rounded(7)
  const lit = on ? base.bg(tone.selected) : base.hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
  const faded = pressed === w.id && model.over !== w.id ? lit.opacity(0.5) : lit
  const events = faded
    .on("mouse_down_left", Message.DragStart({ id: w.id }))
    .on("mouse_up_left", Message.DragEnd({ id: w.id }))
    .on("mouse_down_right", Message.SpaceMenu({ id: w.id }))
  const tracked = source
    ? events.on("mouse_move", Message.DragOver({ over: source.machine === w.machine ? w.id : null }))
    : events
  const mark = tree
    ? icon("branch", 13).text_color(tone.dim)
    : model.letters
    ? letterMark(w.name, model.colors[w.id] ?? "", 18, 10.5)
    : h.row
      .w(15)
      .flex_none()
      .items_center()
      .justify_center()
      .children(emoji ? h.div.text_size(13).children(emoji) : h.div.size(9).rounded(3).bg(fill))
  const line =
    pressed !== null && model.over === w.id && pressed !== w.id
      ? fromIndex < index
        ? h.div.absolute().left(0).right(0).h(2).bg(tone.accent).bottom(0)
        : fromIndex > index
        ? h.div.absolute().left(0).right(0).h(2).bg(tone.accent).top(0)
        : h.div.absolute().left(0).right(0).h(2).bg(tone.accent)
      : null
  return tracked.children(
    line,
    h.row
      .gap(9)
      .items_center()
      .children(
        tree ? h.row.pl(22).children(mark) : mark,
        h.div
          .flex_initial()
          .min_w(SIDE_MIN)
          .truncate()
          .text_color(on ? tone.foreground : tone.muted)
          .children(emoji && !tree ? withoutEmoji(w.name) : w.name),
        g ? gitTail(g, tree, w.name) : h.div.flex_1()
      )
  )
})

const compactRow = Gpui.helper(Message, (h) => (model = initial, r = NO_ROW) => {
  const { w } = r
  const emoji = emojiOf(w.name)
  const fill = markFill(model.colors[w.id] ?? "", model.letters)
  const base = h.row
    .id(`space-${w.id}`)
    .relative()
    .w(RAIL_CELL)
    .h(26)
    .rounded(6)
    .justify_center()
    .items_center()
  const lit = w.active ? base.bg(tone.selected) : base.hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
  return h.row.flex_none().justify_center().children(
    lit
      .on("click", Message.Run({ name: "space.select", args: { id: w.id } }))
      .on("mouse_down_right", Message.SpaceMenu({ id: w.id }))
      .tooltip(w.name)
      .children(
        model.letters
          ? letterMark(w.name, model.colors[w.id] ?? "", 18, 10.5)
          : emoji
          ? h.div.text_size(14).children(emoji)
          : h.div.size(12).rounded(4).bg(fill).opacity(w.active ? 1 : 0.75),
        h.div.absolute().right(2).text_size(10).text_color(statusTone(w.status)).children(glyph(w.status))
      )
  ).key(`space-${w.id}`)
})

const loadingRow = Gpui.helper(Message, (h) => (m = NO_NAME, collapsed = false) => {
  const row = h.row
    .key(`machine-loading-${m ?? "local"}`)
    .id(`machine-loading-${m ?? "local"}`)
    .h(28)
    .flex_none()
    .px(collapsed ? 0 : 8)
    .items_center()
    .text_size(12)
    .text_color(tone.dim)
  return (collapsed ? row.justify_center() : row).children(collapsed ? "…" : "Loading…")
})

const machineHead = Gpui.helper(Message, (h) => (model = initial, m = NO_NAME, collapsed = false) => {
  const { broken, connected, folded, login, machine, repair } = groupOf(model, m, NO_ROWS, collapsed)
  const id = m ?? "local"
  const state = machineState(machine?.state ?? "asleep")
  const machineIcon = icon(m ? "server" : "monitor", 13)
  const base = h.row
    .id(`machine-${id}`)
    .h(26)
    .flex_none()
    .px(collapsed ? 0 : 8)
    .gap(7)
    .items_center()
    .text_size(11)
    .text_color(tone.dim)
  const railed = collapsed
    ? base
      .mt(4)
      .w(RAIL_CELL)
      .justify_center()
      .rounded(6)
      .tooltip(
        login
          ? `${m} needs a login: run ${login}. Click for Copy.`
          : m
          ? `${m} · ${connected ? "connected" : state}`
          : "This computer"
      )
    : base
  const clickable = railed
    .cursor_pointer()
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
    .on(
      "click",
      collapsed && login ? Message.Run({ name: "app.settings", args: { section: "machines" } }) : Message.Fold({ machine: m })
    )
  const logout = machine?.keeps_running_after_logout === false
    ? h.div
      .id(`machine-logout-${m}`)
      .flex_none()
      .text_color(tone.blocked)
      .tooltip("Agents stop when you disconnect. Click for the fix.")
      .on("click", Message.LogoutFix(), { preventDefault: "always" })
      .children("⚠")
    : null
  if (collapsed) {
    const badge = m
      ? h.div.absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(tone.chrome).bg(connected ? tone.live : tone.dim)
      : null
    return clickable.children(logout, h.div.relative().flex_none().children(machineIcon, badge))
  }
  const repairing = broken
    ? h.row
      .flex_none()
      .gap(3)
      .items_center()
      .children(
        h.div.max_w(140).truncate().children(repair?.error || "rebuilt ·"),
        h.div
          .id(`machine-connect-${m}`)
          .text_color(repair?.error ? tone.blocked : tone.muted)
          .hover(Gpui.themed((t) => (s) => s.text_color(t.foreground)))
          .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
          .on("click", Message.Reconnect({ name: m ?? "" }), { preventDefault: "always" })
          .children(repair?.busy ? "Connecting…" : "Connect")
      )
    : null
  const add = connected
    ? h.div
      .id(`machine-add-${id}`)
      .flex_none()
      .px(4)
      .rounded(4)
      .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
      .on("click", Message.Run({ name: "space.new", args: { machine: m ?? "" } }), { preventDefault: "always" })
      .children("+")
    : null
  return clickable.children(
    logout,
    machineIcon,
    h.div.flex_1().truncate().children(m ?? "This computer"),
    !connected && !broken && !login ? h.div.flex_none().children(state) : null,
    repairing,
    add,
    h.div.size(6).rounded(3).flex_none().bg(connected ? tone.live : tone.dim),
    icon(folded ? "chevron-right" : "chevron-down", 11)
  )
})

const emptyRow = Gpui.helper(Message, (h) => (m = NO_NAME, collapsed = false) => {
  const base = h.row
    .id(`machine-new-${m ?? "local"}`)
    .h(28)
    .flex_none()
    .px(collapsed ? 0 : 8)
    .gap(7)
    .items_center()
    .rounded(7)
    .text_size(12)
    .text_color(tone.dim)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
    .on("click", Message.Run({ name: "space.new", args: { machine: m ?? "" } }))
  return collapsed
    ? base
      .w(RAIL_CELL)
      .rounded(6)
      .justify_center()
      .tooltip(`New space on ${m ?? "this computer"}`)
      .children(
        h.row.size(18).rounded(5).border_1().border_color(tone.dim).items_center().justify_center().children(icon("plus", 10))
      )
    : base.children(icon("plus", 12), "New space there")
})

const guidanceRow = Gpui.helper(Message, (h) => (model = initial, m = "", login = "") =>
  h.col
    .key(`machine-guidance-${m}`)
    .px(8)
    .pb(6)
    .gap(3)
    .flex_none()
    .children(
      h.div.text_size(11).text_color(tone.blocked).children("needs a login: run"),
      h.row
        .gap(5)
        .items_center()
        .children(
          h.div.flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(tone.muted).children(login),
          h.div
            .id(`machine-login-copy-${m}`)
            .flex_none()
            .px(5)
            .py(2)
            .rounded(4)
            .text_size(11)
            .text_color(tone.foreground)
            .bg(tone.raised)
            .cursor_pointer()
            .hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
            .on("click", Message.CopyLogin({ login }), { preventDefault: "always" })
            .children(model.copiedLogin === login ? "Copied" : "Copy")
        )
    ))

const spaceItems = Gpui.helper(Message, (h) => (model = initial, collapsed = false) => {
  const { flat, groups, loading, rows } = groupsOf(model, collapsed)
  const fromIndex = model.pressed === null ? -1 : model.spaces.findIndex((s) => s.id === model.pressed)
  const draw = (r = NO_ROW) =>
    collapsed ? compactRow(model, r) : spaceRow(model, r, model.spaces.findIndex((s) => s.id === r.w.id), fromIndex)
  if (flat) return loading ? [loadingRow(null, false)] : rows.map(draw)
  return groups.flatMap((g) => {
    const head = machineHead(model, g.m, collapsed).key(`machine-${g.m ?? "local"}`)
    if (g.headOnly) return [head]
    const cell = collapsed ? h.row.key(`machine-${g.m ?? "local"}`).flex_none().justify_center().children(head) : head
    const guidance = g.guidance && g.login !== null ? [guidanceRow(model, g.m ?? "", g.login)] : []
    const body =
      g.body === "none"
        ? []
        : g.body === "rows"
        ? g.mine.map(draw)
        : g.body === "loading"
        ? [loadingRow(g.m, collapsed)]
        : [
          collapsed
            ? h.row.key(`machine-new-${g.m ?? "local"}`).flex_none().justify_center().children(emptyRow(g.m, collapsed))
            : emptyRow(g.m, collapsed).key(`machine-new-${g.m ?? "local"}`)
        ]
    return [cell, ...guidance, ...body]
  })
})

const list = Gpui.helper(Message, (h) => (model = initial) => {
  const narrow = !expanded(model.width)
  const search = model.mac && !narrow && !model.fullscreen
  const root = h.col.size_full().min_h(0).text_size(13)
  const watched = model.pressed === null
    ? root
    : root.on("window_mouse_move", (e) => (e.pressed_button !== "left" ? Message.DragCancel() : undefined))
  const title = heading(narrow ? "" : "Spaces", "sheet-new-space", "plus", "New space").mt(1).mx(narrow ? 0 : 8)
  return watched.children(
    search ? h.row.flex_none().px(8).children(searchRow(formatShortcut(model.paletteKeys, model.mac), model.width)) : null,
    narrow ? title.justify_center().px(0) : title,
    h.col
      .id("sheet-spaces")
      .flex_1()
      .min_h(0)
      .px(narrow ? 0 : 8)
      .overflow_y_scrollbar()
      .mode("hover")
      .track_scroll(scroll)
      .on("size_change", Message.ListSized())
      .on("mouse_up_left", Message.DragCancel())
      .children(...spaceItems(model, narrow))
  )
})

export { SpaceList }
