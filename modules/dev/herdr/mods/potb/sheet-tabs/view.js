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
  Stream,
  Subscription,
  UiSchema
} from "../lib/effect-gpui.js"
import { fallbackSteps, plan, Step, Wish } from "../new-menu/entry.js"
import { TAB_TITLES_KEY, tabLabel } from "../sheet-side/common.js"
import { toCommands } from "../repo/repo.js"
import { hostCommands, newTabStream } from "./commands.js"
import { breakpoints, inkOn, lightsPadding, mix, TAB_HEIGHT } from "./layout.js"
import {
  findNode,
  inheritedWidth,
  MARGIN,
  nodeHidden,
  nodePx,
  remember,
  sidebarMode,
  sidebarWidthKey,
  syncSidebar,
  toggleSidebar
} from "./sidebar.js"

const Hex = Schema.TemplateLiteral(["#", Schema.String])

const Tab = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  named: Schema.Boolean,
  active: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  zoomed: Schema.Boolean
})

const Space = Schema.Struct({ id: Schema.String, active: Schema.Boolean, tabs: Schema.Array(Tab) })

const Program = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  tint: Schema.Boolean,
  agent: Schema.Boolean
})

const Pane = Schema.Struct({
  tab: Schema.String,
  terminal: Schema.NullOr(Schema.String),
  title: Schema.String,
  focused: Schema.Boolean,
  zoomed: Schema.Boolean,
  program: Schema.NullOr(Program),
  background: Schema.NullOr(Hex)
})

const Win = Schema.Struct({
  platform: Schema.String,
  titlebar: Schema.String,
  buttons: Schema.Boolean,
  maximized: Schema.Boolean,
  fullscreen: Schema.Boolean
})

const Block = Schema.NullOr(Schema.Struct({ hidden: Schema.Boolean, px: Schema.NullOr(Schema.Number) }))

const Layout = Schema.Struct({
  sidebar: Block,
  margin: Block,
  panel: Block,
  body: Schema.NullOr(Schema.String),
  trafficLight: Schema.NullOr(Schema.Number)
})

const Widths = Schema.Struct({ key: Schema.String, own: Schema.Unknown, source: Schema.Unknown, global: Schema.Unknown })

const Panels = Schema.Record(Schema.String, Schema.NullOr(Schema.String))

const Titles = Schema.Record(Schema.String, Schema.String)

const Mode = Schema.Literals(["hide", "rail"])

const Swipe = Schema.Struct({ acc: Schema.Number, steps: Schema.Number, at: Schema.Number, last: Schema.Number })

const Pending = Schema.Struct({ want: Schema.NullOr(Schema.String), token: Schema.Number })

const Message = UiSchema.TaggedEnum({
  GotSpaces: { spaces: Schema.Array(Space) },
  GotPanes: { panes: Schema.Array(Pane) },
  GotLayout: { layout: Layout },
  GotMode: { mode: Mode },
  GotWindow: { win: Schema.NullOr(Win) },
  GotZoom: { zoom: Schema.Number },
  GotEnabled: { enabled: Schema.Array(Schema.String) },
  GotWidths: { widths: Widths },
  LoadedPanels: { panels: Panels },
  PolledTitles: {},
  GotTitles: { titles: Titles },
  TitlesFailed: {},
  Pressed: { id: Schema.String, clicks: Schema.Number },
  Released: { id: Schema.String, index: Schema.Number },
  ClearedPress: {},
  OpenedMenu: { id: Schema.String },
  ClosedTab: { id: Schema.String },
  Clicked: { action: Schema.String },
  ClickedRestore: {},
  ChosePanel: { value: Schema.NullOr(Schema.String) },
  Expired: { token: Schema.Number },
  Wheeled: { dy: Schema.Number, started: Schema.Boolean },
  Swiped: { dy: Schema.Number, started: Schema.Boolean, now: Schema.Number },
  Lined: { prev: Schema.Boolean },
  RowResized: { width: Schema.Number },
  ScrollResized: {},
  NewTab: {},
  Routed: { steps: Schema.Array(Step) }
})

