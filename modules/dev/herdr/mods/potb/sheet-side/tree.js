import { Clock, Command, Component, Effect, Gpui, GpuiCommand, Herdr, HerdrState, Option, Schema, Storage, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"
import { advance, begin, expire, Journal, Move, MOVE_WAIT, MOVES_KEY, nextMove, recover, Snapshot } from "../repo/gather.js"
import { HOME, isHome, placeKey, resolve, toCommands } from "../repo/repo.js"
import {
  age,
  AgentsChanged,
  AgentsPendingPins,
  assignColors,
  changedStatus,
  chromeCases,
  colorsCollectable,
  CoreMachine,
  expanded,
  hcError,
  HelpersFolded,
  icon,
  iconPath,
  letterMark,
  MACHINES_ARGS,
  machineState,
  MachinesFolded,
  MachinesReconnecting,
  markFill,
  openSpaceMenu,
  parseMachines,
  pruneChanged,
  pruneHelpers,
  pruneReconnecting,
  rebuilt,
  reconnectArgs,
  settleReconnecting,
  sidebarOf,
  SpaceColors,
  Step,
  stepCommands,
  toggleSteps,
  TAB_TITLES_KEY,
  TOP,
  topOf,
  topWanted,
  TreeFolded
} from "./common.js"
import {
  Agent,
  Entry,
  headerFolder,
  labelsFor,
  NO_GROUP,
  NO_WORKTREE,
  folderKey,
  Pane,
  Pin,
  Place,
  Places,
  placeOfSpace,
  Program,
  settled,
  SHOW_AFTER,
  Space,
  Terminal,
  topStatus,
  treeOf
} from "./tree-model.js"

export const AT_ONCE = 6
const HOME_AFTER = 5000
const RAIL_CELL = 32
const SCROLL = "tree"
const PINNED = "pinned"

const Slot = Schema.Struct({ name: Schema.NullOr(Schema.String), layout: Schema.String })
const Focus = Schema.NullOr(Schema.Struct({ tab: Schema.String, pane: Schema.NullOr(Schema.String), agent: Schema.NullOr(Schema.String) }))
const Revealed = Schema.Struct({ id: Schema.NullOr(Schema.String), at: Schema.Number, narrow: Schema.Boolean })

const Model = Schema.Struct({
  live: Schema.Boolean,
  loaded: Schema.Boolean,
  visible: Schema.Boolean,
  active: Schema.Boolean,
  mac: Schema.Boolean,
  fullscreen: Schema.Boolean,
  lights: Schema.Boolean,
  windowSeen: Schema.Boolean,
  sessions: Schema.Record(Schema.String, Schema.String),
  top: Schema.Literals(["shown", "hidden", "absent"]),
  letters: Schema.Boolean,
  helpersOption: Schema.Boolean,
  width: Schema.Number,
  now: Schema.Number,
  spaces: Schema.Array(Space),
  panes: Schema.Array(Pane),
  agents: Schema.Array(Agent),
  terminals: Schema.Array(Terminal),
  slots: Schema.Array(Slot),
  focus: Focus,
  colors: SpaceColors.schema,
  colorsLoaded: Schema.Boolean,
  machines: Schema.Array(CoreMachine),
  machinesLoaded: Schema.Boolean,
  reconnecting: MachinesReconnecting.schema,
  folded: MachinesFolded.schema,
  groupsFolded: TreeFolded.schema,
  helpers: HelpersFolded.schema,
  changed: AgentsChanged.schema,
  storedPins: AgentsPendingPins.schema,
  pendingPins: Schema.Record(Schema.String, Pin),
  writingPins: Schema.Array(Schema.String),
  restoringPins: Schema.Array(Schema.String),
  token: Schema.Number,
  places: Places,
  seen: Schema.Record(Schema.String, Schema.Number),
  pending: Schema.Array(Schema.String),
  running: Schema.Array(Schema.String),
  failed: Schema.Array(Schema.String),
  busy: Schema.Record(Schema.String, Schema.Boolean),
  ready: Schema.Record(Schema.String, Schema.Boolean),
  homeAt: Schema.Number,
  homeFolder: Schema.String,
  pressed: Schema.NullOr(Schema.String),
  over: Schema.NullOr(Schema.String),
  hovered: Schema.NullOr(Schema.String),
  activeAt: Schema.Number,
  revealed: Schema.NullOr(Revealed),
  copiedLogin: Schema.NullOr(Schema.String),
  order: Schema.Array(Schema.String),
  panesLoaded: Schema.Boolean,
  agentsLoaded: Schema.Boolean,
  terminalsLoaded: Schema.Boolean,
  move: Schema.NullOr(Move),
  moves: Schema.Number,
  journal: Journal,
  snapshot: Schema.NullOr(Snapshot),
  recover: Schema.Boolean
})

const Message = UiSchema.TaggedEnum({
  ...chromeCases,
  Started: {
    live: Schema.Boolean,
    now: Schema.Number,
    reconnecting: MachinesReconnecting.schema,
    folded: MachinesFolded.schema,
    groupsFolded: TreeFolded.schema,
    changed: AgentsChanged.schema,
    helpers: HelpersFolded.schema,
    pins: AgentsPendingPins.schema,
    journal: Journal,
    home: Schema.String
  },
  SpacesChanged: { spaces: Schema.Array(Space) },
  PanesChanged: { panes: Schema.Array(Pane) },
  GotAgents: { agents: Schema.Array(Agent) },
  GotTerminals: { terminals: Schema.Array(Terminal) },
  SlotsChanged: { slots: Schema.Array(Slot) },
  FocusChanged: { focus: Focus },
  WindowChanged: { visible: Schema.Boolean, active: Schema.Boolean, mac: Schema.Boolean, fullscreen: Schema.Boolean, lights: Schema.Boolean },
  OptionsChanged: { letters: Schema.Boolean, helpers: Schema.Boolean },
  WidthChanged: { width: Schema.Number, top: Schema.Literals(["shown", "hidden", "absent"]) },
  ColorsChanged: { colors: SpaceColors.schema },
  SessionsChanged: { sessions: Schema.Record(Schema.String, Schema.String) },
  Polled: {},
  Stamped: { now: Schema.Number },
  Tick: { now: Schema.Number },
  KeepHome: { now: Schema.Number },
  MachinesLoaded: { machines: Schema.NullOr(Schema.Array(CoreMachine)) },
  Resolved: { key: Schema.String, place: Schema.NullOr(Place), ok: Schema.Boolean, at: Schema.Number },
  FolderChanged: { repo: Schema.String },
  Reconnect: { name: Schema.String },
  MachineRemoved: { name: Schema.String, add: Schema.Array(Schema.String) },
  MachineAdded: { name: Schema.String },
  ReconnectFailed: { name: Schema.String, error: Schema.String },
  FoldMachine: { machine: Schema.NullOr(Schema.String) },
  FoldGroup: { key: Schema.String },
  Run: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) },
  Route: { key: Schema.String },
  NewSession: { machine: Schema.String },
  LogoutFix: {},
  AddMachine: {},
  SpaceMenu: { id: Schema.String },
  DragStart: { id: Schema.String },
  DragOver: { over: Schema.NullOr(Schema.String) },
  DragEnd: { id: Schema.String, fold: Schema.String },
  DragCancel: {},
  CopyLogin: { login: Schema.String },
  ListSized: {},
  Hovered: { address: Schema.String, over: Schema.Boolean },
  FocusRow: { space: Schema.String, pane: Schema.String },
  HelperClicked: { terminal: Schema.String, listed: Schema.Boolean },
  ToggledHelpers: { address: Schema.String },
  TogglePin: { address: Schema.String },
  PinWritten: { address: Schema.String, token: Schema.Number, accepted: Schema.Boolean },
  PinExpired: { address: Schema.String, token: Schema.Number },
  Expand: {},
  Stepped: { steps: Schema.Array(Step) },
  MoveExpired: { token: Schema.Number }
})

export const initial = Model.make({
  live: false,
  loaded: false,
  visible: true,
  active: false,
  mac: false,
  fullscreen: false,
  lights: false,
  windowSeen: false,
  sessions: {},
  top: "absent",
  letters: false,
  helpersOption: false,
  width: sidebarOf(undefined).width,
  now: 0,
  spaces: [],
  panes: [],
  agents: [],
  terminals: [],
  slots: [],
  focus: null,
  colors: {},
  colorsLoaded: false,
  machines: [],
  machinesLoaded: false,
  reconnecting: {},
  folded: [],
  groupsFolded: [],
  helpers: {},
  changed: {},
  storedPins: [],
  pendingPins: {},
  writingPins: [],
  restoringPins: [],
  token: 0,
  places: {},
  seen: {},
  pending: [],
  running: [],
  failed: [],
  busy: {},
  ready: {},
  homeAt: 0,
  homeFolder: "",
  pressed: null,
  over: null,
  hovered: null,
  activeAt: -1,
  revealed: null,
  copiedLogin: null,
  order: [],
  panesLoaded: false,
  agentsLoaded: false,
  terminalsLoaded: false,
  move: null,
  moves: 0,
  journal: [],
  snapshot: null,
  recover: false
})

