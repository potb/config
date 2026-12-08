import { Gpui, GpuiCommand, Option, Schema, UiSchema } from "../lib/effect-gpui.js"

const unset = Schema.decodeUnknownSync(Schema.Unknown)(undefined)

const Hex = Schema.TemplateLiteral(["#", Schema.String]).check(Schema.isPattern(/^#[0-9a-f]{6}$/i))
const hexOf = (color = "") => Option.getOrUndefined(Schema.decodeUnknownOption(Hex)(color))
const hex = (color = "") => Schema.decodeUnknownSync(Hex)(color)

export const PaletteToken = Schema.Literals(["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"])
const PALETTE_NAMES = { ansi6: "Cyan", ansi3: "Yellow", ansi4: "Blue", ansi5: "Magenta", ansi2: "Green", ansi1: "Red" }
export const PALETTE = PaletteToken.literals.map((token) => ({ token, name: PALETTE_NAMES[token] }))
export const DEFAULT_COLOR = PaletteToken.literals[0]
const STRONG = new Map([
  ["ansi6", hex("#1b8a7e")],
  ["ansi3", hex("#c8653a")],
  ["ansi4", hex("#3f74d9")],
  ["ansi5", hex("#7461e0")],
  ["ansi2", hex("#2f8f55")],
  ["ansi1", hex("#c24f84")]
])
const STRONG_FILLS = new Set(STRONG.values())
const INK_DARK = hex("#1b1b1b")
const INK_LIGHT = hex("#ffffff")

const themeKeyOf = (color = "") => Gpui.themeKeys.find((key) => key === color)

export const colorFill = (color = "") =>
  Gpui.themed((t) => hexOf(color) ?? t[themeKeyOf(color || DEFAULT_COLOR) ?? DEFAULT_COLOR])

export const markFill = (color = "", letters = false) =>
  Gpui.themed((t) => (letters ? STRONG.get(color || DEFAULT_COLOR) : undefined) ?? colorFill(color).resolve(t))

export const luminance = (color = INK_LIGHT) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export const inkOn = (fill = INK_LIGHT) =>
  hexOf(fill) !== undefined && !STRONG_FILLS.has(fill) && luminance(fill) > 0.18 ? INK_DARK : INK_LIGHT

export const markInk = (color = "", letters = false) => Gpui.themed((t) => inkOn(markFill(color, letters).resolve(t)))

export const EMOJI =
  /^(?:[#*0-9]️?⃣|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=️)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))️?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:‍\p{Extended_Pictographic}️?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}‍])/u

const CLEAN =
  /^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u

export const emojiOf = (name = "") => EMOJI.exec(name)?.[0]

export const withoutEmoji = (name = "") => {
  const emoji = emojiOf(name)
  return emoji ? name.slice(emoji.length).trimStart() : name
}

export const markLetter = (name = "") => emojiOf(name) ?? [...name][0]?.toUpperCase() ?? "?"

export const clean = (text = "") => text.replace(CLEAN, "").trim()

export const baseName = (path = "") => path.replace(/\/+$/, "").split("/").pop() ?? ""

export const repoName = (common = "") => {
  const dir = common.replace(/\/+$/, "")
  if (dir.endsWith("/.git")) return baseName(dir.slice(0, -5))
  const own = baseName(dir)
  return own === ".bare" ? baseName(dir.slice(0, -own.length - 1)) : own.replace(/\.git$/, "")
}

export const age = (ms = 0) => {
  const minutes = Math.floor(ms / 60000)
  if (minutes < 1) return "<1m"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`
}

const MODIFIERS = ["control", "alt", "shift", "platform", "function"]
const MAC_LABELS = new Map([["control", "⌃"], ["alt", "⌥"], ["shift", "⇧"], ["platform", "⌘"], ["function", "Fn"]])
const PC_LABELS = new Map([["control", "Ctrl"], ["alt", "Alt"], ["shift", "⇧"], ["platform", "Super"], ["function", "Fn"]])
const KEY_NAMES = new Map([["escape", "Esc"], ["pageup", "Page Up"], ["pagedown", "Page Down"]])

const lowerAscii = (text = "") => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

const modifierOf = (name = "", mac = false) => {
  switch (name) {
    case "ctrl":
      return "control"
    case "alt":
      return "alt"
    case "shift":
      return "shift"
    case "fn":
      return "function"
    case "cmd":
    case "super":
    case "win":
      return "platform"
    case "secondary":
      return mac ? "platform" : "control"
    default:
      return undefined
  }
}

const formatStroke = (stroke = "", mac = false) => {
  const labels = mac ? MAC_LABELS : PC_LABELS
  const parts = stroke.split("-")
  const held = new Set(MODIFIERS.slice(0, 0))
  let key = ""
  let found = false
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? ""
    const next = parts[i + 1] ?? ""
    const lower = lowerAscii(part)
    const modifier = modifierOf(lower, mac)
    if (modifier) {
      held.add(modifier)
    } else if (i === parts.length - 1) {
      if (/^[A-Z]$/.test(part)) held.add("shift")
      key = lower
      found = true
    } else if (next === "" && stroke.endsWith("-")) {
      key = "-"
      found = true
      break
    } else if (next.length > 1 && next.startsWith(">")) {
      key = part
      found = true
      i++
    } else {
      return stroke
    }
  }
  if (!found) {
    const only = MODIFIERS.find((modifier) => held.has(modifier))
    if (only === undefined) return stroke
    held.delete(only)
    key = only
  }
  const first = [...key][0] ?? ""
  const label = labels.get(key) ?? KEY_NAMES.get(key) ?? first.toUpperCase() + key.slice(first.length)
  return [...MODIFIERS.filter((modifier) => held.has(modifier)).map((modifier) => labels.get(modifier) ?? modifier), label]
    .join(mac ? "" : " ")
}

export const formatShortcut = (keys = "", mac = false) =>
  keys.split(/\p{White_Space}+/u).filter(Boolean).map((stroke) => formatStroke(stroke, mac)).join(", ")

export const ICON_DIR = "mods/workspace-chrome"

export const iconPath = (name = "") => `${ICON_DIR}/${name}.svg`

const PlaceSpace = Schema.Struct({ folder: Schema.String, tabs: Schema.Array(Schema.Struct({ id: Schema.String })) })
const PlacePane = Schema.Struct({ tab: Schema.String, cwd: Schema.NullOr(Schema.String) })
const NO_PLACE_SPACE = Schema.decodeUnknownSync(PlaceSpace)({ folder: "", tabs: [] })
const NO_PLACE_PANES = Schema.decodeUnknownSync(Schema.Array(PlacePane))([])

export const place = (space = NO_PLACE_SPACE, panes = NO_PLACE_PANES) => {
  const tabs = new Set(space.tabs.map((tab) => tab.id))
  return panes.find((pane) => tabs.has(pane.tab) && pane.cwd)?.cwd || space.folder
}

const SpaceRef = Schema.Struct({ id: Schema.String, name: Schema.String })
const MachineSlot = Schema.Struct({ name: Schema.NullOr(Schema.String), layout: Schema.String })
const NO_SPACES = Schema.decodeUnknownSync(Schema.Array(SpaceRef))([])
const NO_SLOTS = Schema.decodeUnknownSync(Schema.Array(MachineSlot))([])

export const CoreMachine = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.String,
    state: Schema.optional(Schema.NullOr(Schema.String)),
    why: Schema.optional(Schema.NullOr(Schema.String)),
    target: Schema.optional(Schema.NullOr(Schema.String)),
    via: Schema.optional(Schema.Unknown),
    session: Schema.optional(Schema.NullOr(Schema.String)),
    temporary: Schema.optional(Schema.NullOr(Schema.Boolean)),
    keeps_running_after_logout: Schema.optional(Schema.NullOr(Schema.Boolean))
  }),
  [Schema.Record(Schema.String, Schema.Unknown)]
)
const NO_CORE = Schema.decodeUnknownSync(Schema.Array(CoreMachine))([])
const NO_MACHINE = Schema.decodeUnknownSync(CoreMachine)({ name: "" })
const MachineList = Schema.fromJsonString(Schema.Struct({ machines: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))) }))
const decodeMachine = Schema.decodeUnknownOption(CoreMachine)

export const MACHINES_ARGS = ["machine", "ls", "--json"]

export const parseMachines = (result = { code: 0, stdout: "" }) => {
  if (result.code !== 0) return null
  return Option.match(Schema.decodeUnknownOption(MachineList)(result.stdout), {
    onNone: () => null,
    onSome: ({ machines }) =>
      (machines ?? []).flatMap((raw) => Option.toArray(decodeMachine(raw))).filter((machine) => !machine.temporary)
  })
}

export const rebuilt = (state = "", why = "") =>
  state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(why)

export const machineState = (state = "asleep") => state.replace(/_/g, " ")

export const reconnectArgs = (machine = NO_MACHINE) => [
  "machine",
  "add",
  ...(machine.via ? ["--via", machine.target ?? ""] : [machine.target ?? ""]),
  "--name",
  machine.name,
  ...(machine.session ? ["--session", machine.session] : []),
  ...(machine.temporary ? ["--temp"] : [])
]

const HcFailure = Schema.fromJsonString(
  Schema.Struct({ error: Schema.optional(Schema.NullOr(Schema.Struct({ message: Schema.optional(Schema.NullOr(Schema.String)) }))) })
)

export const hcError = (result = { code: 0, stdout: "", stderr: "" }) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(HcFailure)(result.stdout || result.stderr))?.error?.message ||
  result.stderr ||
  result.stdout ||
  "Couldn't connect."

export const colorsCollectable = (spaces = NO_SPACES, slots = NO_SLOTS, core = NO_CORE, loaded = false) =>
  spaces.length > 0 &&
  loaded &&
  slots.length > 0 &&
  slots.every((slot) => slot.layout === "ready") &&
  core.every((machine) => machine.state === "connected" && slots.some((slot) => slot.name === machine.name))

export const SpaceColors = { key: "space.colors", schema: Schema.Record(Schema.String, Schema.String) }
const NO_COLORS = Schema.decodeUnknownSync(SpaceColors.schema)({})

export const assignColors = (spaces = NO_SPACES, stored = NO_COLORS, collect = false) => {
  const ids = new Set(spaces.map((space) => space.id))
  const colors = { ...stored }
  let changed = false
  if (collect) {
    for (const id of Object.keys(colors)) {
      if (ids.has(id)) continue
      delete colors[id]
      changed = true
    }
  }
  const counts = new Map(PaletteToken.literals.map((token) => [token, 0]))
  for (const color of Object.values(colors)) {
    const token = PaletteToken.literals.find((known) => known === color)
    if (token) counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  for (const space of spaces) {
    if (colors[space.id] || space.name === "~") continue
    const [choice] = [...counts].reduce((best, entry) => (entry[1] < best[1] ? entry : best))
    colors[space.id] = choice
    counts.set(choice, (counts.get(choice) ?? 0) + 1)
    changed = true
  }
  return { colors, changed }
}

const Reconnect = Schema.Struct({
  machine: Schema.Record(Schema.String, Schema.Unknown),
  removed: Schema.Boolean,
  busy: Schema.Boolean,
  error: Schema.optional(Schema.NullOr(Schema.String))
})

export const MachinesReconnecting = { key: "machines.reconnecting", schema: Schema.Record(Schema.String, Reconnect) }
export const MachinesFolded = { key: "machines.folded", schema: Schema.Array(Schema.NullOr(Schema.String)) }
export const AgentsMachinesFolded = { key: "agents.machines.folded", schema: Schema.Array(Schema.String) }
export const AgentsChanged = {
  key: "agents.changed",
  schema: Schema.Record(
    Schema.String,
    Schema.Union([
      Schema.Struct({ s: Schema.String, at: Schema.Number }),
      Schema.Struct({ status: Schema.String, at: Schema.Number })
    ])
  )
}
export const HelpersFolded = { key: "helpers.folded", schema: Schema.Record(Schema.String, Schema.Boolean) }
export const AgentsPendingPins = { key: "agents.pendingPins", schema: Schema.Array(Schema.String) }
export const SidebarWidth = Schema.Number

const NO_RECONNECTING = Schema.decodeUnknownSync(MachinesReconnecting.schema)({})
const NO_CHANGED = Schema.decodeUnknownSync(AgentsChanged.schema)({})
const NO_HELPERS = Schema.decodeUnknownSync(HelpersFolded.schema)({})
const NO_ADDRESSES = Schema.decodeUnknownSync(Schema.Array(Schema.String))([])
const NO_CHANGE = Schema.decodeUnknownSync(AgentsChanged.schema.value)({ s: "", at: 0 })

export const CHANGED_TTL = 30 * 86400000

export const changedStatus = (entry = NO_CHANGE) => ("s" in entry ? entry.s : entry.status)

export const pruneChanged = (changed = NO_CHANGED, live = NO_ADDRESSES, now = 0) => {
  const alive = new Set(live)
  return Object.fromEntries(
    Object.entries(changed).filter(([address, entry]) => alive.has(address) || now - entry.at <= CHANGED_TTL)
  )
}

export const pruneHelpers = (choices = NO_HELPERS, live = NO_ADDRESSES, changed = NO_CHANGED) => {
  const alive = new Set(live)
  return Object.fromEntries(Object.entries(choices).filter(([address]) => alive.has(address) || address in changed))
}

export const settleReconnecting = (entries = NO_RECONNECTING) =>
  Object.fromEntries(Object.entries(entries).map(([name, entry]) => [name, { ...entry, busy: false }]))

export const pruneReconnecting = (entries = NO_RECONNECTING, core = NO_CORE) =>
  Object.fromEntries(
    Object.entries(entries).filter(([name, entry]) =>
      entry.busy || !core.some((machine) => machine.name === name && machine.state === "connected")
    )
  )

export const NARROW_WIDTH = 160
export const DEFAULT_SIDEBAR_WIDTH = 268
export const SIDEBAR = { id: "sidebar" }
export const MARGIN = { id: "sheet-left-margin" }

export const expanded = (width = unset) => typeof width === "number" && width >= NARROW_WIDTH

export const railWidth = (platform = "linux") => (platform === "macos" ? 76 : 44)

const LayoutOptions = Schema.Record(Schema.String, Schema.Union([Schema.Boolean, Schema.String]))
const NO_OPTIONS = Schema.decodeUnknownSync(LayoutOptions)({})

export const sidebarMode = (options = NO_OPTIONS) => (options["sidebar_button"] === "hide" ? "hide" : "rail")

export const sidebarWidthKey = (name = unset) => JSON.stringify(["sidebar.width", name ?? null])

export const LayoutNode = Schema.Struct({
  id: Schema.optional(Schema.NullOr(Schema.String)),
  hidden: Schema.optional(Schema.NullOr(Schema.Boolean)),
  size: Schema.optional(Schema.NullOr(Schema.Struct({ px: Schema.optional(Schema.NullOr(Schema.Number)) }))),
  children: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
  cloned_from: Schema.optional(Schema.NullOr(Schema.Struct({ name: Schema.optional(Schema.NullOr(Schema.String)) })))
})
const decodeNode = Schema.decodeUnknownOption(LayoutNode)

const withoutChildren = (node = Schema.decodeUnknownSync(LayoutNode)({})) => {
  const { children: _children, cloned_from: _cloned, ...rest } = node
  return rest
}

export const findNode = (root = unset, id = "") => {
  const pending = [root]
  while (pending.length) {
    const node = Option.getOrUndefined(decodeNode(pending.pop()))
    if (!node) continue
    if (node.id === id) return withoutChildren(node)
    pending.push(...[...(node.children ?? [])].reverse())
  }
  return null
}

export const sidebarOf = (root = unset) => {
  const node = findNode(root, SIDEBAR.id)
  const width = node?.size?.px ?? DEFAULT_SIDEBAR_WIDTH
  return { node, width, narrow: !expanded(width) }
}

export const Step = UiSchema.TaggedEnum({
  Run: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) },
  Share: { key: Schema.String, value: Schema.Unknown }
})

const runStep = (name = "", args = {}) => Step.Run({ name, args })

export const resizeSteps = (px = DEFAULT_SIDEBAR_WIDTH) => [runStep("layout.resize", { ...SIDEBAR, px })]
export const hideSteps = () => [runStep("layout.hide", SIDEBAR), runStep("layout.show", MARGIN)]
export const showSteps = () => [runStep("layout.show", SIDEBAR), runStep("layout.hide", MARGIN)]

const readNothing = (_key = "") => unset

export const rememberWidth = (root = unset, read = readNothing) => {
  const sidebar = findNode(root, SIDEBAR.id)
  if (!sidebar || (!sidebar.hidden && expanded(sidebar.size?.px))) return []
  const key = sidebarWidthKey(read("layout"))
  if (expanded(read(key))) return []
  const source = Option.getOrUndefined(decodeNode(root))?.cloned_from?.name
  const inherited = [sidebar.size?.px, source ? read(sidebarWidthKey(source)) : null, read("sidebar.width")].find((width) =>
    expanded(width)
  )
  return inherited === undefined ? [] : [Step.Share({ key, value: inherited })]
}

export const toggleSteps = (root = unset, read = readNothing, platform = "linux", options = NO_OPTIONS) => {
  const sidebar = findNode(root, SIDEBAR.id)
  if (!sidebar) return []
  const width = sidebar.size?.px ?? DEFAULT_SIDEBAR_WIDTH
  const key = sidebarWidthKey(read("layout"))
  if (sidebar.hidden || !expanded(width)) {
    const remembered = rememberWidth(root, read)
    const stored = remembered.find((step) => step.key === key)?.value ?? read(key)
    const target = expanded(width) ? width : typeof stored === "number" && expanded(stored) ? stored : DEFAULT_SIDEBAR_WIDTH
    return [...remembered, ...resizeSteps(target), ...(sidebar.hidden ? showSteps() : [])]
  }
  return [
    Step.Share({ key, value: width }),
    ...(sidebarMode(options) === "hide" ? hideSteps() : resizeSteps(railWidth(platform)))
  ]
}

const NO_STEPS = Schema.decodeUnknownSync(Schema.Array(Step))([])

export const stepCommands = (steps = NO_STEPS) =>
  steps.map((step) =>
    Step.match(step, {
      Run: ({ name, args }) => GpuiCommand.run(name, args),
      Share: ({ key, value }) => GpuiCommand.setShared(key, value)
    })
  )

export const PartName = Schema.Literals(["top", "spaces", "agents", "foot"])

export const PartProps = Schema.Union([
  Schema.Struct({ part: PartName }),
  Schema.Struct({ menu: Schema.Literal("space"), space: Schema.String, overlay: Schema.optional(Schema.String) }),
  Schema.Struct({ menu: Schema.Literal("machines"), overlay: Schema.optional(Schema.String) })
])

const DEFAULT_PART = Schema.decodeUnknownSync(PartProps)({ part: "spaces" })

export const partOf = (props = unset) => Option.getOrElse(Schema.decodeUnknownOption(PartProps)(props), () => DEFAULT_PART)

export const MOD_NAME = "potb"

export const openMachinesMenu = () =>
  GpuiCommand.openOverlay({ mod: MOD_NAME, kind: "popup", width: 220, height: 320, props: { view: "sheet-side", menu: "machines" } })

export const openSpaceMenu = (space = "") =>
  GpuiCommand.openOverlay({ mod: MOD_NAME, kind: "popup", width: 216, height: 260, props: { view: "sheet-side", menu: "space", space } })

export const chromeCases = { Pressed: { id: Schema.String } }

export const Chrome = UiSchema.TaggedEnum(chromeCases)

const dim = Gpui.themed((t) => t.dim)

export const icon = Gpui.helper((h) => (name = "", size = 15) => h.svg.src(iconPath(name)).size(size).flex_none())

export const button = Gpui.helper(Chrome, (h) => (id = "", glyph = "", label = "", size = 26) =>
  h.row
    .id(id)
    .size(size)
    .flex_none()
    .items_center()
    .justify_center()
    .rounded(7)
    .text_color(dim)
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
    .cursor_pointer()
    .tooltip(label)
    .on("mouse_down_left", () => undefined, { preventDefault: "always" })
    .on("click", Chrome.Pressed({ id }))
    .children(icon(glyph, 15)))

export const heading = Gpui.helper(Chrome, (h) => (title = "", action = "", glyph = "", label = "") =>
  h.row
    .h(30)
    .flex_none()
    .px(8)
    .items_center()
    .justify_between()
    .text_size(11.5)
    .font_medium()
    .text_color(dim)
    .children(title, action ? button(action, glyph, label) : null))

export const SEARCH_ID = "sheet-search"
export const SEARCH_HINT_WIDTH = 210

export const searchRow = Gpui.helper(Chrome, (h) => (hint = "", width = 0) =>
  h.row
    .id(SEARCH_ID)
    .h(28)
    .flex_1()
    .min_w(0)
    .items_center()
    .px(9)
    .gap(8)
    .rounded(7)
    .bg(Gpui.themed((t) => t.hover))
    .text_color(dim)
    .hover(Gpui.themed((t) => (s) => s.bg(t.selected).text_color(t.foreground)))
    .cursor_pointer()
    .on("mouse_down_left", () => undefined, { preventDefault: "always" })
    .on("click", Chrome.Pressed({ id: SEARCH_ID }))
    .children(
      h.image.src("frame/welcome/herdr.png").size(16).rounded(4).flex_none(),
      h.div.flex_1().min_w(0).truncate().text_size(12.5).children("Search or run"),
      hint && width >= SEARCH_HINT_WIDTH ? h.div.flex_none().text_size(11).children(hint) : null
    ))

export const letterMark = Gpui.helper((h) => (name = "", color = "", size = 18, text = 10.5) =>
  h.row
    .size(size)
    .flex_none()
    .rounded(5)
    .bg(markFill(color, true))
    .items_center()
    .justify_center()
    .text_size(text)
    .font_bold()
    .text_color(markInk(color, true))
    .children(markLetter(name)))