const Model = Schema.Struct({
  spaces: Schema.Array(Space),
  panes: Schema.Array(Pane),
  layout: Schema.NullOr(Layout),
  mode: Schema.NullOr(Mode),
  win: Schema.NullOr(Win),
  zoom: Schema.Number,
  enabled: Schema.NullOr(Schema.Array(Schema.String)),
  widths: Schema.NullOr(Widths),
  panels: Schema.NullOr(Panels),
  titles: Titles,
  rowWidth: Schema.NullOr(Schema.Number),
  pressed: Schema.NullOr(Schema.String),
  swipe: Swipe,
  pending: Schema.NullOr(Pending),
  token: Schema.Number,
  syncedMode: Schema.NullOr(Mode),
  marginSent: Schema.NullOr(Schema.Boolean),
  space: Schema.NullOr(Schema.String),
  selected: Schema.NullOr(Schema.String),
  selectedIndex: Schema.Number,
  entering: Schema.Boolean
})

const initial = Model.make({
  spaces: [],
  panes: [],
  layout: null,
  mode: null,
  win: null,
  zoom: 1,
  enabled: null,
  widths: null,
  panels: null,
  titles: {},
  rowWidth: null,
  pressed: null,
  swipe: { acc: 0, steps: 0, at: 0, last: 0 },
  pending: null,
  token: 0,
  syncedMode: null,
  marginSent: null,
  space: null,
  selected: null,
  selectedIndex: -2,
  entering: false
})

const DEFAULT_PANELS = ["files"]

const opaque = Schema.decodeUnknownSync(Schema.Unknown)(null)

const toColor = (value = opaque) => Option.getOrNull(Schema.decodeUnknownOption(Hex)(value))


const block = (node = opaque) => node === null ? null : { hidden: nodeHidden(node), px: nodePx(node) }

const activeOf = (node = opaque) =>
  typeof node === "object" && node !== null && "active" in node && typeof node.active === "string" ? node.active : null

const trafficLightOf = (root = opaque) => {
  if (typeof root !== "object" || root === null || !("traffic_lights" in root) || !Array.isArray(root.traffic_lights)) return null
  const first = root.traffic_lights[0]
  return typeof first === "number" ? first : null
}

const clonedFrom = (root = opaque) => {
  if (typeof root !== "object" || root === null || !("cloned_from" in root)) return null
  const source = root.cloned_from
  return typeof source === "object" && source !== null && "name" in source && typeof source.name === "string" && source.name !== ""
    ? source.name
    : null
}

const summarize = (root = opaque) => ({
  sidebar: block(findNode(root, "sidebar")),
  margin: block(findNode(root, MARGIN.id)),
  panel: block(findNode(root, "panel")),
  body: activeOf(findNode(root, "panel-body")),
  trafficLight: trafficLightOf(root)
})

const TitlesFrom = Schema.fromJsonString(Titles)

const FetchTitles = Command.make("FetchTitles", {}, () =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    const result = yield* Herdr.exec("python3", ["-I", `${home}/.config/herdr-app/tools/tab-titles.py`], { timeout: 10000 })
    return yield* Schema.decodeUnknownEffect(TitlesFrom)(result.stdout)
  }).pipe(
    Effect.match({
      onSuccess: (titles) => Message.GotTitles({ titles }),
      onFailure: () => Message.TitlesFailed()
    })
  ))

const LoadPanels = Command.make("LoadPanels", {}, () =>
  Storage.get("panels", Panels).pipe(Effect.map((found) => Message.LoadedPanels({ panels: Option.getOrElse(found, () => ({})) }))))

const SavePanels = Command.make(
  "SavePanels",
  { args: { panels: Panels } },
  ({ panels }) => Storage.set("panels", Panels, panels).pipe(Effect.as(Component.noop))
)