const NO_TEXT = Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(null)
const NO_KEYS = Schema.decodeUnknownSync(Schema.Array(Schema.String))([])
const NO_ENTRY = Schema.decodeUnknownSync(Entry)({
  shell: false,
  status: null,
  address: "",
  pane: "",
  space: "",
  space_name: "",
  tab: "",
  tab_name: "",
  program: null,
  title: "",
  cwd: null,
  pinned: false,
  focused: false
})
const NO_TERMINAL = Schema.decodeUnknownSync(Terminal)({ address: "", live: false, pinned: false, parent: null, status: null, name: "", program: null })
const NO_PROGRAM = Schema.decodeUnknownSync(Schema.NullOr(Program))(null)
const Location = Schema.fromJsonString(Schema.Tuple([Schema.NullOr(Schema.String), Schema.String]))
const decodeLocation = Schema.decodeUnknownOption(Location)
const decodeMachine = Schema.decodeUnknownOption(CoreMachine)
const decodeHex = Schema.decodeUnknownOption(Schema.TemplateLiteral(["#", Schema.String]))
const opaque = Schema.decodeUnknownSync(Schema.Unknown)(null)

const without = (list = NO_KEYS, drop = "") => list.filter((item) => item !== drop)
const withItem = (list = NO_KEYS, item = "") => (list.includes(item) ? list : [...list, item])
const toggled = (list = NO_KEYS, item = "") => (list.includes(item) ? without(list, item) : [...list, item])
const sameList = (a = NO_KEYS, b = NO_KEYS) => a.length === b.length && a.every((value, i) => value === b[i])
const slotKey = (name = NO_TEXT) => name ?? ""

const text = (value = opaque) => (typeof value === "string" ? value : "")
const textOrNull = (value = opaque) => (typeof value === "string" ? value : null)

const programOf = (value = opaque) => {
  if (typeof value !== "object" || value === null) return null
  const fields = Object.fromEntries(Object.entries(value))
  return {
    key: text(fields["key"]),
    name: text(fields["name"]),
    icon: textOrNull(fields["icon"]),
    tint: fields["tint"] === true,
    shell: fields["shell"] === true,
    agent: fields["agent"] === true
  }
}

const terminalOf = (value = opaque) => {
  const fields = typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {}
  const labels = fields["labels"]
  const pinned = typeof labels === "object" && labels !== null ? Boolean(Object.fromEntries(Object.entries(labels))["herdr.pinned"]) : false
  return {
    address: text(fields["address"]),
    live: fields["state"] === "live",
    pinned,
    parent: textOrNull(fields["parent"]) || null,
    status: textOrNull(fields["status"]),
    name: text(fields["name"]) || text(fields["template"]),
    program: programOf(fields["program"])
  }
}

export const narrowOf = (model = initial) => !expanded(model.width)

export const remoteOf = (model = initial) =>
  [
    ...new Set([
      ...model.spaces.flatMap((s) => (s.machine ? [s.machine] : [])),
      ...model.machines.map((m) => m.name),
      ...Object.keys(model.reconnecting)
    ])
  ].sort()

export const treeFor = (model = initial) =>
  treeOf({
    spaces: model.spaces,
    panes: model.panes,
    agents: model.agents,
    terminals: model.terminals,
    places: model.places,
    remote: remoteOf(model),
    narrow: narrowOf(model),
    seen: model.seen,
    now: model.now,
    pins: model.pendingPins
  })

export const placesOf = (model = initial) => {
  const spaceByTab = new Map(model.spaces.flatMap((s) => s.tabs.map((tab) => [tab.id, s])))
  const out = new Map(model.spaces.map((s) => [placeOfSpace(s, model.panes), s.machine]))
  for (const space of model.spaces) if (space.folder) out.set(folderKey(space), space.machine)
  for (const pane of model.panes) {
    const space = spaceByTab.get(pane.tab)
    if (!space || !pane.terminal) continue
    out.set(placeKey(space.machine, pane.cwd || space.folder), space.machine)
  }
  return out
}

const paneKeys = (model = initial) => {
  const spaceByTab = new Map(model.spaces.flatMap((s) => s.tabs.map((tab) => [tab.id, s])))
  return new Map(
    model.panes.flatMap((pane) => {
      const space = spaceByTab.get(pane.tab)
      return space && pane.terminal ? [[pane.pane, placeKey(space.machine, pane.cwd || space.folder)]] : []
    })
  )
}

const sameRepoKeys = (model = initial, key = "") => {
  const repo = model.places[key]?.repo.key
  return [key, ...(repo ? Object.keys(model.places).filter((k) => model.places[k]?.repo.key === repo) : [])]
}

export const dueKeys = (model = initial) => {
  const current = placesOf(model)
  const places = Storage.prune(model.places, (_place, key) => current.has(key))
  const seen = Storage.prune(model.seen, (_at, key) => current.has(key))
  const failed = model.failed.filter((key) => current.has(key))
  const due = new Set(
    [...current.keys()].filter((key) => !(key in places) && !failed.includes(key) && !model.running.includes(key) && !model.pending.includes(key))
  )
  const byPane = paneKeys(model)
  const busy = model.panes.reduce((all, p) => {
    const key = byPane.get(p.pane)
    if (!key) return all
    const working = p.status === "working" || !(p.program?.shell || p.program?.agent)
    if (model.busy[p.pane] && !working) for (const k of sameRepoKeys({ ...model, places }, key)) due.add(k)
    return { ...all, [p.pane]: working }
  }, initial.busy)
  const returned = new Set(model.slots.filter((m) => m.layout === "ready" && model.ready[slotKey(m.name)] === false).map((m) => m.name))
  const ready = model.slots.reduce((all, m) => ({ ...all, [slotKey(m.name)]: m.layout === "ready" }), model.ready)
  for (const [key, machine] of current) if (returned.has(machine)) due.add(key)
  const retried = failed.filter((key) => !returned.has(current.get(key) ?? null))
  return { due: [...due], fields: { places, seen, failed: retried, busy, ready } }
}

export const pump = (model = initial, keys = NO_KEYS) => {
  const queued = keys.reduce((pending, key) => withItem(pending, key), model.pending)
  const running = [...model.running]
  const pending = [...NO_KEYS]
  const starts = [{ key: "", folder: "", machine: NO_TEXT }].slice(0, 0)
  for (const key of queued) {
    const where = Option.getOrUndefined(decodeLocation(key))
    if (!where) continue
    if (running.length >= AT_ONCE || running.includes(key)) {
      pending.push(key)
      continue
    }
    running.push(key)
    starts.push({ key, machine: where[0], folder: where[1] })
  }
  return { model: { ...model, running, pending }, starts }
}

const unshown = (model = initial) =>
  [...placesOf(model).keys()].some((key) => model.places[key] === undefined && !model.failed.includes(key))

export const stampSeen = (model = initial, now = 0) => {
  const fresh = [...placesOf(model).keys()].filter((key) => model.places[key] === undefined && !(key in model.seen))
  return fresh.length ? { ...model, seen: { ...model.seen, ...Object.fromEntries(fresh.map((key) => [key, now])) } } : model
}

export const homeDue = (model = initial, now = 0) =>
  model.homeFolder !== "" &&
  model.slots.find((m) => m.name === null)?.layout === "ready" &&
  !model.spaces.some(isHome) &&
  now - model.homeAt >= HOME_AFTER

export const paint = (model = initial) => {
  if (!model.live || !model.colorsLoaded || !model.spaces.length) return null
  const collect = colorsCollectable(model.spaces, model.slots, model.machines, model.machinesLoaded)
  const { colors, changed } = assignColors(model.spaces, model.colors, collect)
  return changed ? colors : null
}

const machineOf = (model = initial, m = NO_TEXT) => {
  const repair = m === null ? undefined : model.reconnecting[m]
  const known = model.machines.find((k) => k.name === m)
  return { repair, machine: known ?? (repair ? Option.getOrUndefined(decodeMachine(repair.machine)) : undefined) }
}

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

const patchReconnect = (model = initial, name = "", patch = { removed: false, busy: false, error: NO_TEXT }) => {
  const state = model.reconnecting[name]
  return state ? { ...model, reconnecting: { ...model.reconnecting, [name]: { ...state, ...patch } } } : model
}

const markRemoved = (model = initial, name = "") => {
  const state = model.reconnecting[name]
  return state ? patchReconnect(model, name, { removed: true, busy: state.busy, error: state.error ?? null }) : model
}

const failReconnect = (model = initial, name = "", error = "") => {
  const state = model.reconnecting[name]
  return state ? patchReconnect(model, name, { removed: state.removed, busy: false, error }) : model
}

const finishReconnect = (model = initial, name = "") => ({
  ...model,
  folded: model.folded.filter((m) => m !== name),
  reconnecting: Storage.prune(model.reconnecting, (_state, key) => key !== name)
})

const sectionOf = (model = initial, m = NO_TEXT, size = 0, collapsed = false) => {
  const { repair, machine } = machineOf(model, m)
  const connected = !m || machine?.state === "connected"
  const broken = rebuilt(machine?.state ?? "", machine?.why ?? "") || Boolean(repair)
  const login = machine?.state === "needs_login" ? `hc machine login ${m}` : null
  const folded = model.folded.includes(m)
  const layout = model.slots.find((k) => k.name === m)?.layout
  const loading = layout === "loading" ||
    (!layout && model.machines.some((k) => k.name === m && k.state === "connected")) ||
    model.spaces.some((s) => s.machine === m)
  const body = folded ? "none" : size ? "rows" : loading ? "loading" : "empty"
  return { m, repair, machine, connected, broken, login, folded, headOnly: !collapsed && broken, guidance: !collapsed && login !== null, body }
}

