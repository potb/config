import {
  Clock,
  Command,
  Component,
  Effect,
  Gpui,
  GpuiCommand,
  Herdr,
  HerdrState,
  Option,
  Schema,
  Storage,
  UiSchema
} from "../lib/effect-gpui.js"
import {
  age,
  AgentsChanged,
  AgentsMachinesFolded,
  AgentsPendingPins,
  baseName,
  changedStatus,
  clean,
  CoreMachine,
  HelpersFolded,
  icon,
  iconPath,
  machineState,
  MACHINES_ARGS,
  parseMachines,
  pruneChanged,
  pruneHelpers,
  sidebarOf,
  Step,
  stepCommands,
  toggleSteps
} from "./common.js"

const Program = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  tint: Schema.Boolean,
  agent: Schema.Boolean
})

const Agent = Schema.Struct({
  address: Schema.String,
  pane: Schema.String,
  space: Schema.String,
  space_name: Schema.String,
  tab: Schema.String,
  tab_name: Schema.String,
  status: Schema.String,
  program: Schema.NullOr(Program),
  title: Schema.String,
  pinned: Schema.Boolean,
  focused: Schema.Boolean
})

const Terminal = Schema.Struct({
  address: Schema.String,
  live: Schema.Boolean,
  pinned: Schema.Boolean,
  parent: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  name: Schema.String,
  program: Schema.NullOr(Program)
})

const Pane = Schema.Struct({
  pane: Schema.String,
  terminal: Schema.NullOr(Schema.String),
  tab: Schema.String,
  title: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  program: Schema.NullOr(Program),
  focused: Schema.Boolean
})

const Tab = Schema.Struct({ id: Schema.String, name: Schema.String, named: Schema.Boolean })

const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  machine: Schema.NullOr(Schema.String),
  tabs: Schema.Array(Tab)
})

const Slot = Schema.Struct({ name: Schema.NullOr(Schema.String), layout: Schema.String })

const Focus = Schema.NullOr(Schema.Struct({ pane: Schema.NullOr(Schema.String), agent: Schema.NullOr(Schema.String) }))

const Pin = Schema.Struct({ pinned: Schema.Boolean, accepted: Schema.Boolean, visible: Schema.Boolean, token: Schema.Number })

const Entry = Schema.Struct({
  shell: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  address: Schema.String,
  pane: Schema.String,
  space: Schema.String,
  space_name: Schema.String,
  tab: Schema.String,
  tab_name: Schema.String,
  program: Schema.NullOr(Program),
  title: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
  focused: Schema.Boolean
})

const Message = UiSchema.TaggedEnum({
  GotAgents: { agents: Schema.Array(Agent) },
  GotTerminals: { terminals: Schema.Array(Terminal) },
  GotPanes: { panes: Schema.Array(Pane) },
  GotSpaces: { spaces: Schema.Array(Space) },
  GotSlots: { slots: Schema.Array(Slot) },
  GotFocus: { focus: Focus },
  GotHelpersOption: { folded: Schema.Boolean },
  GotNarrow: { narrow: Schema.Boolean },
  Loaded: {
    persist: Schema.Boolean,
    now: Schema.Number,
    foldedMachines: AgentsMachinesFolded.schema,
    changed: AgentsChanged.schema,
    helpers: HelpersFolded.schema,
    pins: AgentsPendingPins.schema
  },
  Polled: {},
  Stamped: { now: Schema.Number },
  MachinesLoaded: { core: Schema.Array(CoreMachine) },
  RepoResolved: { key: Schema.String, name: Schema.String },
  Hovered: { address: Schema.String, over: Schema.Boolean },
  FocusPane: { pane: Schema.String },
  HelperClicked: { terminal: Schema.String, listed: Schema.Boolean },
  ToggledHelpers: { address: Schema.String },
  FoldedGroup: { id: Schema.String },
  FoldedMachine: { name: Schema.String },
  NewSession: { machine: Schema.String },
  TogglePin: { address: Schema.String },
  PinWritten: { address: Schema.String, token: Schema.Number, accepted: Schema.Boolean },
  PinExpired: { address: Schema.String, token: Schema.Number },
  Expand: {},
  Stepped: { steps: Schema.Array(Step) }
})

const Model = Schema.Struct({
  agents: Schema.Array(Agent),
  terminals: Schema.Array(Terminal),
  panes: Schema.Array(Pane),
  spaces: Schema.Array(Space),
  slots: Schema.Array(Slot),
  focus: Focus,
  helpersOption: Schema.Boolean,
  narrow: Schema.Boolean,
  core: Schema.Array(CoreMachine),
  persist: Schema.Boolean,
  loaded: Schema.Boolean,
  now: Schema.Number,
  folded: Schema.Array(Schema.String),
  foldedMachines: AgentsMachinesFolded.schema,
  helpers: HelpersFolded.schema,
  changed: AgentsChanged.schema,
  storedPins: AgentsPendingPins.schema,
  pendingPins: Schema.Record(Schema.String, Pin),
  writingPins: Schema.Array(Schema.String),
  restoringPins: Schema.Array(Schema.String),
  token: Schema.Number,
  repos: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  hovered: Schema.NullOr(Schema.String),
  empty: Schema.Boolean,
  order: Schema.Array(Schema.String)
})