const StampWheel = Command.make(
  "StampWheel",
  { args: { dy: Schema.Number, started: Schema.Boolean } },
  ({ dy, started }) => Clock.currentTimeMillis.pipe(Effect.map((now) => Message.Swiped({ dy, started, now })))
)

const shownTabs = (m = initial) => {
  const space = m.spaces.find((s) => s.active) ?? null
  const tabs = space?.tabs ?? []
  const active = tabs.findIndex((t) => t.active)
  return { space, tabs, active, selected: tabs[active]?.id ?? null }
}

const showPanel = (m = initial, want = opaque) => {
  const value = typeof want === "string" ? want : null
  const token = m.token + 1
  return {
    pending: { want: value, token },
    token,
    commands: [
      ...(value === null
        ? [GpuiCommand.run("layout.hide", { id: "panel" })]
        : [
          GpuiCommand.run("layout.select", { stack: "panel-body", child: value }),
          GpuiCommand.run("layout.show", { id: "panel" })
        ]),
      GpuiCommand.after("1 second", Message.Expired({ token }))
    ]
  }
}

const savePanel = (m = initial, space = "", value = opaque) => {
  const panels = m.panels ?? {}
  const next = typeof value === "string" ? value : null
  if (Object.hasOwn(panels, space) && panels[space] === next) return { panels: m.panels, commands: [] }
  const saved = { ...panels, [space]: next }
  return { panels: saved, commands: [SavePanels.make({ panels: saved })] }
}

const syncPanel = (m = initial) => {
  const { space } = shownTabs(m)
  const panel = m.layout?.panel ?? null
  const unchanged = { pending: m.pending, token: m.token, space: m.space, panels: m.panels, commands: [] }
  if (space === null || panel === null || m.panels === null || m.enabled === null) return unchanged
  const enabled = m.enabled
  const now = panel.hidden ? null : m.layout?.body ?? null
  const stored = m.panels[space.id]
  let pending = m.pending
  if (space.id !== m.space) {
    const switching = m.space !== null
    pending = null
    const want = typeof stored === "string" && enabled.includes(stored) ? stored : null
    if (switching && want !== now) {
      const shown = showPanel(m, want)
      return { ...shown, space: space.id, panels: m.panels }
    }
  }
  if (pending !== null && pending.want !== now) return { ...unchanged, pending, space: space.id }
  const keep = now !== null || typeof stored !== "string" || enabled.includes(stored)
  const saved = keep ? savePanel(m, space.id, now) : { panels: m.panels, commands: [] }
  return { pending: null, token: m.token, space: space.id, panels: saved.panels, commands: saved.commands }
}

const syncLayout = (m = initial) => {
  const layout = m.layout
  const widths = m.widths
  const unchanged = { widths, syncedMode: m.syncedMode, marginSent: m.marginSent, commands: [] }
  if (layout === null || widths === null || m.mode === null) return unchanged
  const sidebar = layout.sidebar
  const inherited = sidebar === null
    ? null
    : inheritedWidth({ hidden: sidebar.hidden, px: sidebar.px, own: widths.own, source: widths.source, global: widths.global })
  const own = inherited ?? widths.own
  const synced = syncSidebar({
    present: sidebar !== null,
    previous: m.syncedMode ?? "",
    mode: m.mode,
    hidden: sidebar?.hidden ?? false,
    px: sidebar?.px ?? null,
    own,
    key: widths.key,
    platform: m.win?.platform ?? ""
  })
  const margin = layout.margin
  const sidebarHidden = sidebar?.hidden ?? false
  const marginWrong = margin !== null && margin.hidden === sidebarHidden
  const marginWant = !sidebarHidden
  const marginCommands = marginWrong && m.marginSent !== marginWant
    ? [GpuiCommand.run(sidebarHidden ? "layout.show" : "layout.hide", MARGIN)]
    : []
  return {
    widths: synced.own === widths.own ? widths : { ...widths, own: synced.own },
    syncedMode: m.mode,
    marginSent: marginWrong ? marginWant : null,
    commands: [...(inherited === null ? [] : remember(widths.key, inherited)), ...synced.commands, ...marginCommands]
  }
}