const NO_SECTION = sectionOf()
const NO_HELPER = { terminal: NO_TERMINAL, status: NO_TEXT, lines: NO_KEYS }
const NO_ITEM = { agent: NO_ENTRY, state: NO_TEXT }
const NO_LINE = {
  kind: "",
  key: "",
  section: NO_SECTION,
  group: NO_GROUP,
  wt: NO_WORKTREE,
  space: { id: "", name: "", machine: NO_TEXT, active: false },
  item: NO_ITEM,
  helper: NO_HELPER,
  parent: "",
  members: 0,
  open: true,
  depth: 0,
  guides: NO_KEYS,
  focus: false
}

const INDENT = 14
const indentOf = (depth = 0) => 8 + depth * INDENT

const guideAt = (lines = [NO_LINE], i = 0, level = 0) => {
  const own = lines[i]?.depth === level + 1
  for (let j = i + 1; j < lines.length; j++) {
    const depth = lines[j]?.depth ?? 0
    if (depth <= level) return own ? "└" : ""
    if (depth === level + 1) return own ? "├" : "│"
  }
  return own ? "└" : ""
}

const guided = (lines = [NO_LINE]) =>
  lines.map((line, i) => ({ ...line, guides: Array.from({ length: line.depth }, (_, level) => guideAt(lines, i, level)) }))

export const linesOf = (model = initial) => {
  const narrow = narrowOf(model)
  const tree = treeFor(model)
  const tab = model.focus?.tab ?? null
  const out = [NO_LINE].slice(0, 0)
  const rows = (items = NO_GROUP.rows, group = NO_GROUP, depth = 0) => {
    for (const item of items) {
      const a = item.agent
      out.push({ ...NO_LINE, kind: "row", key: `row-${a.address}`, group, item, depth, focus: a.focused })
      if (narrow || a.shell) continue
      const kids = tree.helpers.get(a.address) ?? []
      const forced = kids.some((k) => k.status === "blocked")
      if ((model.helpers[a.address] ?? model.helpersOption) && !forced) continue
      for (const helper of kids) out.push({ ...NO_LINE, kind: "helper", key: `helper-${a.address}-${helper.terminal.address}`, helper, parent: a.address, depth: depth + 1 })
    }
  }
  const has = (items = NO_GROUP.rows) => items.some((item) => item.agent.tab === tab)
  if (tree.pinned.length) {
    const open = !model.groupsFolded.includes(PINNED)
    if (!narrow) out.push({ ...NO_LINE, kind: "pinned", key: PINNED, members: tree.pinned.length, open })
    if (open || narrow) rows(tree.pinned, NO_GROUP, 1)
  }
  const base = narrow ? 0 : 1
  for (const s of tree.sections) {
    const size = s.groups.length + s.loose.length
    const section = sectionOf(model, s.machine, size, narrow)
    out.push({ ...NO_LINE, kind: "machine", key: `machine-${s.machine ?? "local"}`, section })
    if (section.headOnly) continue
    if (section.guidance) out.push({ ...NO_LINE, kind: "guidance", key: `guidance-${s.machine ?? "local"}`, section, depth: base })
    if (section.body === "loading") out.push({ ...NO_LINE, kind: "loading", key: `loading-${s.machine ?? "local"}`, section, depth: base })
    if (section.body === "empty") out.push({ ...NO_LINE, kind: "empty", key: `empty-${s.machine ?? "local"}`, section, depth: base })
    if (section.body !== "rows") continue
    for (const group of s.groups) {
      const open = group.home || !model.groupsFolded.includes(group.key)
      const members = group.rows.length + group.worktrees.reduce((n, wt) => n + wt.rows.length, 0)
      const here = has(group.rows) || group.worktrees.some((wt) => has(wt.rows))
      if (!group.home) out.push({ ...NO_LINE, kind: "group", key: `group-${group.key}`, group, members, open, depth: base, focus: here })
      if (!open && !narrow) continue
      rows(group.rows, group, base + (group.home ? 0 : 1))
      for (const wt of group.worktrees) {
        if (!narrow) out.push({ ...NO_LINE, kind: "worktree", key: `worktree-${group.key}-${wt.key}`, group, wt, depth: base + 1, focus: has(wt.rows) })
        rows(wt.rows, group, base + 2)
      }
    }
    for (const space of s.loose) out.push({ ...NO_LINE, kind: "space", key: `space-${space.id}`, space, depth: base, focus: space.active })
  }
  if (!narrow) out.push({ ...NO_LINE, kind: "add-machine", key: "add-machine" })
  return { lines: narrow ? out : guided(out), tree }
}

export const activeAtOf = (model = initial) => {
  const { lines } = linesOf(model)
  const row = lines.findIndex((line) => line.kind === "row" && line.focus)
  return row >= 0 ? row : lines.findIndex((line) => line.kind === "group" && line.focus)
}

const revealStep = (model = initial) => {
  const narrow = narrowOf(model)
  const activeAt = activeAtOf(model)
  const id = model.focus?.pane ?? model.focus?.tab ?? null
  const last = model.revealed
  if (last && last.id === id && last.at === activeAt && last.narrow === narrow && model.activeAt === activeAt) return null
  const moved = !last || last.id !== id || last.at !== activeAt || last.narrow !== narrow
  return { revealed: { id, at: activeAt, narrow }, activeAt, scroll: moved && activeAt >= 0 ? activeAt : -1 }
}

const SaveReconnecting = Command.make("Tree.saveReconnecting", { args: { value: MachinesReconnecting.schema } }, ({ value }) =>
  Storage.set(MachinesReconnecting.key, MachinesReconnecting.schema, value).pipe(Effect.as(Component.noop)))

const SaveFolded = Command.make("Tree.saveFolded", { args: { value: MachinesFolded.schema } }, ({ value }) =>
  Storage.set(MachinesFolded.key, MachinesFolded.schema, value).pipe(Effect.as(Component.noop)))

const SaveGroupsFolded = Command.make("Tree.saveGroupsFolded", { args: { value: TreeFolded.schema } }, ({ value }) =>
  Storage.set(TreeFolded.key, TreeFolded.schema, value).pipe(Effect.as(Component.noop)))

const SaveChanged = Command.make("Tree.saveChanged", { args: { value: AgentsChanged.schema } }, ({ value }) =>
  Storage.set(AgentsChanged.key, AgentsChanged.schema, value).pipe(Effect.as(Component.noop)))

const SaveHelpers = Command.make("Tree.saveHelpers", { args: { value: HelpersFolded.schema } }, ({ value }) =>
  Storage.set(HelpersFolded.key, HelpersFolded.schema, value).pipe(Effect.as(Component.noop)))

const SaveMoves = Command.make("Tree.saveMoves", { args: { value: Journal } }, ({ value }) =>
  Storage.set(MOVES_KEY, Journal, value).pipe(Effect.as(Component.noop)))

const SavePins = Command.make("Tree.savePins", { args: { value: AgentsPendingPins.schema } }, ({ value }) =>
  Storage.set(AgentsPendingPins.key, AgentsPendingPins.schema, value).pipe(Effect.as(Component.noop)))

const Start = Command.make("Tree.start", {}, () =>
  Effect.gen(function*() {
    const checking = yield* Herdr.checking
    const now = yield* Clock.currentTimeMillis
    const reconnecting = yield* Storage.get(MachinesReconnecting.key, MachinesReconnecting.schema)
    const folded = yield* Storage.get(MachinesFolded.key, MachinesFolded.schema)
    const groupsFolded = yield* Storage.get(TreeFolded.key, TreeFolded.schema)
    const changed = yield* Storage.get(AgentsChanged.key, AgentsChanged.schema)
    const helpers = yield* Storage.get(HelpersFolded.key, HelpersFolded.schema)
    const pins = yield* Storage.get(AgentsPendingPins.key, AgentsPendingPins.schema)
    const journal = yield* Storage.get(MOVES_KEY, Journal)
    const home = yield* Herdr.home
    return Message.Started({
      live: !checking,
      now,
      reconnecting: settleReconnecting(Option.getOrElse(reconnecting, () => initial.reconnecting)),
      folded: Option.getOrElse(folded, () => initial.folded),
      groupsFolded: Option.getOrElse(groupsFolded, () => initial.groupsFolded),
      changed: Option.getOrElse(changed, () => initial.changed),
      helpers: Option.getOrElse(helpers, () => initial.helpers),
      pins: Option.getOrElse(pins, () => initial.storedPins),
      journal: Option.getOrElse(journal, () => initial.journal),
      home
    })
  }))

const Stamp = Command.make("Tree.stamp", {}, () => Clock.currentTimeMillis.pipe(Effect.map((now) => Message.Stamped({ now }))))

const LoadMachines = Command.make("Tree.loadMachines", {}, () =>
  Herdr.hc(MACHINES_ARGS).pipe(
    Effect.map((result) => Message.MachinesLoaded({ machines: parseMachines(result) })),
    Effect.orElseSucceed(() => Message.MachinesLoaded({ machines: null }))
  ))

const hcStep = (args = NO_KEYS) =>
  Herdr.hc([...args, "--json"]).pipe(
    Effect.flatMap((result) => Effect.succeed(result.code === 0 ? null : hcError(result))),
    Effect.catch((error) => Effect.succeed(error.message || "Couldn't connect."))
  )

const RemoveMachine = Command.make("Tree.removeMachine", { args: { name: Schema.String, add: Schema.Array(Schema.String) } }, ({ add, name }) =>
  hcStep(["machine", "rm", name]).pipe(
    Effect.map((error) => (error === null ? Message.MachineRemoved({ name, add }) : Message.ReconnectFailed({ name, error })))
  ))