const initial = Model.make({
  agents: [],
  terminals: [],
  panes: [],
  spaces: [],
  slots: [],
  focus: null,
  helpersOption: false,
  narrow: false,
  core: [],
  persist: false,
  loaded: false,
  now: 0,
  folded: [],
  foldedMachines: [],
  helpers: {},
  changed: {},
  storedPins: [],
  pendingPins: {},
  writingPins: [],
  restoringPins: [],
  token: 0,
  repos: {},
  hovered: null,
  empty: false,
  order: []
})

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
const NO_TERMINAL = Schema.decodeUnknownSync(Terminal)({
  address: "",
  live: false,
  pinned: false,
  parent: null,
  status: null,
  name: "",
  program: null
})
const NO_PROGRAM = Schema.decodeUnknownSync(Schema.NullOr(Program))(null)

const opaque = Schema.decodeUnknownSync(Schema.Unknown)(null)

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

const entry = (fields = NO_ENTRY) => fields

const rank = new Map([["blocked", 4], ["done", 3], ["working", 2], ["idle", 1]])
const urgency = (status = textOrNull(opaque)) => (status === null ? 0 : rank.get(status) ?? 0)
const topStatus = (statuses = [textOrNull(opaque)]) =>
  statuses.reduce((top, next) => (urgency(next) > urgency(top) ? next : top), textOrNull(opaque))
const settled = (status = textOrNull(opaque)) => (status === "done" ? "idle" : status)

const repoKey = (machine = textOrNull(opaque), cwd = "") => JSON.stringify([machine, cwd])

const tailOf = (s = "") =>
  s.trim().replace(/\/+$/, "").replace(/\/\.git$/, "").replace(/\.git$/, "").split(/[/:]/).pop() ?? ""

const repoFromUrl = (url = "") => {
  const bare = url.trim().replace(/\/+$/, "").replace(/\.git$/, "")
  const scheme = bare.indexOf("://")
  const afterHost = scheme >= 0 ? bare.slice(scheme + 3).split("/").slice(1).join("/") : bare.slice(bare.indexOf(":") + 1)
  return (bare.includes(":") ? afterHost : "") || tailOf(url)
}

const leadPanes = (panes = initial.panes) => {
  const leads = new Map(panes.slice(0, 0).map((pane) => [pane.tab, pane]))
  for (const pane of panes) {
    if (!pane.terminal) continue
    const lead = leads.get(pane.tab)
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane)
  }
  return leads
}

const Load = Command.make("AgentList.Load", {}, () =>
  Effect.gen(function*() {
    const checking = yield* Herdr.checking
    const now = yield* Clock.currentTimeMillis
    const foldedMachines = yield* Storage.get(AgentsMachinesFolded.key, AgentsMachinesFolded.schema)
    const changed = yield* Storage.get(AgentsChanged.key, AgentsChanged.schema)
    const helpers = yield* Storage.get(HelpersFolded.key, HelpersFolded.schema)
    const pins = yield* Storage.get(AgentsPendingPins.key, AgentsPendingPins.schema)
    return Message.Loaded({
      persist: !checking,
      now,
      foldedMachines: Option.getOrElse(foldedMachines, () => initial.foldedMachines),
      changed: Option.getOrElse(changed, () => initial.changed),
      helpers: Option.getOrElse(helpers, () => initial.helpers),
      pins: Option.getOrElse(pins, () => initial.storedPins)
    })
  }))

const Stamp = Command.make("AgentList.Stamp", {}, () =>
  Clock.currentTimeMillis.pipe(Effect.map((now) => Message.Stamped({ now }))))

const RefreshMachines = Command.make("AgentList.RefreshMachines", {}, () =>
  Herdr.hc(MACHINES_ARGS).pipe(
    Effect.map((result) => {
      const core = parseMachines(result)
      return core === null ? Component.noop : Message.MachinesLoaded({ core })
    }),
    Effect.orElseSucceed(() => Component.noop)
  ))

const ResolveRepo = Command.make(
  "AgentList.ResolveRepo",
  { args: { key: Schema.String, cwd: Schema.String, on: Schema.NullOr(Schema.String) } },
  ({ cwd, key, on }) =>
    Effect.gen(function*() {
      const options = { cwd, on, timeout: 5000 }
      const remotes = (yield* Herdr.exec("git", ["remote"], options)).stdout.split("\n").map((s) => s.trim()).filter(Boolean)
      const remote = remotes.includes("origin") ? "origin" : remotes[0]
      const url = remote ? (yield* Herdr.exec("git", ["remote", "get-url", remote], options)).stdout : ""
      const name = repoFromUrl(url) ||
        tailOf((yield* Herdr.exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], options)).stdout)
      return name ? Message.RepoResolved({ key, name }) : Component.noop
    }).pipe(Effect.orElseSucceed(() => Component.noop))
)