const syncScroll = (m = initial) => {
  const { active, selected } = shownTabs(m)
  if (selected === m.selected && active === m.selectedIndex) return { selected, selectedIndex: active, commands: [] }
  return {
    selected,
    selectedIndex: active,
    commands: active >= 0 ? [GpuiCommand.scrollToItem("tabs", active)] : []
  }
}

const reconcile = (m = initial) => {
  const layout = syncLayout(m)
  const panel = syncPanel(m)
  const scroll = syncScroll(m)
  return {
    patch: {
      widths: layout.widths,
      syncedMode: layout.syncedMode,
      marginSent: layout.marginSent,
      pending: panel.pending,
      token: panel.token,
      space: panel.space,
      panels: panel.panels,
      selected: scroll.selected,
      selectedIndex: scroll.selectedIndex
    },
    commands: [...layout.commands, ...panel.commands, ...scroll.commands]
  }
}

const swiped = (m = initial, dy = 0, started = false, now = 0) => {
  const s = m.swipe
  const reset = started || now - s.at > 250 || dy * s.acc < 0
  const acc = (reset ? 0 : s.acc) + dy
  const steps = reset ? 0 : s.steps
  const need = steps ? 60 : 20
  if (Math.abs(acc) < need || now - s.last < 100) return { swipe: { acc, steps, at: now, last: s.last }, step: false }
  return { swipe: { acc: acc - Math.sign(acc) * need, steps: steps + 1, at: now, last: now }, step: true }
}

const choosePanel = (m = initial, value = opaque) => {
  const { space } = shownTabs(m)
  const saved = space === null ? { panels: m.panels, commands: [] } : savePanel(m, space.id, value)
  const shown = showPanel(m, value)
  return { panels: saved.panels, pending: shown.pending, token: shown.token, commands: [...saved.commands, ...shown.commands] }
}

const restore = (m = initial) => {
  const sidebar = m.layout?.sidebar ?? null
  const widths = m.widths
  if (widths === null) return { widths, commands: [] }
  const toggled = toggleSidebar({
    present: sidebar !== null,
    hidden: sidebar?.hidden ?? false,
    px: sidebar?.px ?? null,
    own: widths.own,
    source: widths.source,
    global: widths.global,
    key: widths.key,
    mode: m.mode ?? "rail",
    platform: m.win?.platform ?? ""
  })
  return { widths: { ...widths, own: toggled.own }, commands: toggled.commands }
}

const enabledOf = (value = opaque) =>
  Array.isArray(value) ? value.filter((v) => typeof v === "string" && v !== "changes") : DEFAULT_PANELS

const Enter = Command.make("Enter", { args: { wish: Wish } }, ({ wish }) =>
  plan(wish).pipe(
    Effect.match({
      onSuccess: (steps) => Message.Routed({ steps }),
      onFailure: () => Message.Routed({ steps: fallbackSteps(wish) })
    })
  ))