const AddMachine = Command.make("Tree.addMachine", { args: { name: Schema.String, add: Schema.Array(Schema.String) } }, ({ add, name }) =>
  hcStep(add).pipe(
    Effect.map((error) => (error === null ? Message.MachineAdded({ name }) : Message.ReconnectFailed({ name, error })))
  ))

const COUNTS = ["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]

const Resolve = Command.make(
  "Tree.resolve",
  { args: { key: Schema.String, folder: Schema.String, machine: Schema.NullOr(Schema.String) } },
  ({ folder, key, machine }) =>
    Effect.gen(function*() {
      const repo = yield* resolve(folder, machine)
      const at = yield* Clock.currentTimeMillis
      if (!repo) return Message.Resolved({ key, place: null, ok: true, at })
      const counts = yield* Herdr.exec("git", COUNTS, { cwd: folder, on: machine })
      const [ahead = 0, behind = 0] = counts.code === 0 ? counts.stdout.trim().split(/\s+/).map(Number) : [0, 0]
      return Message.Resolved({ key, place: { repo, ahead: ahead || 0, behind: behind || 0 }, ok: true, at })
    }).pipe(
      Effect.catch(() => Clock.currentTimeMillis.pipe(Effect.map((at) => Message.Resolved({ key, place: null, ok: false, at }))))
    )
)

const WritePin = Command.make(
  "Tree.writePin",
  { args: { address: Schema.String, pinned: Schema.Boolean, token: Schema.Number } },
  ({ address, pinned, token }) =>
    Herdr.hc(["label", address, `herdr.pinned=${pinned ? "1" : ""}`]).pipe(
      Effect.map((result) => result.code === 0),
      Effect.orElseSucceed(() => false),
      Effect.map((accepted) => Message.PinWritten({ address, token, accepted }))
    )
)

const ReadSidebar = Command.make("Tree.readSidebar", {}, () =>
  Gpui.Host.useSync((host) =>
    Message.Stepped({
      steps: toggleSteps(host.layout(), (key = "") => host.shared(key), host.window()?.platform ?? "linux", host.layoutOptions())
    })
  ))

const addMachine = () => GpuiCommand.openOverlay({ mod: "machine-add", kind: "dialog", width: 560 })

const newSession = (machine = "") =>
  GpuiCommand.openOverlay({ mod: "potb", kind: "popup", width: 250, height: 240, props: { view: "new-menu", machine } })

const resolveStarts = (model = initial, keys = NO_KEYS) => {
  const pumped = pump(model, keys)
  return { model: pumped.model, commands: pumped.starts.map((start) => Resolve.make(start)) }
}

const track = (m = initial) => {
  const unchanged = { changed: m.changed, helpers: m.helpers, saveHelpers: false, commands: [SaveChanged.make({ value: m.changed })].slice(0, 0) }
  if (!m.loaded || m.now === 0) return unchanged
  const fresh = m.agents.filter((a) => {
    const previous = m.changed[a.address]
    return !previous || changedStatus(previous) !== settled(a.status)
  })
  if (fresh.length === 0) return unchanged
  const changed = { ...m.changed }
  for (const a of fresh) changed[a.address] = { s: settled(a.status) ?? "", at: m.now }
  const live = m.agents.map((a) => a.address)
  const pruned = pruneChanged(changed, live, m.now)
  const helpers = m.live ? pruneHelpers(m.helpers, live, pruned) : m.helpers
  return {
    changed: pruned,
    helpers,
    saveHelpers: Object.keys(helpers).length !== Object.keys(m.helpers).length,
    commands: m.live ? [SaveChanged.make({ value: pruned })] : unchanged.commands
  }
}

const restorePins = (m = initial) => {
  const unchanged = { storedPins: m.storedPins, restoringPins: m.restoringPins, commands: [SavePins.make({ value: [] })].slice(0, 0) }
  if (!m.live || !m.loaded || m.storedPins.length === 0) return { ...unchanged, runs: [GpuiCommand.run("")].slice(0, 0) }
  const live = new Map(m.terminals.filter((k) => k.live).map((k) => [k.address, k]))
  const settledPins = new Set(m.storedPins.filter((address) => address && (!live.has(address) || live.get(address)?.pinned)))
  const toPin = m.storedPins.filter((address) => address && !settledPins.has(address) && !m.restoringPins.includes(address))
  const pending = m.storedPins.filter((address) => address && (!live.has(address) || !live.get(address)?.pinned))
  return {
    storedPins: pending.length === m.storedPins.length ? m.storedPins : pending,
    restoringPins: [...m.restoringPins.filter((address) => !settledPins.has(address)), ...toPin],
    runs: toPin.map((address) => GpuiCommand.run("terminal.pin", { terminal: address, pinned: true })),
    commands: pending.length === m.storedPins.length ? unchanged.commands : [SavePins.make({ value: pending })]
  }
}

const settlePins = (m = initial) => {
  const live = new Map(m.agents.map((a) => [a.address, a]))
  const done = Object.entries(m.pendingPins).filter(([address, request]) =>
    request.visible && request.accepted && live.get(address)?.pinned === request.pinned
  )
  return done.length === 0 ? m.pendingPins : Storage.prune(m.pendingPins, (_request, address) => !done.some(([gone]) => gone === address))
}

const writePin = (m = initial, address = "", pinned = false) => {
  const token = m.token + 1
  const writing = m.writingPins.includes(address)
  return {
    patch: {
      token,
      hovered: null,
      pendingPins: { ...m.pendingPins, [address]: { pinned, accepted: false, visible: true, token } },
      writingPins: writing ? m.writingPins : [...m.writingPins, address]
    },
    commands: [
      GpuiCommand.after("4 seconds", Message.PinExpired({ address, token })),
      ...(writing ? [] : [WritePin.make({ address, pinned, token })])
    ]
  }
}

export const routeStepsOf = (model = initial, key = "") => {
  const group = treeFor(model).sections.flatMap((s) => s.groups).find((g) => g.key === key)
  const owner = group && !group.home ? model.spaces.find((s) => s.id === group.owner) : undefined
  if (!group || !owner) return []
  return [{ name: "tab.new", args: { space: owner.id, folder: headerFolder(group) || owner.folder, focus: true } }]
}

const routeOf = (model = initial, key = "") => toCommands(routeStepsOf(model, key))

const worldOf = (model = initial) => ({
  spaces: model.spaces,
  panes: model.panes,
  agents: model.agents,
  terminals: model.terminals,
  places: model.places,
  failed: model.failed
})

const focusOf = (model = initial) => {
  const tab = model.focus?.tab
  const space = model.spaces.find((s) => s.tabs.some((t) => t.id === tab))
  const pane = model.panes.find((p) => p.pane === model.focus?.pane)
  return space ? { space: space.id, pane: model.focus?.pane ?? null, terminal: pane?.terminal ?? null } : null
}

const quiet = (model = initial) =>
  model.move === null &&
  model.slots.find((m) => m.name === null)?.layout === "ready" &&
  model.running.length === 0 &&
  model.pending.length === 0 &&
  [...placesOf(model)].every(([key, machine]) => machine !== null || key in model.places || model.failed.includes(key))

const NO_OUT = begin()

const applied = (model = initial, out = NO_OUT) => ({
  model: { ...model, move: out.move, moves: out.move ? out.move.token : model.moves, journal: out.journal ?? model.journal },
  commands: [
    ...(out.steps.length ? [GpuiCommand.sequence(...out.steps.map((s) => GpuiCommand.run(s.name, s.args)))] : []),
    ...(out.timer && out.move ? [GpuiCommand.after(MOVE_WAIT, Message.MoveExpired({ token: out.move.token }))] : []),
    ...(out.journal ? [SaveMoves.make({ value: out.journal })] : [])
  ]
})

const moved = (model = initial, out = NO_OUT) => {
  if (!out.journal) return applied(model, out)
  const own = new Set([...(model.move?.items ?? []), ...(out.move?.items ?? [])].map((item) => item.terminal))
  return applied(model, { ...out, journal: [...model.journal.filter((entry) => !own.has(entry.terminal)), ...out.journal] })
}

export const gatherStep = (model = initial) => {
  const none = applied(model, { move: model.move, steps: [], journal: null, timer: false })
  if (!model.live || !model.loaded || !model.panesLoaded || !model.terminalsLoaded || !model.agentsLoaded) return none
  const world = worldOf(model)
  if (model.move) {
    const out = advance(world, model.move)
    return out ? moved(model, out) : none
  }
  if (model.recover) {
    const out = recover(world, model.journal)
    return applied({ ...model, recover: false }, { move: null, steps: out.steps, journal: model.journal.length ? out.journal : null, timer: false })
  }
  if (!quiet(model)) return none
  const next = nextMove(world, model.snapshot)
  const noted = { ...model, snapshot: next.snapshot }
  return next.move ? moved(noted, begin(world, next.move, focusOf(model), model.moves + 1)) : applied(noted, { move: null, steps: [], journal: null, timer: false })
}

const topCommands = (model = initial) => {
  if (!model.windowSeen || model.top === "absent") return []
  const wanted = topWanted(model.mac, model.fullscreen, model.lights)
  return (model.top === "shown") === wanted ? [] : [GpuiCommand.run(wanted ? "layout.show" : "layout.hide", TOP)]
}

const settle = (model = initial) => {
  if (!model.live) return { model, commands: [] }
  const { due, fields } = dueKeys(model)
  const started = resolveStarts({ ...model, ...fields }, due)
  const colors = paint(started.model)
  const painted = colors ? { ...started.model, colors } : started.model
  const pendingPins = settlePins(painted)
  const restored = restorePins({ ...painted, pendingPins })
  const pinned = { ...painted, pendingPins, storedPins: restored.storedPins, restoringPins: restored.restoringPins }
  const order = linesOf(pinned).lines.flatMap((line) => (line.kind === "row" && !line.item.agent.shell ? [line.item.agent.address] : []))
  const reorder = !sameList(order, model.order)
  const ordered = reorder ? { ...pinned, order } : pinned
  const revealing = revealStep(ordered)
  const revealed = revealing ? { ...ordered, revealed: revealing.revealed, activeAt: revealing.activeAt } : ordered
  const gathered = gatherStep(revealed)
  const settledModel = gathered.model
  return {
    model: Gpui.structural(settledModel, model) ? model : settledModel,
    commands: [
      ...gathered.commands,
      ...started.commands,
      ...restored.runs,
      ...restored.commands,
      ...(colors ? [GpuiCommand.setShared(SpaceColors.key, colors)] : []),
      ...(reorder ? [GpuiCommand.setAgentOrder(order)] : []),
      ...topCommands(model),
      ...(revealing && revealing.scroll >= 0 ? [GpuiCommand.scrollToItem(SCROLL, revealing.scroll)] : [])
    ]
  }
}

const Tree = Gpui.component({ name: "SheetTree", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(Start.make({})),
  update: ($, message) => {
    const m = $.model
    const tracked = (model = m) => {
      const out = track(model)
      return {
        model: { ...model, changed: out.changed, helpers: out.helpers },
        commands: [...out.commands, ...(out.saveHelpers ? [SaveHelpers.make({ value: out.helpers })] : [])]
      }
    }
    const step = Message.match(message, {
      Pressed: () => $,
      Started: ({ changed, folded, groupsFolded, helpers, home, journal, live, now, pins, reconnecting }) => {
        const out = tracked({ ...m, live, now, homeFolder: home, loaded: true, reconnecting, folded, groupsFolded, changed, helpers, storedPins: pins, journal, recover: true })
        const next = $.set(out.model).run(...out.commands)
        return live ? next.run(LoadMachines.make({})) : next
      },
      SpacesChanged: ({ spaces }) => $.evolve({ spaces }),
      PanesChanged: ({ panes }) => $.evolve({ panes, panesLoaded: true }),
      GotAgents: ({ agents }) => $.evolve({ agents, agentsLoaded: true }).run(Stamp.make({})),
      GotTerminals: ({ terminals }) => $.evolve({ terminals, terminalsLoaded: true }),
      SlotsChanged: ({ slots }) => (m.live ? $.evolve({ slots }).run(LoadMachines.make({})) : $.evolve({ slots })),
      FocusChanged: ({ focus }) => $.evolve({ focus }),
      WindowChanged: ({ active, fullscreen, lights, mac, visible }) => $.evolve({ active, fullscreen, lights, mac, visible, windowSeen: true }),
      OptionsChanged: ({ helpers, letters }) => $.evolve({ letters, helpersOption: helpers }),
      WidthChanged: ({ top, width }) => $.evolve({ top, width }),
      ColorsChanged: ({ colors }) => $.evolve({ colors, colorsLoaded: true }),
      SessionsChanged: ({ sessions }) => $.evolve({ sessions }),
      Polled: () => (m.live ? $.evolve({ recover: true }).run(Stamp.make({}), LoadMachines.make({})) : $.run(Stamp.make({}))),
      Stamped: ({ now }) => {
        const out = tracked({ ...m, now })
        return $.set(out.model).run(...out.commands)
      },
      Tick: ({ now }) => $.set(stampSeen({ ...m, now }, now)),
      KeepHome: ({ now }) =>
        homeDue(m, now) ? $.evolve({ homeAt: now }).run(GpuiCommand.run("space.new", { name: HOME, folder: m.homeFolder, focus: false })) : $,
      MachinesLoaded: ({ machines }) => {
        if (machines === null) return $
        const reconnecting = pruneReconnecting(m.reconnecting, machines)
        const next = $.evolve({ machines, machinesLoaded: true, reconnecting })
        return Gpui.structural(reconnecting, m.reconnecting) ? next : next.run(SaveReconnecting.make({ value: reconnecting }))
      },
      Resolved: ({ at, key, ok, place }) => {
        const running = without(m.running, key)
        const next = ok
          ? { ...m, running, now: Math.max(m.now, at), places: { ...m.places, [key]: place }, failed: without(m.failed, key) }
          : { ...m, running, now: Math.max(m.now, at), failed: withItem(m.failed, key), seen: { ...m.seen, [key]: at - SHOW_AFTER } }
        const out = resolveStarts(next, NO_KEYS)
        return $.set(out.model).run(...out.commands)
      },
      FolderChanged: ({ repo }) => {
        const keys = Object.keys(m.places).filter((k) => m.places[k]?.repo.key === repo)
        const out = resolveStarts(m, keys)
        return $.set(out.model).run(...out.commands)
      },
      Reconnect: ({ name }) => {
        const out = startReconnect(m, name)
        if (!out) return $
        const next = out.next === "rm" ? RemoveMachine.make({ name, add: out.add }) : AddMachine.make({ name, add: out.add })
        return $.set(out.model).run(SaveReconnecting.make({ value: out.model.reconnecting }), next)
      },
      MachineRemoved: ({ add, name }) => {
        const next = markRemoved(m, name)
        return $.set(next).run(SaveReconnecting.make({ value: next.reconnecting }), AddMachine.make({ name, add }))
      },
      MachineAdded: ({ name }) => {
        const next = finishReconnect(m, name)
        return $.set(next).run(
          SaveFolded.make({ value: next.folded }),
          SaveReconnecting.make({ value: next.reconnecting }),
          LoadMachines.make({})
        )
      },
      ReconnectFailed: ({ error, name }) => {
        const next = failReconnect(m, name, error)
        return $.set(next).run(SaveReconnecting.make({ value: next.reconnecting }), LoadMachines.make({}))
      },
      FoldMachine: ({ machine }) => {
        const folded = m.folded.includes(machine) ? m.folded.filter((k) => k !== machine) : [...m.folded, machine]
        return $.evolve({ folded }).run(SaveFolded.make({ value: folded }))
      },
      FoldGroup: ({ key }) => {
        const groupsFolded = toggled(m.groupsFolded, key)
        return $.evolve({ groupsFolded }).run(SaveGroupsFolded.make({ value: groupsFolded }))
      },
      Run: ({ args, name }) => $.run(GpuiCommand.run(name, args)),
      Route: ({ key }) => $.run(...routeOf(m, key)),
      NewSession: ({ machine }) => $.run(newSession(machine)),
      LogoutFix: () => $.run(addMachine()),
      AddMachine: () => $.run(addMachine()),
      SpaceMenu: ({ id }) => $.run(openSpaceMenu(id)),
      DragStart: ({ id }) => $.evolve({ pressed: id, over: id }),
      DragOver: ({ over }) => (m.pressed === null || m.over === over ? $ : $.evolve({ over })),
      DragEnd: ({ fold, id }) => {
        const from = m.pressed
        const next = $.evolve({ pressed: null, over: null })
        if (from !== null && m.over === id && from !== id) {
          const index = m.spaces.findIndex((s) => s.id === id)
          return index === -1 ? next : next.run(GpuiCommand.run("space.move", { id: from, index: index + 1 }))
        }
        if (from !== id) return next
        if (!fold) return next.run(GpuiCommand.run("space.select", { id }))
        const groupsFolded = toggled(m.groupsFolded, fold)
        return $.evolve({ pressed: null, over: null, groupsFolded }).run(SaveGroupsFolded.make({ value: groupsFolded }))
      },
      DragCancel: () => (m.pressed === null ? $ : $.evolve({ pressed: null, over: null })),
      CopyLogin: ({ login }) => $.evolve({ copiedLogin: login }).run(GpuiCommand.copy(login)),
      ListSized: () => (m.live && m.activeAt >= 0 ? $.run(GpuiCommand.scrollToItem(SCROLL, m.activeAt)) : $),
      Hovered: ({ address, over }) => (over ? $.evolve({ hovered: address }) : m.hovered === address ? $.evolve({ hovered: null }) : $),
      FocusRow: ({ pane, space }) => $.run(GpuiCommand.run("space.select", { id: space }), GpuiCommand.run("pane.focus", { pane })),
      HelperClicked: ({ listed, terminal }) => $.run(GpuiCommand.run(listed ? "pane.focus" : "terminal.peek", { terminal })),
      ToggledHelpers: ({ address }) => {
        const helpers = { ...m.helpers, [address]: !(m.helpers[address] ?? m.helpersOption) }
        return $.evolve({ helpers }).run(SaveHelpers.make({ value: helpers }))
      },
      TogglePin: ({ address }) => {
        const agent = m.agents.find((a) => a.address === address)
        if (!agent) return $
        const request = m.pendingPins[address]
        const written = writePin(m, address, !(request?.visible ? request.pinned : agent.pinned))
        return $.evolve(written.patch).run(...written.commands)
      },
      PinWritten: ({ accepted, address, token }) => {
        const current = m.pendingPins[address]
        if (current && current.token !== token) return $.run(WritePin.make({ address, pinned: current.pinned, token: current.token }))
        const writingPins = without(m.writingPins, address)
        if (!current) return $.evolve({ writingPins })
        const pendingPins = accepted && current.visible
          ? { ...m.pendingPins, [address]: { ...current, accepted: true } }
          : Storage.prune(m.pendingPins, (_request, key) => key !== address)
        return $.evolve({ writingPins, pendingPins })
      },
      PinExpired: ({ address, token }) => {
        const current = m.pendingPins[address]
        if (!current || current.token !== token) return $
        const pendingPins = current.accepted
          ? Storage.prune(m.pendingPins, (_request, key) => key !== address)
          : { ...m.pendingPins, [address]: { ...current, visible: false } }
        return $.evolve({ pendingPins })
      },
      Expand: () => $.run(ReadSidebar.make({})),
      Stepped: ({ steps }) => $.run(...stepCommands(steps)),
      MoveExpired: ({ token }) => {
        if (!m.move || m.move.token !== token) return $
        const expired = expire(worldOf(m), m.move)
        const out = moved(expired.move ? m : { ...m, recover: false }, expired)
        return $.set(out.model).run(...out.commands)
      }
    })
    const settled = settle(step.model)
    const out = settled.model === step.model ? step : step.set(settled.model)
    return settled.commands.length ? out.run(...settled.commands) : out
  },
  subscriptions: ($) => {
    const model = $.model
    const locals = [
      ...new Set(
        Object.values(model.places).flatMap((place) =>
          Option.match(place ? decodeLocation(place.repo.key) : Option.none(), {
            onNone: () => [],
            onSome: ([on, common]) => (on === null && common ? [common] : [])
          })
        )
      )
    ]
    return [
      HerdrState.spaces((spaces) =>
        Message.SpacesChanged({
          spaces: spaces.map((s) => ({
            id: s.id,
            name: s.name,
            named: s.named === true,
            machine: s.machine ?? null,
            folder: s.folder,
            active: s.active,
            status: s.status ?? null,
            tabs: (s.tabs ?? []).map((t) => ({ id: t.id, name: t.name, named: t.named === true }))
          }))
        })
      ),
      HerdrState.watch(
        "tree.panes",
        (host) =>
          host.panes().map((p) => ({
            pane: p.pane,
            terminal: p.terminal ?? null,
            tab: p.tab,
            title: p.title ?? "",
            cwd: p.cwd ?? null,
            status: p.status ?? null,
            program: programOf(p.program),
            focused: p.focused === true
          })),
        (panes) => Message.PanesChanged({ panes })
      ),
      HerdrState.watch(
        "tree.agents",
        (host) =>
          host.agents().map((a) => ({
            address: a.address,
            pane: a.pane,
            space: a.space,
            space_name: a.space_name,
            tab: a.tab,
            tab_name: a.tab_name,
            status: a.status,
            program: programOf(a.program),
            title: a.title ?? "",
            pinned: a.pinned === true,
            focused: a.focused === true
          })),
        (agents) => Message.GotAgents({ agents })
      ),
      HerdrState.watch("tree.terminals", (host) => host.terminals().map(terminalOf), (terminals) => Message.GotTerminals({ terminals })),
      HerdrState.watch(
        "tree.focused",
        (host) => {
          const focused = host.focused()
          return focused ? { tab: focused.tab, pane: focused.pane, agent: focused.agent } : null
        },
        (focus) => Message.FocusChanged({ focus })
      ),
      HerdrState.machines((slots) => Message.SlotsChanged({ slots: slots.map((s) => ({ name: s.name ?? null, layout: s.layout })) })),
      HerdrState.window((w) =>
        Message.WindowChanged({
          visible: !(w && "visible" in w && w.visible === false),
          active: Boolean(w?.active),
          mac: w?.platform === "macos",
          fullscreen: Boolean(w?.fullscreen),
          lights: w?.titlebar === "none"
        })
      ),
      HerdrState.layoutOptions((options) =>
        Message.OptionsChanged({ letters: options["space_marks"] === "letter", helpers: options["helpers"] === "folded" })
      ),
      HerdrState.layout((root) => Message.WidthChanged({ width: sidebarOf(root).width, top: topOf(root) })),
      HerdrState.shared(TAB_TITLES_KEY, (value) =>
        Message.SessionsChanged({
          sessions: Option.getOrElse(Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.String))(value), () => initial.sessions)
        })
      ),
      HerdrState.shared(SpaceColors.key, (value) =>
        Message.ColorsChanged({
          colors: Option.getOrElse(Schema.decodeUnknownOption(SpaceColors.schema)(value), () => initial.colors)
        })
      ),
      HerdrState.every("tree.poll", "15 seconds", Message.Polled(), { whenVisible: true }),
      model.live && model.visible && unshown(model) &&
      Subscription.make(
        "tree.reveal",
        Stream.tick("250 millis").pipe(
          Stream.mapEffect(() => Clock.currentTimeMillis),
          Stream.map((now) => Message.Tick({ now }))
        )
      ),
      model.live &&
      Subscription.make(
        "tree.keepHome",
        Stream.tick("1 second").pipe(
          Stream.mapEffect(() => Clock.currentTimeMillis),
          Stream.map((now) => Message.KeepHome({ now }))
        )
      ),
      ...(model.live
        ? locals.map((common) => HerdrState.folder(`tree.folder:${common}`, common, () => Message.FolderChanged({ repo: placeKey(null, common) })))
        : [])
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
  blockedWash: Gpui.themed((t) => Option.getOrElse(decodeHex(`${t.blocked}26`), () => t.blocked)),
  working: Gpui.themed((t) => t.working),
  done: Gpui.themed((t) => t.done),
  idle: Gpui.themed((t) => t.idle ?? t.dim),
  input: Gpui.themed((t) => t.input),
  accent: Gpui.themed((t) => t.accent),
  selected: Gpui.themed((t) => t.selected),
  raised: Gpui.themed((t) => t.raised),
  chrome: Gpui.themed((t) => t.chrome),
  live: Gpui.themed((t) => t.ansi2)
}

const statusTone = (status = NO_TEXT) =>
  Gpui.themed((t) =>
    status === "blocked" ? t.blocked : status === "done" ? t.done : status === "working" ? t.working : status === "idle" ? t.idle : t.dim
  )

const appIcon = Gpui.helper(Message, (h) => (program = NO_PROGRAM, size = 15) => {
  if (!program?.icon) return null
  return program.tint
    ? h.svg.src(program.icon).size(size).flex_none().text_color(tone.foreground)
    : h.image.src(program.icon).size(size).flex_none()
})

const mark = Gpui.helper(Message, (h) => (status = NO_TEXT, compact = false) => {
  if (status === "blocked") {
    return h.row.h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
      .bg(tone.blockedWash).text_color(tone.blocked).text_size(10.5).font_semibold().children(compact ? "!" : "Needs you")
  }
  const slot = h.row.w(14).flex_none().items_center().justify_center()
  if (status === "working") return slot.children(h.svg.src(iconPath("spinner")).size(12).text_color(tone.working).spin(900))
  if (status === "idle") return slot.children(h.div.size(7).rounded_full().border(1.5).border_color(tone.idle))
  return status === "done" ? slot.children(h.div.size(7).rounded_full().bg(tone.done)) : slot
})

const counts = Gpui.helper(Message, (h) => (ahead = 0, behind = 0) =>
  ahead > 0 || behind > 0
    ? h.row.flex_none().gap(5).text_size(11.5).text_color(tone.dim).children(
      ahead > 0 ? h.div.children(`↑${ahead}`) : null,
      behind > 0 ? h.div.children(`↓${behind}`) : null
    )
    : null)

const spaceMark = Gpui.helper(Message, (h) => (model = initial, owner = NO_TEXT, name = "", size = 9) => {
  const color = owner === null ? "" : model.colors[owner] ?? ""
  if (owner !== null && model.letters) return letterMark(name, color, size + 9, 10.5)
  const box = h.div.size(size).rounded(3)
  return h.row.w(15).flex_none().items_center().justify_center().children(
    owner === null ? box.border(1.5).border_color(tone.dim) : box.bg(markFill(color, false))
  )
})

const ROW_HEIGHT = 30

const lineBox = Gpui.helper(Message, (h) => (depth = 0, selected = false) =>
  (selected ? h.row.bg(tone.selected) : h.row).relative().h(ROW_HEIGHT).pl(indentOf(depth)).pr(8).gap(7).flex_none().items_center().rounded(7))

const lead = Gpui.helper(Message, (h) => () => h.row.w(15).flex_none().items_center().justify_center())

const action = Gpui.helper(Message, (h) => (id = "", glyph = "", tip = "") =>
  h.row.id(id).size(20).flex_none().items_center().justify_center().rounded(4).text_color(tone.dim).cursor_pointer()
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).tooltip(tip)
    .on("mouse_down_left", () => undefined, { preventDefault: "always" })
    .on("mouse_up_left", () => undefined, { preventDefault: "always" })
    .children(icon(glyph, 13)))

const GUIDE_X = 7
const GUIDE_TOP = -10
const GUIDE_MID = ROW_HEIGHT / 2

const guideMarks = Gpui.helper(Message, (h) => (guides = NO_KEYS) =>
  h.div.absolute().top(0).left(0).bottom(0).w(0).children(
    ...guides.flatMap((part, level) => {
      const x = indentOf(level) + GUIDE_X
      const reach = indentOf(level + 1) - x - 2
      const line = h.div.absolute().left(x).border_color(tone.input)
      if (part === "│") return [line.top(GUIDE_TOP).bottom(0).border_l(1.5)]
      if (part === "└") return [line.top(GUIDE_TOP).h(GUIDE_MID - GUIDE_TOP).w(reach).border_l(1.5).border_b(1.5).rounded_bl(5)]
      if (part === "├") {
        return [
          line.top(GUIDE_TOP).bottom(0).border_l(1.5),
          h.div.absolute().left(x).top(GUIDE_MID).w(reach).border_t(1.5).border_color(tone.input)
        ]
      }
      return []
    })
  ))

const chevron = (open = true) => (open ? "chevron-down" : "chevron-right")

const groupRow = Gpui.helper(Message, (h) => (model = initial, line = NO_LINE, fromIndex = -1) => {
  const { focus, group, members, open } = line
  const owner = group.owner
  const pressed = model.pressed
  const source = pressed === null ? undefined : model.spaces.find((s) => s.id === pressed)
  const index = owner === null ? -1 : model.spaces.findIndex((s) => s.id === owner)
  const base = lineBox(line.depth).key(`group-${group.key}`).relative().id(`tree-group-${group.key}`).mt(4)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
  const faded = owner !== null && pressed === owner && model.over !== owner ? base.opacity(0.5) : base
  const dragged = owner === null
    ? faded.on("click", Message.FoldGroup({ key: group.key }))
    : faded.on("mouse_down_left", Message.DragStart({ id: owner })).on("mouse_up_left", Message.DragEnd({ id: owner, fold: group.key }))
  const menu = owner === null ? dragged : dragged.on("mouse_down_right", Message.SpaceMenu({ id: owner }))
  const tracked = source && owner !== null
    ? menu.on("mouse_move", Message.DragOver({ over: source.machine === group.machine ? owner : null }))
    : menu
  const bar = h.div.absolute().left(0).right(0).h(2).bg(tone.accent)
  const drop = owner !== null && pressed !== null && model.over === owner && pressed !== owner
    ? fromIndex < index ? bar.bottom(0) : fromIndex > index ? bar.top(0) : bar
    : null
  const top = topStatus([...group.rows, ...group.worktrees.flatMap((wt) => wt.rows)].map((item) => item.agent.shell ? null : item.state))
  return tracked.children(
    guideMarks(line.guides),
    drop,
    lead().children(spaceMark(model, owner, group.name)),
    h.div.flex_initial().min_w(0).truncate().font_medium().text_color(focus ? tone.foreground : tone.muted).children(group.name),
    open ? null : h.div.flex_none().text_size(11.5).text_color(tone.dim).children(String(members)),
    h.div.flex_1(),
    counts(group.ahead, group.behind),
    !open && top && top !== "idle" ? mark(top, true) : null,
    action(`tree-add-${group.key}`, "plus", group.owner === null ? `New tab in ${group.name}` : "New tab in this space").on("click", Message.Route({ key: group.key }), { preventDefault: "always" }),
    action(`tree-fold-${group.key}`, chevron(open), open ? "Fold" : "Unfold").on("click", Message.FoldGroup({ key: group.key }), { preventDefault: "always" })
  )
})

const spaceRow = Gpui.helper(Message, (h) => (model = initial, line = NO_LINE, narrow = false) => {
  const { id, machine, name } = line.space
  const source = model.pressed === null ? undefined : model.spaces.find((s) => s.id === model.pressed)
  const box = narrow
    ? (line.focus ? h.row.bg(tone.selected) : h.row).h(22).flex_none().items_center().rounded(6)
    : lineBox(line.depth, line.focus).mt(4).text_size(12)
  const base = box.id(`tree-space-${id}`).hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer().tooltip(name)
    .on("mouse_down_left", Message.DragStart({ id }))
    .on("mouse_up_left", Message.DragEnd({ id, fold: "" }))
    .on("mouse_down_right", Message.SpaceMenu({ id }))
  const tracked = source ? base.on("mouse_move", Message.DragOver({ over: source.machine === machine ? id : null })) : base
  const faded = model.pressed === id && model.over !== id ? tracked.opacity(0.5) : tracked
  return narrow
    ? h.row.key(line.key).flex_none().justify_center().mt(4).children(faded.w(RAIL_CELL).justify_center().children(spaceMark(model, id, name, 10)))
    : faded.key(line.key).children(
      guideMarks(line.guides),
      lead().children(spaceMark(model, id, name)),
      h.div.flex_1().min_w(0).truncate().text_color(line.focus ? tone.foreground : tone.dim).children(name)
    )
})

const worktreeRow = Gpui.helper(Message, (h) => (line = NO_LINE) =>
  lineBox(line.depth).key(`worktree-${line.group.key}-${line.wt.key}`).id(`tree-worktree-${line.wt.key}`)
    .text_size(11.5).text_color(line.focus ? tone.foreground : tone.dim).tooltip(line.wt.top)
    .children(
      guideMarks(line.guides),
      lead().children(icon("branch", 13).text_color(tone.dim)),
      h.div.flex_1().min_w(0).truncate().children(line.wt.branch),
      counts(line.wt.ahead, line.wt.behind)
    ))

const agentRow = Gpui.helper(Message, (h) =>
(
  model = initial,
  a = NO_ENTRY,
  title = { label: "", detail: NO_TEXT },
  members = 0,
  helperStatus = NO_TEXT,
  duration = NO_TEXT,
  folded = false,
  forced = false,
  depth = 0,
  guides = NO_KEYS
) => {
  const { label, detail } = title
  const pic = appIcon(a.program, 15) ?? (a.shell ? icon("terminal", 13).text_color(tone.dim) : null)
  const full = a.pinned
  const hovered = model.hovered === a.address
  const shown = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label)
  const toggle = Message.ToggledHelpers({ address: a.address })
  const base = lineBox(depth, a.focused).key(`row-${a.address}`).id(`tree-row-${a.address}`)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
    .tooltip([a.space_name, detail].filter(Boolean).join(" · "))
    .on("click", Message.FocusRow({ space: a.space, pane: a.pane }))
  const row = a.shell ? base : base.on("hover", (over) => Message.Hovered({ address: a.address, over }))
  const iconBox = lead().children(pic).id(`tree-icon-${a.address}`)
  const fold = h.row.id(`tree-helpers-${a.address}`).h(20).px(3).gap(2).rounded(4).flex_none().items_center().text_size(11.5)
    .text_color(folded ? statusTone(helperStatus) : tone.dim)
  return row.children(
    guideMarks(guides),
    members > 0 && !forced ? iconBox.on("click", toggle, { preventDefault: "always" }) : iconBox,
    h.row.flex_1().min_w(0).items_center().gap(5).children(
      h.div.min_w(0).max_w(full && detail ? 112 : 200).truncate()
        .text_color(a.status === "idle" && !a.focused ? tone.muted : tone.foreground).children(shown),
      full && detail ? h.div.flex_1().min_w(0).truncate().text_color(tone.dim).children(`· ${detail}`) : null
    ),
    members > 0
      ? (forced
        ? fold
        : fold.cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
          .on("click", toggle, { preventDefault: "always" }).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .children(icon(chevron(!folded), 13), folded ? String(members) : null)
      : null,
    !a.shell && hovered
      ? action(`tree-pin-${a.address}`, a.pinned ? "pin-off" : "pin", a.pinned ? "Unpin" : "Pin to the top").on("click", Message.TogglePin({ address: a.address }), { preventDefault: "always" })
      : null,
    duration && !hovered ? h.div.flex_none().text_size(11.5).text_color(tone.dim).children(duration) : null,
    a.shell ? null : mark(a.status)
  )
})

const helperRow = Gpui.helper(Message, (h) => (line = NO_LINE, shown = false, listed = false) => {
  const k = line.helper.terminal
  return lineBox(line.depth, shown).key(line.key).id(`tree-helper-${line.parent}-${k.address}`)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
    .on("click", Message.HelperClicked({ terminal: k.address, listed }))
    .children(
      guideMarks(line.guides),
      lead().children(appIcon(k.program, 15)),
      h.div.flex_1().min_w(0).truncate().text_color(shown ? tone.foreground : tone.muted).children(k.name || k.program?.name || k.address),
      mark(line.helper.status)
    )
})

const pinnedRow = Gpui.helper(Message, (h) => (line = NO_LINE) =>
  lineBox(0).key(PINNED).id("tree-pinned").mt(4).text_size(11.5).text_color(tone.dim)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer().on("click", Message.FoldGroup({ key: PINNED }))
    .children(
      lead().children(icon("pin", 13).text_color(tone.dim)),
      h.div.font_medium().children("Pinned"),
      line.open ? null : h.div.text_size(11.5).text_color(tone.dim).children(String(line.members)),
      h.div.flex_1(),
      action("tree-pinned-fold", chevron(line.open), line.open ? "Fold" : "Unfold").on("click", Message.FoldGroup({ key: PINNED }), { preventDefault: "always" })
    ))

const railRow = Gpui.helper(Message, (h) => (a = NO_ENTRY, number = 0) =>
  h.row.key(`row-${a.address}`).flex_none().justify_center().children(
    (a.focused ? h.row.bg(tone.selected) : h.row).id(`tree-row-${a.address}`).w(36).h(26).px(1).gap(3).rounded(6).flex_none()
      .items_center().hover(Gpui.themed((t) => (s) => s.bg(t.hover))).tooltip(`${a.space_name} · ${a.tab_name}`)
      .on("click", Message.FocusRow({ space: a.space, pane: a.pane }))
      .children(
        h.row.flex_1().min_w(0).justify_end().children(
          appIcon(a.program, 15) ??
            (a.shell
              ? icon("terminal", 13).text_color(tone.dim)
              : h.div.text_color(a.focused ? tone.foreground : tone.muted).children(String(number)))
        ),
        mark(a.status, true)
      )
  ))

const railGroup = Gpui.helper(Message, (h) => (model = initial, line = NO_LINE) => {
  const owner = line.group.owner
  const cell = (line.focus ? h.row.bg(tone.selected) : h.row).id(`tree-group-${line.group.key}`).w(RAIL_CELL).h(22).rounded(6)
    .items_center().justify_center().hover(Gpui.themed((t) => (s) => s.bg(t.hover))).tooltip(line.group.name)
    .on("click", Message.Run({ name: "space.select", args: { id: line.group.space } }))
  return h.row.key(line.key).flex_none().justify_center().mt(4).children(
    (owner === null ? cell : cell.on("mouse_down_right", Message.SpaceMenu({ id: owner })))
      .children(spaceMark(model, owner, line.group.name, 10))
  )
})

const machineHead = Gpui.helper(Message, (h) => (section = NO_SECTION, collapsed = false) => {
  const { broken, connected, folded, login, m, machine, repair } = section
  const id = m ?? "local"
  const state = machineState(machine?.state ?? "asleep")
  const machineIcon = icon(m ? "server" : "monitor", 14)
  const railed = collapsed
    ? h.row.id(`tree-machine-${id}`).mt(4).h(26).flex_none().gap(7).items_center().text_color(tone.dim).w(RAIL_CELL).justify_center()
      .rounded(6).tooltip(login ? `${m} needs a login: run ${login}. Click for Copy.` : m ? `${m} · ${connected ? "connected" : state}` : "This computer")
    : lineBox(0).id(`tree-machine-${id}`).mt(4).text_size(11).text_color(tone.dim)
  const clickable = railed.cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
    .on("mouse_down_right", Message.Run({ name: "app.settings", args: { section: "machines" } }))
    .on("click", collapsed && login ? Message.Run({ name: "app.settings", args: { section: "machines" } }) : Message.FoldMachine({ machine: m }))
  const logout = machine?.keeps_running_after_logout === false
    ? h.div.id(`tree-machine-logout-${m}`).flex_none().text_color(tone.blocked)
      .tooltip("Agents stop when you disconnect. Click for the fix.")
      .on("click", Message.LogoutFix(), { preventDefault: "always" }).children("⚠")
    : null
  if (collapsed) {
    const badge = m
      ? h.div.absolute().right(-3).bottom(-2).size(6).rounded(3).border_1().border_color(tone.chrome).bg(connected ? tone.live : tone.dim)
      : null
    return clickable.children(logout, h.div.relative().flex_none().children(machineIcon, badge))
  }
  const repairing = broken
    ? h.row.flex_none().gap(3).items_center().children(
      h.div.max_w(140).truncate().children(repair?.error || "rebuilt ·"),
      h.div.id(`tree-machine-connect-${m}`).text_color(repair?.error ? tone.blocked : tone.muted)
        .hover(Gpui.themed((t) => (s) => s.text_color(t.foreground)))
        .tooltip(repair?.error || "This machine was rebuilt or replaced. Click to connect to the new one.")
        .on("click", Message.Reconnect({ name: m ?? "" }), { preventDefault: "always" })
        .children(repair?.busy ? "Connecting…" : "Connect")
    )
    : null
  const add = connected ? action(`tree-machine-add-${id}`, "plus", `New session on ${m ?? "this computer"}`).on("click", Message.NewSession({ machine: m ?? "" }), { preventDefault: "always" }) : null
  return clickable.children(
    logout,
    lead().children(machineIcon),
    h.div.flex_1().truncate().children(m ?? "This computer"),
    !connected && !broken && !login ? h.div.flex_none().text_size(11.5).text_color(tone.dim).children(state) : null,
    repairing,
    add,
    h.div.size(6).rounded(3).flex_none().bg(connected ? tone.live : tone.dim),
    action(`tree-machine-fold-${id}`, chevron(!folded), folded ? "Unfold" : "Fold").on("click", Message.FoldMachine({ machine: m }), { preventDefault: "always" })
  )
})

const addMachineRow = Gpui.helper(Message, (h) => (line = NO_LINE) =>
  lineBox(0).key(line.key).id("tree-add-machine").mt(4).text_size(11.5).text_color(tone.dim)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).cursor_pointer()
    .on("click", Message.AddMachine())
    .children(lead().children(icon("plus", 13)), h.div.children("Add machine")))