const WritePin = Command.make(
  "AgentList.WritePin",
  { args: { address: Schema.String, pinned: Schema.Boolean, token: Schema.Number } },
  ({ address, pinned, token }) =>
    Herdr.hc(["label", address, `herdr.pinned=${pinned ? "1" : ""}`]).pipe(
      Effect.map((result) => result.code === 0),
      Effect.orElseSucceed(() => false),
      Effect.map((accepted) => Message.PinWritten({ address, token, accepted }))
    )
)

const ReadSidebar = Command.make("AgentList.ReadSidebar", {}, () =>
  Gpui.Host.useSync((host) =>
    Message.Stepped({
      steps: toggleSteps(host.layout(), (key = "") => host.shared(key), host.window()?.platform ?? "linux", host.layoutOptions())
    })
  ))

const SaveChanged = Command.make("AgentList.SaveChanged", { args: { value: AgentsChanged.schema } }, ({ value }) =>
  Storage.set(AgentsChanged.key, AgentsChanged.schema, value).pipe(Effect.as(Component.noop)))

const SaveHelpers = Command.make("AgentList.SaveHelpers", { args: { value: HelpersFolded.schema } }, ({ value }) =>
  Storage.set(HelpersFolded.key, HelpersFolded.schema, value).pipe(Effect.as(Component.noop)))

const SaveFoldedMachines = Command.make(
  "AgentList.SaveFoldedMachines",
  { args: { value: AgentsMachinesFolded.schema } },
  ({ value }) => Storage.set(AgentsMachinesFolded.key, AgentsMachinesFolded.schema, value).pipe(Effect.as(Component.noop))
)

const SavePins = Command.make("AgentList.SavePins", { args: { value: AgentsPendingPins.schema } }, ({ value }) =>
  Storage.set(AgentsPendingPins.key, AgentsPendingPins.schema, value).pipe(Effect.as(Component.noop)))

const newSession = (machine = "") =>
  GpuiCommand.openOverlay({ mod: "potb", kind: "popup", width: 250, height: 240, props: { view: "new-menu", machine } })

const arrange = (m = initial) => {
  const list = m.agents.map((agent) => {
    const request = m.pendingPins[agent.address]
    return request?.visible && !(request.accepted && agent.pinned === request.pinned)
      ? { ...agent, pinned: request.pinned }
      : agent
  })
  const listed = new Map(list.map((a) => [a.address, a.status]))
  const families = new Map(m.terminals.slice(0, 0).map((k) => [k.address, [k]]))
  for (const k of m.terminals) {
    if (!k.parent || !k.live) continue
    families.set(k.parent, [...(families.get(k.parent) ?? []), k])
  }
  const lines = [""].slice(0, 0)
  const tree = (root = "") => {
    const rows = [{ terminal: NO_TERMINAL, status: textOrNull(opaque), lines }].slice(0, 0)
    const seen = new Set([root])
    const pending = [...(families.get(root) ?? [])].map((k, i, all) => ({ k, lead: lines, last: i === all.length - 1 })).reverse()
    for (let next = pending.pop(); next; next = pending.pop()) {
      const { k, lead, last } = next
      if (seen.has(k.address)) continue
      seen.add(k.address)
      const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : settled(k.status))
      rows.push({ terminal: k, status, lines: [...lead, last ? "└" : "├"] })
      const deeper = [...lead, last ? "" : "│"]
      const kids = families.get(k.address) ?? []
      for (let i = kids.length - 1; i >= 0; i--) {
        const kid = kids[i]
        if (kid) pending.push({ k: kid, lead: deeper, last: i === kids.length - 1 })
      }
    }
    return rows
  }
  const helpers = new Map(list.map((a) => [a.address, tree(a.address)]))
  const nested = new Set([...helpers.values()].flatMap((ks) => ks.map((k) => k.terminal.address)))
  const statusOf = (a = NO_ENTRY) =>
    topStatus([a.status, ...(helpers.get(a.address) ?? []).map((k) => settled(k.status))])

  const leads = leadPanes(m.panes)
  const machineOf = new Map(m.spaces.map((s) => [s.id, s.machine]))
  const at = m.focus?.pane ?? null
  const agentTabs = new Set(list.map((a) => a.tab))
  const agents = list.map((a) =>
    entry({ ...a, shell: false, status: a.status, cwd: null })
  )
  const shells = m.spaces.flatMap((s) =>
    s.tabs.flatMap((tab) => {
      const p = leads.get(tab.id)
      if (agentTabs.has(tab.id) || !p) return []
      return [entry({
        shell: true,
        status: null,
        address: p.terminal ?? "",
        pane: p.pane,
        space: s.id,
        space_name: s.name,
        tab: tab.id,
        tab_name: tab.name,
        program: p.program,
        title: p.title,
        cwd: p.cwd,
        pinned: false,
        focused: p.pane === at
      })]
    })
  )
  const order = new Map(m.spaces.flatMap((s) => s.tabs).map((tab, i) => [tab.id, i]))
  const position = (a = NO_ENTRY) => order.get(a.tab) ?? 1e9
  const top = [
    ...agents.filter((a) => m.narrow || a.pinned || !nested.has(a.address)).map((a) => ({ agent: a, state: statusOf(a) })),
    ...shells.map((a) => ({ agent: a, state: textOrNull(opaque) }))
  ].map((item, i) => ({ item, i }))
    .sort((x, y) => position(x.item.agent) - position(y.item.agent) || x.i - y.i)
    .map(({ item }) => item)

  const cwdOf = new Map(m.panes.map((p) => [p.pane, p.cwd]))
  const wanted = top.flatMap(({ agent: a }) => {
    const cwd = cwdOf.get(a.pane)
    if (!cwd) return []
    const on = machineOf.get(a.space) ?? null
    return [{ address: a.address, key: repoKey(on, cwd), cwd, on }]
  })
  const repoOf = new Map(wanted.map((w) => [w.address, m.repos[w.key] ?? null]))
  const groupOf = (a = NO_ENTRY) => {
    const repo = repoOf.get(a.address)
    return repo ? `space-${a.space}-${repo}` : `space-${a.space}`
  }
  const pinned = top.filter((item) => item.agent.pinned)
  const first = new Map([""].slice(0, 0).map((id) => [id, 0]))
  const rest = top.filter((item) => !item.agent.pinned)
  rest.forEach(({ agent }, i) => {
    if (!first.has(groupOf(agent))) first.set(groupOf(agent), i)
  })
  rest.sort((x, y) => (first.get(groupOf(x.agent)) ?? 0) - (first.get(groupOf(y.agent)) ?? 0))
  const ordered = [...pinned, ...rest]
  const remote = [...new Set([...m.spaces.flatMap((s) => (s.machine ? [s.machine] : [])), ...m.core.map((k) => k.name)])].sort()
  return { list, listed, helpers, leads, machineOf, top, wanted, repoOf, groupOf, pinned, rest, ordered, remote }
}