const SheetTabs = Gpui.component({ name: "SheetTabs", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(FetchTitles.make({}), LoadPanels.make({})),
  update: ($, message) => {
    const m = $.model
    const step = Message.match(message, {
      GotSpaces: ({ spaces }) => $.evolve({ spaces }),
      GotPanes: ({ panes }) => $.evolve({ panes }),
      GotLayout: ({ layout }) => $.evolve({ layout, marginSent: null }),
      GotMode: ({ mode }) => $.evolve({ mode }),
      GotWindow: ({ win }) => $.evolve({ win }),
      GotZoom: ({ zoom }) => $.evolve({ zoom }),
      GotEnabled: ({ enabled }) => $.evolve({ enabled }),
      GotWidths: ({ widths }) => $.evolve({ widths }),
      LoadedPanels: ({ panels }) => $.evolve({ panels }),
      PolledTitles: () => $.run(FetchTitles.make({})),
      GotTitles: ({ titles }) =>
        JSON.stringify(titles) === JSON.stringify(m.titles) ? $ : $.evolve({ titles }).run(GpuiCommand.setShared(TAB_TITLES_KEY, titles)),
      TitlesFailed: () => $,
      Pressed: ({ id, clicks }) =>
        $.evolve({ pressed: id }).run(...(clicks === 2 ? [GpuiCommand.run("tab.rename", { id })] : [])),
      Released: ({ id, index }) => {
        const from = m.pressed
        const tabs = shownTabs(m).tabs
        const move = from !== null && from !== id && tabs.some((tab) => tab.id === from)
        return $.evolve({ pressed: null }).run(
          move ? GpuiCommand.run("tab.move", { id: from, index: index + 1 }) : GpuiCommand.run("tab.select", { id })
        )
      },
      ClearedPress: () => $.evolve({ pressed: null }),
      OpenedMenu: ({ id }) => {
        const { space } = shownTabs(m)
        return space === null ? $ : $.run(
          GpuiCommand.openOverlay({ mod: "potb", kind: "popup", width: 200, props: { view: "menu", tab: "tab", target: { id, space: space.id } } })
        )
      },
      ClosedTab: ({ id }) => $.run(GpuiCommand.run("tab.close", { id })),
      Clicked: ({ action }) =>
        $.run(
          action === "new"
            ? GpuiCommand.openOverlay({ mod: "potb", kind: "popup", width: 250, height: 200, props: { view: "new-menu" } })
            : GpuiCommand.run(`window.${action}`)
        ),
      ClickedRestore: () => {
        const restored = restore(m)
        return $.evolve({ widths: restored.widths }).run(...restored.commands)
      },
      ChosePanel: ({ value }) => {
        const chosen = choosePanel(m, value)
        return $.evolve({ panels: chosen.panels, pending: chosen.pending, token: chosen.token }).run(...chosen.commands)
      },
      Expired: ({ token }) => m.pending !== null && m.pending.token === token ? $.evolve({ pending: null }) : $,
      Wheeled: ({ dy, started }) => $.run(StampWheel.make({ dy, started })),
      Swiped: ({ dy, started, now }) => {
        const next = swiped(m, dy, started, now)
        return $.evolve({ swipe: next.swipe }).run(
          ...(next.step ? [GpuiCommand.run(dy > 0 ? "tab.prev" : "tab.next")] : [])
        )
      },
      Lined: ({ prev }) => $.run(GpuiCommand.run(prev ? "tab.prev" : "tab.next")),
      RowResized: ({ width }) => width === m.rowWidth ? $ : $.evolve({ rowWidth: width }),
      NewTab: () => m.entering ? $ : $.evolve({ entering: true }).run(Enter.make({ wish: { fallback: "tab" } })),
      Routed: ({ steps }) => $.evolve({ entering: false }).run(...toCommands(steps)),
      ScrollResized: () => {
        const { active } = shownTabs(m)
        return active >= 0 ? $.run(GpuiCommand.scrollToItem("tabs", active)) : $
      }
    })
    const plan = reconcile(step.model)
    return step.evolve(plan.patch).run(...plan.commands)
  },
  subscriptions: () => [
    Subscription.make("potb.new-tab", newTabStream(hostCommands()).pipe(Stream.map(() => Message.NewTab()))),
    HerdrState.watch(
      "spaces",
      (host) =>
        host.spaces().map((space) => ({
          id: space.id,
          active: space.active,
          tabs: space.tabs.map((tab) => ({
            id: tab.id,
            name: tab.name,
            named: tab.named,
            active: tab.active,
            status: tab.status,
            zoomed: tab.zoomed
          }))
        })),
      (spaces) => Message.GotSpaces({ spaces })
    ),
    HerdrState.watch(
      "panes",
      (host) =>
        host.panes().map((pane) => ({
          tab: pane.tab,
          terminal: pane.terminal,
          title: pane.title ?? "",
          focused: pane.focused,
          zoomed: pane.zoomed,
          program: pane.program
            ? {
              key: pane.program.key,
              name: pane.program.name,
              icon: pane.program.icon,
              tint: pane.program.tint,
              agent: pane.program.agent
            }
            : null,
          background: toColor(pane.program_background)
        })),
      (panes) => Message.GotPanes({ panes })
    ),
    HerdrState.watch("layout", (host) => summarize(host.layout()), (layout) => Message.GotLayout({ layout })),
    HerdrState.watch("mode", (host) => sidebarMode(host.layoutOptions()["sidebar_button"]), (mode) => Message.GotMode({ mode })),
    HerdrState.watch("window", (host) => {
      const win = host.window()
      return win === null
        ? null
        : {
          platform: win.platform,
          titlebar: win.titlebar,
          buttons: win.buttons,
          maximized: win.maximized,
          fullscreen: win.fullscreen
        }
    }, (win) => Message.GotWindow({ win })),
    HerdrState.watch("zoom", (host) => {
      const zoom = host.settings()["zoom"]
      return typeof zoom === "number" && zoom > 0 ? zoom : 1
    }, (zoom) => Message.GotZoom({ zoom })),
    HerdrState.watch("panels", (host) => enabledOf(host.shared("workspace.panels")), (enabled) => Message.GotEnabled({ enabled })),
    HerdrState.watch("widths", (host) => {
      const key = sidebarWidthKey(host.shared("layout"))
      const source = clonedFrom(host.layout())
      return {
        key,
        own: host.shared(key),
        source: source === null ? null : host.shared(sidebarWidthKey(source)),
        global: host.shared("sidebar.width")
      }
    }, (widths) => Message.GotWidths({ widths })),
    HerdrState.every("titles", "10 seconds", Message.PolledTitles())
  ],
  view: (h, model) => {
    const { tabs: shown, active, selected } = shownTabs(model)
    const layout = model.layout
    const sidebar = layout?.sidebar ?? null
    const win = model.win
    const windows = win?.platform === "windows"
    const enabled = model.enabled ?? DEFAULT_PANELS
    const lights = lightsPadding({
      macos: win?.platform === "macos",
      titlebarNone: win?.titlebar === "none",
      fullscreen: win?.fullscreen ?? false,
      trafficLight: layout?.trafficLight ?? Number.NaN,
      zoom: model.zoom,
      sidebar: sidebar === null || sidebar.hidden ? 0 : sidebar.px ?? 0
    })
    const bp = breakpoints({
      rowWidth: model.rowWidth ?? Infinity,
      zoom: model.zoom,
      lights,
      buttons: win?.buttons ?? false,
      windows,
      sidebarHidden: sidebar?.hidden ?? false,
      files: enabled.includes("files")
    })
    const { compact } = bp

    const muted = Gpui.themed((t) => t.muted)
    const foreground = Gpui.themed((t) => t.foreground)

    const onSheet = model.panes.filter((p) => p.tab === selected)
    const sheet = onSheet.find((p) => p.zoomed) ?? (onSheet.length === 1 ? onSheet[0] : null)
    const sheetColor = sheet?.background ?? null
    const sheetInk = sheetColor === null ? null : inkOn(sheetColor)
    const closeInk = sheetColor === null || sheetInk === null ? null : toColor(mix(sheetColor, sheetInk, 0.78))
    const sheetBg = sheetColor ?? Gpui.themed((t) => t.background)

    const control = (id = "", text = "", icon = "", iconSize = 15, action = "", round = false, size = round ? 22 : 28) =>
      h.div.id(id).size(size).flex_none().flex().items_center().justify_center().rounded(round ? size / 2 : 6)
        .pipe((el) => round ? el.bg(Gpui.themed((t) => t.raised)) : el)
        .text_color(muted).hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
        .accessibility_label(text).tooltip(text)
        .on("mouse_down_left", () => undefined, { preventDefault: "always" })
        .on("click", Message.Clicked({ action }))
        .children(h.svg.src(icon).size(iconSize))

    const foot = (side = "left") =>
      h.svg.src(`mods/potb/sheet-tabs/foot-${side}.svg`).size(9).absolute().bottom(0).text_color(sheetBg)

    const items = shown.map((c, i) => {
      const lead = model.panes.find((p) => p.tab === c.id && p.program?.agent === true) ??
        model.panes.find((p) => p.tab === c.id && p.focused) ??
        model.panes.find((p) => p.tab === c.id)
      const program = lead?.program ?? null
      const name = tabLabel({
        name: c.name,
        named: c.named,
        title: lead?.title ?? "",
        terminal: lead?.terminal ?? "",
        program: program?.name ?? "",
        key: program?.key ?? "",
        session: lead?.terminal ? model.titles[lead.terminal] ?? "" : ""
      })
      const programSheet = c.active && sheetColor !== null
      const ink = c.active ? sheetInk ?? foreground : muted
      const squeeze = c.active && bp.narrowTab
      const icon = program?.icon || null
      const tab = h.row.id(`tab-${c.id}`).h(TAB_HEIGHT).px(squeeze ? 4 : 13).gap(squeeze ? 4 : 7).rounded_t(9).items_center()
        .flex_none().text_size(12.5)
        .pipe((el) => c.active ? el.bg(sheetBg).font_medium() : el)
        .pipe((el) => c.active && Number.isFinite(bp.tabWidth) ? el.max_w(Math.max(0, bp.tabWidth - (compact ? 0 : 18))).tooltip(name) : el)
        .pipe((el) => programSheet ? el : el.hover(Gpui.themed((t) => (s) => s.bg(t.hover))))
        .text_color(ink)
        .on("mouse_down_left", (e) => Message.Pressed({ id: c.id, clicks: e.click_count }), { preventDefault: "always" })
        .on("mouse_up_left", Message.Released({ id: c.id, index: i }))
        .on("mouse_down_right", Message.OpenedMenu({ id: c.id }), { preventDefault: "always" })
        .children(
          icon !== null && program !== null
            ? h.div.flex_none().opacity(c.active ? 1 : 0.6).children(
              program.tint ? h.svg.src(icon).size(14).text_color(ink) : h.image.src(icon).size(14)
            )
            : null,
          h.div.min_w(0).max_w(170).truncate().children(name),
          !squeeze && c.zoomed
            ? h.svg.src("mods/pane/unzoom.svg").size(12).flex_none().text_color(Gpui.themed((t) => t.accent))
            : null,
          !squeeze && c.status === "working"
            ? h.svg.src("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(Gpui.themed((t) => t.working)).spin(900)
            : null,
          !squeeze && (c.status === "blocked" || c.status === "done")
            ? h.div.size(6).rounded(3).bg(Gpui.themed((t) => c.status === "blocked" ? t.blocked : t.done))
            : null,
          c.active && !squeeze
            ? h.div.id(`close-${c.id}`).flex_none().text_color(closeInk ?? Gpui.themed((t) => t.dim))
              .hover(Gpui.themed((t) => (s) => s.text_color(sheetInk ?? t.foreground)))
              .accessibility_label("Close tab").tooltip("Close tab")
              .on("mouse_down_left", () => undefined, { preventDefault: "always" })
              .on("click", Message.ClosedTab({ id: c.id }), { preventDefault: "always" })
              .children(h.svg.src("mods/pane/close.svg").size(12))
            : null
        )
      return h.row.id(`tab-slot-${c.id}`).relative().h(TAB_HEIGHT).items_start().flex_none()
        .pipe((el) => c.active && !compact ? el.px(9) : el)
        .pipe((el) => i <= active ? el.on("size_change", Message.ScrollResized()) : el)
        .children(
          tab,
          c.active && !compact ? foot("left").left(0) : null,
          c.active && !compact ? foot("right").right(0) : null
        )
    })

    const panel = layout?.panel ?? null
    const panelButton = (id = "", text = "", icon = "") => {
      const on = panel !== null && !panel.hidden && layout?.body === id
      return h.row.id(`panel-${id}`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .accessibility_label(text)
        .pipe((el) => bp.panelLabels ? el : el.tooltip(text))
        .text_size(12.5)
        .pipe((el) => on ? el.bg(Gpui.themed((t) => t.selected)) : el)
        .text_color(on ? foreground : muted)
        .hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
        .on("mouse_down_left", () => undefined, { preventDefault: "always" })
        .on("click", Message.ChosePanel({ value: on ? null : id }))
        .children(h.svg.src(icon).size(14), bp.panelLabels ? text : null)
    }

    const windowIcon = (name = "") => `mods/tabs/win-${name}.svg`
    const caption = (id = "", text = "", icon = "", action = "") =>
      control(id, text, windowIcon(icon), bp.iconSize, action, !windows, bp.captionSize)

    return h.row.id("sheet-tab-row").relative().size_full().min_w(0).pl(bp.left).pr(bp.right)
      .on("size_change", (e) => e.width === model.rowWidth ? undefined : Message.RowResized({ width: e.width }))
      .on("window_mouse_move", (e) => e.pressed_button !== "left" && model.pressed !== null ? Message.ClearedPress() : undefined)
      .on("mouse_up_left", () => model.pressed !== null ? Message.ClearedPress() : undefined)
      .on("scroll_wheel", (e) =>
        e.delta_lines
          ? e.delta_lines.y ? Message.Lined({ prev: e.delta_lines.y > 0 }) : undefined
          : Message.Wheeled({ dy: e.delta.y, started: e.touch_phase === "started" }))
      .children(
        sidebar?.hidden
          ? h.row.h(TAB_HEIGHT).self_end().flex_none().items_center().children(
            h.button.key("restore-sidebar").size(28).flex_none().flex().items_center().justify_center().rounded(6)
              .text_color(muted).hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).focus(Gpui.themed((t) => (s) => s.bg(t.selected)))
              .accessibility_label("Show sidebar").tooltip("Show sidebar")
              .on("mouse_down_left", () => undefined, { preventDefault: "always" })
              .on("click", Message.ClickedRestore())
              .children(h.svg.src("mods/workspace-chrome/sidebar.svg").size(15))
          )
          : null,
        h.div.relative().flex_initial().min_w(0).h_full().children(
          h.row.id("tab-scroll").h_full().items_end().overflow_x_scroll().track_scroll(Gpui.scrollRef("tabs"))
            .on("size_change", () => active >= 0 ? Message.ScrollResized() : undefined)
            .children(items),
          shown.length > 0
            ? h.scrollbar.horizontal("tab-scroll").viewport_from_layout().absolute().top(6).left(0).right(0).h(9)
            : null
        ),
        h.div.h(TAB_HEIGHT).self_end().flex_none().flex().items_center().children(
          control("tab-new", "New tab", "mods/workspace-chrome/plus.svg", 15, "new")
        ),
        h.div.flex_1(),
        h.row.h(TAB_HEIGHT).self_end().flex_none().items_center().children(
          bp.panelIcons && enabled.includes("files") ? panelButton("files", "Files", "mods/files/file.svg") : null,
          win?.buttons
            ? h.row.ml(compact ? 0 : 16).gap(compact ? 4 : 8).flex_none().children(
              caption("minimize", "Minimize", "min", "minimize"),
              caption("maximize", win.maximized ? "Restore" : "Maximize", win.maximized ? "restore" : "max", "maximize"),
              caption("close-window", "Close window", "close", "close")
            )
            : null
        )
      )
  }
})

export { SheetTabs }