const loadingRow = Gpui.helper(Message, (h) => (line = NO_LINE, collapsed = false) => {
  return collapsed
    ? h.row.key(line.key).id(`tree-${line.key}`).h(ROW_HEIGHT).flex_none().items_center().justify_center().text_color(tone.dim).children("…")
    : lineBox(line.depth).key(line.key).id(`tree-${line.key}`).text_size(12).text_color(tone.dim).children(guideMarks(line.guides), lead(), h.div.children("Loading…"))
})

const emptyRow = Gpui.helper(Message, (h) => (line = NO_LINE, collapsed = false) => {
  const m = line.section.m
  const open = Message.NewSession({ machine: m ?? "" })
  return collapsed
    ? h.row.key(line.key).flex_none().justify_center().children(
      h.row.id(`tree-${line.key}`).h(28).w(RAIL_CELL).flex_none().items_center().justify_center().rounded(6).text_color(tone.dim).hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
        .cursor_pointer().on("click", open).tooltip(`New session on ${m ?? "this computer"}`).children(
          h.row.size(18).rounded(5).border_1().border_color(tone.dim).items_center().justify_center().children(icon("plus", 10))
        )
    )
    : lineBox(line.depth).key(line.key).id(`tree-${line.key}`).text_size(12).text_color(tone.dim).hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).cursor_pointer().on("click", open)
      .children(guideMarks(line.guides), lead().children(icon("plus", 13)), h.div.children("New session"))
})