const labelsFor = (list = [NO_ENTRY], leads = leadPanes(), spaces = initial.spaces) => {
  const tabs = new Map(spaces.flatMap((s) => s.tabs).map((tab) => [tab.id, tab]))
  const counts = new Map([""].slice(0, 0).map((tab) => [tab, 0]))
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1)
  const labels = new Map([""].slice(0, 0).map((address) => [address, { label: "", detail: textOrNull(opaque), key: "" }]))
  const seen = new Map([""].slice(0, 0).map((key) => [key, 0]))
  for (const a of list) {
    const tab = tabs.get(a.tab)
    const many = (counts.get(a.tab) ?? 0) > 1
    const pane = leads.get(a.tab)
    const lead = many
      ? { program: a.program, title: a.title, id: a.address }
      : pane
      ? { program: pane.program, title: pane.title, id: pane.terminal ?? "" }
      : { program: NO_PROGRAM, title: "", id: "" }
    const program = lead.program?.name
    const live = clean(lead.title)
    const path = /^[~/]|^[A-Za-z]:\\/.test(lead.title.replace(/^[^\p{L}\p{N}~/]+/u, ""))
    const telling = live && live !== lead.id && live !== program && !path && !live.includes("@") &&
      live.toLowerCase() !== lead.program?.key
    let label = tab ? ((tab.name === program || !tab.named || many) && telling ? live : tab.name) : a.title || a.program?.name || ""
    if (a.shell && /^\d+$/.test(label)) label = baseName(a.cwd ?? "") || a.program?.name || label
    const detail = /^\d+$/.test(label) ? null : label
    const key = JSON.stringify([a.space_name, detail])
    seen.set(key, (seen.get(key) ?? 0) + 1)
    labels.set(a.address, { label, detail, key })
  }
  for (const [address, value] of labels) {
    if (value.detail === null && (seen.get(value.key) ?? 0) > 1) labels.set(address, { ...value, detail: value.label })
  }
  return labels
}

const track = (m = initial) => {
  const unchanged = { changed: m.changed, helpers: m.helpers, commands: [SaveChanged.make({ value: m.changed })].slice(0, 0) }
  if (!m.loaded || m.now === 0) return { ...unchanged, saveHelpers: false }
  const fresh = m.agents.filter((a) => {
    const previous = m.changed[a.address]
    return !previous || changedStatus(previous) !== settled(a.status)
  })
  if (fresh.length === 0) return { ...unchanged, saveHelpers: false }
  const changed = { ...m.changed }
  for (const a of fresh) changed[a.address] = { s: settled(a.status) ?? "", at: m.now }
  const live = m.agents.map((a) => a.address)
  const pruned = pruneChanged(changed, live, m.now)
  const helpers = m.persist ? pruneHelpers(m.helpers, live, pruned) : m.helpers
  const saveHelpers = Object.keys(helpers).length !== Object.keys(m.helpers).length
  return {
    changed: pruned,
    helpers,
    saveHelpers,
    commands: m.persist ? [SaveChanged.make({ value: pruned })] : unchanged.commands
  }
}