const guidanceRow = Gpui.helper(Message, (h) => (model = initial, line = NO_LINE) => {
  const m = line.section.m ?? ""
  const login = line.section.login ?? ""
  return h.col.key(line.key).pl(indentOf(line.depth)).pr(8).pb(6).gap(3).flex_none().children(
    h.div.text_size(11).text_color(tone.blocked).children("needs a login: run"),
    h.row.gap(5).items_center().children(
      h.div.flex_1().min_w(0).truncate().tooltip(login).text_size(11).text_color(tone.muted).children(login),
      h.div.id(`tree-machine-login-copy-${m}`).flex_none().px(5).py(2).rounded(4).text_size(11).text_color(tone.foreground)
        .bg(tone.raised).cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
        .on("click", Message.CopyLogin({ login }), { preventDefault: "always" })
        .children(model.copiedLogin === login ? "Copied" : "Copy")
    )
  )
})

const items = Gpui.helper(Message, (h) => (model = initial) => {
  const narrow = narrowOf(model)
  const { lines, tree } = linesOf(model)
  const titles = labelsFor(tree.entries, tree.leads, model.spaces, model.sessions)
  const shown = model.focus?.agent ?? null
  const fromIndex = model.pressed === null ? -1 : model.spaces.findIndex((s) => s.id === model.pressed)
  let number = 0
  return lines.map((line) => {
    switch (line.kind) {
      case "pinned":
        return pinnedRow(line)
      case "add-machine":
        return addMachineRow(line)
      case "machine": {
        const head = machineHead(line.section, narrow).key(line.key)
        return narrow ? h.row.key(line.key).flex_none().justify_center().children(head) : head
      }
      case "guidance":
        return guidanceRow(model, line)
      case "loading":
        return loadingRow(line, narrow)
      case "empty":
        return emptyRow(line, narrow)
      case "group":
        return narrow ? railGroup(model, line) : groupRow(model, line, fromIndex)
      case "worktree":
        return worktreeRow(line)
      case "space":
        return spaceRow(model, line, narrow)
      case "helper":
        return helperRow(line, line.helper.terminal.address === shown, tree.listed.has(line.helper.terminal.address))
      default: {
        const a = line.item.agent
        if (narrow) return railRow(a, a.shell ? 0 : ++number)
        const kids = tree.helpers.get(a.address) ?? []
        const forced = kids.some((k) => k.status === "blocked")
        const folded = (model.helpers[a.address] ?? model.helpersOption) && !forced
        const since = model.changed[a.address]
        const duration = a.shell || !since ? null : age(model.now - since.at)
        return agentRow(model, a, titles.get(a.address), kids.length, topStatus(kids.map((k) => k.status)), duration, folded, forced, line.depth, line.guides)
      }
    }
  })
})