const restorePins = (m = initial) => {
  const unchanged = { storedPins: m.storedPins, restoringPins: m.restoringPins, commands: [SavePins.make({ value: [] })].slice(0, 0) }
  if (!m.persist || !m.loaded || m.storedPins.length === 0) return { ...unchanged, runs: [GpuiCommand.run("")].slice(0, 0) }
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

const sameList = (a = initial.order, b = initial.order) => a.length === b.length && a.every((value, i) => value === b[i])

const reconcile = (m = initial) => {
  const pendingPins = settlePins(m)
  const restored = restorePins(m)
  const arranged = arrange({ ...m, pendingPins })
  const requests = m.persist && m.loaded ? arranged.wanted.filter((w) => !Object.hasOwn(m.repos, w.key)) : []
  const unique = requests.filter((w, i) => requests.findIndex((other) => other.key === w.key) === i)
  const repos = unique.length === 0 ? m.repos : { ...m.repos, ...Object.fromEntries(unique.map((w) => [w.key, null])) }
  const order = arranged.ordered.filter(({ agent }) => !agent.shell).map(({ agent }) => agent.address)
  const reorder = !sameList(order, m.order)
  const empty = arranged.ordered.length === 0 && arranged.remote.length === 0
  return {
    patch: {
      pendingPins,
      storedPins: restored.storedPins,
      restoringPins: restored.restoringPins,
      repos,
      order: reorder ? order : m.order,
      empty
    },
    commands: [
      ...restored.runs,
      ...restored.commands,
      ...unique.map((w) => ResolveRepo.make({ key: w.key, cwd: w.cwd, on: w.on })),
      ...(reorder ? [GpuiCommand.setAgentOrder(order)] : [])
    ]
  }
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

const without = (values = initial.order, value = "") => values.filter((other) => other !== value)

const toggled = (values = initial.order, value = "") => (values.includes(value) ? without(values, value) : [...values, value])

const decodeHex = Schema.decodeUnknownOption(Schema.TemplateLiteral(["#", Schema.String]))

const tone = {
  dim: Gpui.themed((t) => t.dim),
  muted: Gpui.themed((t) => t.muted),
  foreground: Gpui.themed((t) => t.foreground),
  selected: Gpui.themed((t) => t.selected),
  blocked: Gpui.themed((t) => t.blocked),
  blockedWash: Gpui.themed((t) => Option.getOrElse(decodeHex(`${t.blocked}26`), () => t.blocked)),
  working: Gpui.themed((t) => t.working),
  done: Gpui.themed((t) => t.done),
  idle: Gpui.themed((t) => t.idle ?? t.dim),
  input: Gpui.themed((t) => t.input),
  connected: Gpui.themed((t) => t.ansi2)
}

const statusTone = (status = textOrNull(opaque)) =>
  Gpui.themed((t) =>
    status === "blocked" ? t.blocked : status === "done" ? t.done : status === "working" ? t.working : status === "idle" ? t.idle : t.dim
  )

const appIcon = Gpui.helper(Message, (h) => (program = NO_PROGRAM, size = 15) => {
  if (!program?.icon) return null
  return program.tint
    ? h.svg.src(program.icon).size(size).flex_none().text_color(tone.foreground)
    : h.image.src(program.icon).size(size).flex_none()
})

const mark = Gpui.helper(Message, (h) => (status = textOrNull(opaque), compact = false) => {
  if (status === "blocked") {
    return h.row.h(18).px(compact ? 4 : 6).flex_none().items_center().justify_center().rounded(5)
      .bg(tone.blockedWash).text_color(tone.blocked).text_size(10.5).font_semibold().children(compact ? "!" : "Needs you")
  }
  const slot = h.row.w(14).flex_none().items_center().justify_center()
  if (status === "working") return slot.children(h.svg.src(iconPath("spinner")).size(12).text_color(tone.working).spin(900))
  if (status === "idle") return slot.children(h.div.size(7).rounded_full().border(1.5).border_color(tone.idle))
  return status === "done" ? slot.children(h.div.size(7).rounded_full().bg(tone.done)) : slot
})

const railRow = Gpui.helper(Message, (h) => (a = NO_ENTRY, number = 0) =>
  h.row.key(`agent-${a.address}`).flex_none().justify_center().children(
    (a.focused ? h.row.bg(tone.selected) : h.row).id(`agent-${a.address}`).w(36).h(26).px(1).gap(3).rounded(6).flex_none()
      .items_center().hover(Gpui.themed((t) => (s) => s.bg(t.hover))).tooltip(`${a.space_name} · ${a.tab_name}`)
      .on("click", Message.FocusPane({ pane: a.pane }))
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

const agentRow = Gpui.helper(Message, (h) =>
(
  a = NO_ENTRY,
  title = { label: "", detail: textOrNull(opaque) },
  members = 0,
  helperStatus = textOrNull(opaque),
  duration = textOrNull(opaque),
  machine = textOrNull(opaque),
  folded = false,
  forced = false,
  hovered = false
) => {
  const { label, detail } = title
  const pic = appIcon(a.program, 15)
  const full = a.pinned
  const shown = full ? a.space_name || label : detail ?? (/^\d+$/.test(label) ? a.program?.name || label : label)
  const toggle = Message.ToggledHelpers({ address: a.address })
  const base = (a.focused ? h.row.bg(tone.selected) : h.row).key(`agent-${a.address}`).id(`agent-${a.address}`).h(30).px(8)
    .gap(7).rounded(7).flex_none().items_center().hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
    .tooltip([a.space_name, detail, machine].filter(Boolean).join(" · "))
    .on("click", Message.FocusPane({ pane: a.pane }))
  const row = a.shell ? base : base.on("hover", (over) => Message.Hovered({ address: a.address, over }))
  const iconBox = h.div.id(`agent-icon-${a.address}`).flex_none()
  const fold = h.row.id(`helper-fold-${a.address}`).gap(2).flex_none().items_center().text_size(11.5)
    .text_color(folded ? statusTone(helperStatus) : tone.dim)
  return row.children(
    pic ? (members > 0 && !forced ? iconBox.on("click", toggle, { preventDefault: "always" }) : iconBox).children(pic) : null,
    h.row.flex_1().min_w(0).items_center().gap(5).children(
      h.div.min_w(0).max_w(full && detail ? 112 : 200).truncate()
        .text_color(a.status === "idle" && !a.focused ? tone.muted : tone.foreground).children(shown),
      full && detail ? h.div.flex_1().min_w(0).truncate().text_color(tone.dim).children(`· ${detail}`) : null
    ),
    machine ? h.div.text_size(10).text_color(tone.dim).children(machine) : null,
    members > 0
      ? (forced
        ? fold
        : fold.h(18).px(3).rounded(4).cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
          .on("click", toggle, { preventDefault: "always" }).tooltip(folded ? "Show helpers" : "Hide helpers"))
        .children(h.svg.src(iconPath(folded ? "chevron-right" : "chevron-down")).size(11), folded ? String(members) : null)
      : null,
    !a.shell && hovered
      ? h.div.id(`pin-${a.address}`).p(2).rounded(4).flex_none().text_color(tone.dim).cursor_pointer()
        .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).tooltip(a.pinned ? "Unpin" : "Pin to the top")
        .on("click", Message.TogglePin({ address: a.address }), { preventDefault: "always" })
        .children(h.svg.src(iconPath(a.pinned ? "pin-off" : "pin")).size(13))
      : null,
    duration && !hovered ? h.div.flex_none().text_size(11.5).text_color(tone.dim).children(duration) : null,
    a.shell ? null : mark(a.status)
  )
})

const helperRow = Gpui.helper(Message, (h) =>
(
  parent = "",
  k = NO_TERMINAL,
  status = textOrNull(opaque),
  lines = [""],
  shown = false,
  listed = false
) => {
  const pic = appIcon(k.program, 14)
  return (shown ? h.row.bg(tone.selected) : h.row).key(`helper-${parent}-${k.address}`).id(`helper-${parent}-${k.address}`)
    .h(26).pl(28).pr(8).rounded(7).flex_none().items_center().hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
    .on("click", Message.HelperClicked({ terminal: k.address, listed }))
    .children(
      ...lines.map((line) => {
        const stub = h.div.self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        const drawn = line ? stub.border_l(1.5).border_color(tone.input) : stub
        return line === "└" || line === "├" ? drawn.border_b(1.5).rounded_bl(6) : drawn
      }),
      pic ? h.div.mr(8).children(pic) : null,
      h.div.flex_1().min_w(0).truncate().text_color(shown ? tone.foreground : tone.muted)
        .children(k.name || k.program?.name || k.address),
      mark(status)
    )
})

const groupHeader = Gpui.helper(Message, (h) => (id = "", label = "", count = 0, open = true, top = textOrNull(opaque)) =>
  h.row.key(`agent-section-${id}`).id(`agent-section-${id}`).mt(4).h(26).px(8).gap(7).flex_none().items_center()
    .text_size(11.5).text_color(tone.dim).rounded(7).hover(Gpui.themed((t) => (s) => s.bg(t.hover))).cursor_pointer()
    .on("click", Message.FoldedGroup({ id }))
    .children(
      h.div.font_medium().truncate().children(label),
      open ? null : h.div.text_color(tone.dim).children(String(count)),
      h.div.flex_1(),
      !open && top && top !== "idle" ? mark(top, true) : null,
      open ? null : h.svg.src(iconPath("chevron-right")).size(13).text_color(tone.dim)
    ))

const machineHead = Gpui.helper(Message, (h) =>
(
  m = textOrNull(opaque),
  state = textOrNull(opaque),
  connected = false,
  folded = false
) => {
  const id = m ?? "local"
  const login = state === "needs_login" ? `hc machine login ${m}` : null
  return h.row.key(`agents-machine-${id}`).id(`agents-machine-${id}`).mt(4).h(26).flex_none().px(8).gap(7).items_center()
    .rounded(7).text_size(11).text_color(tone.dim).cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
    .on("click", Message.FoldedMachine({ name: m ?? "" }))
    .children(
      icon(m ? "server" : "monitor", 13),
      h.div.flex_1().min_w(0).truncate().children(m ?? "This machine"),
      login
        ? h.div.id(`agents-machine-login-${id}`).flex_none().max_w(150).truncate().text_color(tone.blocked)
          .tooltip(`${m} needs a login: run ${login}`).children(login)
        : null,
      !connected && !login ? h.div.flex_none().children(machineState(state ?? "asleep")) : null,
      connected
        ? h.div.id(`agents-machine-add-${id}`).flex_none().px(4).rounded(4).hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
          .tooltip(`New session on ${m ?? "this machine"}`)
          .on("click", Message.NewSession({ machine: m ?? "" }), { preventDefault: "always" }).children("+")
        : null,
      h.div.size(6).rounded(3).flex_none().bg(connected ? tone.connected : tone.dim),
      icon(folded ? "chevron-right" : "chevron-down", 11)
    )
})

const newRow = Gpui.helper(Message, (h) => (m = textOrNull(opaque)) =>
  h.row.key(`agents-machine-new-${m ?? "local"}`).id(`agents-machine-new-${m ?? "local"}`).h(28).flex_none().px(8).gap(7)
    .items_center().rounded(7).text_size(12).text_color(tone.dim).cursor_pointer().hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
    .on("click", Message.NewSession({ machine: m ?? "" }))
    .children(icon("plus", 12), "New session"))

const railRows = (m = initial) => {
  let n = 0
  return arrange(m).ordered.map(({ agent: a }) => railRow(a, a.shell ? 0 : ++n))
}

const listRows = (m = initial) => {
  const arranged = arrange(m)
  const { helpers, listed, machineOf, pinned, rest, ordered, remote, repoOf, groupOf } = arranged
  const titles = labelsFor(ordered.map(({ agent }) => agent), arranged.leads, m.spaces)
  const shown = m.focus?.agent ?? null
  const sections = remote.length > 0
  const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned, machine: textOrNull(opaque) }] : []
  for (const item of rest) {
    const { agent } = item
    const id = groupOf(agent)
    const last = groups.at(-1)
    if (last?.id === id) last.members = [...last.members, item]
    else groups.push({ id, label: repoOf.get(agent.address) || agent.space_name, members: [item], machine: machineOf.get(agent.space) ?? null })
  }
  const rowsOf = (group = groups[0] ?? { id: "", label: "", members: pinned, machine: textOrNull(opaque) }) => {
    const open = !m.folded.includes(group.id)
    const top = topStatus(group.members.map(({ agent }) => agent.status))
    const header = groupHeader(group.id, group.label, group.members.length, open, top)
    if (!open) return [header]
    return [header, ...group.members.flatMap(({ agent: a }) => {
      const kids = helpers.get(a.address) ?? []
      const forced = kids.some((k) => k.status === "blocked")
      const folded = (m.helpers[a.address] ?? m.helpersOption) && !forced
      const since = m.changed[a.address]
      const duration = a.shell || !since ? null : age(m.now - since.at)
      const machine = !sections && a.address.includes("/") ? a.address.split("/")[0] ?? null : null
      const helperStatus = topStatus(kids.map((k) => k.status))
      return [
        agentRow(a, titles.get(a.address), kids.length, helperStatus, duration, machine, folded, forced, m.hovered === a.address),
        ...(folded ? [] : kids.map((k) => helperRow(a.address, k.terminal, k.status, k.lines, k.terminal.address === shown, listed.has(k.terminal.address))))
      ]
    })]
  }
  const head = groups.filter((g) => g.id === "pinned").flatMap(rowsOf)
  const body = groups.filter((g) => g.id !== "pinned")
  if (!sections) return [...head, ...body.flatMap(rowsOf)]
  return [...head, ...[null, ...remote].flatMap((name) => {
    const machine = m.core.find((k) => k.name === name)
    const connected = !name || machine?.state === "connected"
    const folded = m.foldedMachines.includes(name ?? "")
    const mine = body.filter((g) => g.machine === name)
    return [
      machineHead(name, machine?.state ?? null, connected, folded),
      ...(folded ? [] : mine.length ? mine.flatMap(rowsOf) : connected ? [newRow(name)] : [])
    ]
  })]
}

export const AgentList = Gpui.component({ name: "AgentList", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(Load.make({})),
  update: ($, message) => {
    const m = $.model
    const step = Message.match(message, {
      GotAgents: ({ agents }) => $.evolve({ agents }).run(Stamp.make({})),
      GotTerminals: ({ terminals }) => $.evolve({ terminals }),
      GotPanes: ({ panes }) => $.evolve({ panes }),
      GotSpaces: ({ spaces }) => $.evolve({ spaces }),
      GotSlots: ({ slots }) => {
        const next = $.evolve({ slots })
        return m.persist ? next.run(RefreshMachines.make({})) : next
      },
      GotFocus: ({ focus }) => $.evolve({ focus }),
      GotHelpersOption: ({ folded }) => $.evolve({ helpersOption: folded }),
      GotNarrow: ({ narrow }) => $.evolve({ narrow }),
      Loaded: ({ changed, foldedMachines, helpers, now, persist, pins }) => {
        const loaded = $.evolve({ loaded: true, persist, now, changed, foldedMachines, helpers, storedPins: pins })
        const tracked = track(loaded.model)
        const next = loaded.evolve({ changed: tracked.changed, helpers: tracked.helpers }).run(...tracked.commands)
        const withHelpers = tracked.saveHelpers ? next.run(SaveHelpers.make({ value: tracked.helpers })) : next
        return persist ? withHelpers.run(RefreshMachines.make({})) : withHelpers
      },
      Polled: () => (m.persist ? $.run(Stamp.make({}), RefreshMachines.make({})) : $.run(Stamp.make({}))),
      Stamped: ({ now }) => {
        const stamped = $.evolve({ now })
        const tracked = track(stamped.model)
        const next = stamped.evolve({ changed: tracked.changed, helpers: tracked.helpers }).run(...tracked.commands)
        return tracked.saveHelpers ? next.run(SaveHelpers.make({ value: tracked.helpers })) : next
      },
      MachinesLoaded: ({ core }) => $.evolve({ core }),
      RepoResolved: ({ key, name }) => $.evolve({ repos: { ...m.repos, [key]: name } }),
      Hovered: ({ address, over }) =>
        over ? $.evolve({ hovered: address }) : m.hovered === address ? $.evolve({ hovered: null }) : $,
      FocusPane: ({ pane }) => $.run(GpuiCommand.run("pane.focus", { pane })),
      HelperClicked: ({ listed, terminal }) => $.run(GpuiCommand.run(listed ? "pane.focus" : "terminal.peek", { terminal })),
      ToggledHelpers: ({ address }) => {
        const helpers = { ...m.helpers, [address]: !(m.helpers[address] ?? m.helpersOption) }
        return $.evolve({ helpers }).run(SaveHelpers.make({ value: helpers }))
      },
      FoldedGroup: ({ id }) => $.evolve({ folded: toggled(m.folded, id) }),
      FoldedMachine: ({ name }) => {
        const foldedMachines = toggled(m.foldedMachines, name)
        return $.evolve({ foldedMachines }).run(SaveFoldedMachines.make({ value: foldedMachines }))
      },
      NewSession: ({ machine }) => $.run(newSession(machine)),
      TogglePin: ({ address }) => {
        const agent = m.agents.find((a) => a.address === address)
        if (!agent) return $
        const request = m.pendingPins[address]
        const written = writePin(m, address, !(request?.visible ? request.pinned : agent.pinned))
        return $.evolve(written.patch).run(...written.commands)
      },
      PinWritten: ({ accepted, address, token }) => {
        const current = m.pendingPins[address]
        if (current && current.token !== token) {
          return $.run(WritePin.make({ address, pinned: current.pinned, token: current.token }))
        }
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
      Stepped: ({ steps }) => $.run(...stepCommands(steps))
    })
    const plan = reconcile(step.model)
    return step.evolve(plan.patch).run(...plan.commands)
  },
  subscriptions: () => [
    HerdrState.watch(
      "agents",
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
    HerdrState.watch("terminals", (host) => host.terminals().map(terminalOf), (terminals) => Message.GotTerminals({ terminals })),
    HerdrState.watch(
      "panes",
      (host) =>
        host.panes().map((p) => ({
          pane: p.pane,
          terminal: p.terminal,
          tab: p.tab,
          title: p.title ?? "",
          cwd: p.cwd,
          program: programOf(p.program),
          focused: p.focused === true
        })),
      (panes) => Message.GotPanes({ panes })
    ),
    HerdrState.watch(
      "spaces",
      (host) =>
        host.spaces().map((s) => ({
          id: s.id,
          name: s.name,
          machine: s.machine,
          tabs: (s.tabs ?? []).map((tab) => ({ id: tab.id, name: tab.name, named: tab.named }))
        })),
      (spaces) => Message.GotSpaces({ spaces })
    ),
    HerdrState.watch(
      "slots",
      (host) => host.machines().map((slot) => ({ name: slot.name, layout: slot.layout })),
      (slots) => Message.GotSlots({ slots })
    ),
    HerdrState.watch(
      "focused",
      (host) => {
        const focused = host.focused()
        return focused ? { pane: focused.pane, agent: focused.agent } : null
      },
      (focus) => Message.GotFocus({ focus })
    ),
    HerdrState.watch(
      "helpers",
      (host) => host.layoutOptions()["helpers"] === "folded",
      (folded) => Message.GotHelpersOption({ folded })
    ),
    HerdrState.watch("narrow", (host) => sidebarOf(host.layout()).narrow, (narrow) => Message.GotNarrow({ narrow })),
    HerdrState.every("machines", "30 seconds", Message.Polled())
  ],
  view: (h, m) => {
    const narrow = m.narrow
    const frame = h.col.size_full().min_h(0).text_size(13)
    return (narrow ? frame : frame.pt(10)).children(
      !narrow && m.empty
        ? h.div.px(16).text_size(12).line_height("18px").text_color(tone.dim)
          .children("Agents and shells show up here once a tab is open.")
        : null,
      h.col.id("sheet-agents").flex_1().min_h(0).px(narrow ? 0 : 8).overflow_y_scrollbar().mode("hover")
        .children(...(narrow ? railRows(m) : listRows(m))),
      narrow
        ? h.row.h(28).flex_none().items_center().justify_center().children(
          h.div.id("sheet-agents-expand").text_color(tone.dim).hover(Gpui.themed((t) => (s) => s.text_color(t.foreground))).tooltip("Expand sidebar")
            .on("click", Message.Expand()).children("»")
        )
        : null
    )
  }
})