const list = Gpui.helper(Message, (h) => (model = initial) => {
  const narrow = narrowOf(model)
  const root = h.col.size_full().min_h(0).text_size(13)
  const watched = model.pressed === null
    ? root
    : root.on("window_mouse_move", (e) => (e.pressed_button !== "left" ? Message.DragCancel() : undefined))
  const rows = items(model)
  const empty = !narrow && model.loaded && rows.length === 0
  return watched.children(
    empty
      ? h.div.px(16).text_size(12).line_height("18px").text_color(tone.dim).children("Agents and shells show up here once a tab is open.")
      : null,
    h.col
      .id("sheet-tree")
      .flex_1()
      .min_h(0)
      .px(narrow ? 0 : 8)
      .overflow_y_scrollbar()
      .mode("hover")
      .track_scroll(scroll)
      .on("size_change", Message.ListSized())
      .on("mouse_up_left", Message.DragCancel())
      .children(...rows),
    narrow
      ? h.row.h(28).flex_none().items_center().justify_center().children(
        h.div.id("sheet-tree-expand").text_color(tone.dim).hover(Gpui.themed((t) => (s) => s.text_color(t.foreground)))
          .tooltip("Expand sidebar").on("click", Message.Expand()).children("»")
      )
      : null
  )
})

export { Tree }
