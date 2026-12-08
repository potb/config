import { Gpui, GpuiCommand, HerdrState, Option, Schema, UiSchema } from "../lib/effect-gpui.js"
import {
  button,
  Chrome,
  chromeCases,
  formatShortcut,
  icon,
  LayoutNode,
  openMachinesMenu,
  rememberWidth,
  SEARCH_ID,
  searchRow,
  sidebarMode,
  sidebarOf,
  sidebarWidthKey,
  stepCommands,
  toggleSteps
} from "./common.js"

export const TOGGLE_ID = "sheet-sidebar-toggle"
export const MACHINES_ID = "sheet-machines"
export const SETTINGS_ID = "sheet-settings"

const Platform = Schema.Literals(["linux", "macos", "windows"])
const Titlebar = Schema.Literals(["system", "none"])
const Options = Schema.Record(Schema.String, Schema.Union([Schema.Boolean, Schema.String]))
const Reads = Schema.Record(Schema.String, Schema.Unknown)

const muted = Gpui.themed((t) => t.muted)
const border = Gpui.themed((t) => t.border)
const accent = Gpui.themed((t) => t.accent)
const dot = Gpui.helper((h) => () => h.div.absolute().top(3).right(3).size(5).rounded_full().bg(accent))

const TopMessage = UiSchema.TaggedEnum({
  ...chromeCases,
  SawLayout: { layout: Schema.Unknown, reads: Reads },
  SawWindow: { platform: Platform, fullscreen: Schema.Boolean, titlebar: Titlebar },
  SawOptions: { options: Options },
  SawKeys: { palette: Schema.String }
})

const TopModel = Schema.Struct({
  layout: Schema.Unknown,
  reads: Reads,
  platform: Platform,
  fullscreen: Schema.Boolean,
  titlebar: Titlebar,
  options: Options,
  palette: Schema.String
})

const topInitial = TopModel.make({
  layout: undefined,
  reads: {},
  platform: "linux",
  fullscreen: false,
  titlebar: "system",
  options: {},
  palette: ""
})

const readOf = (reads = topInitial.reads) => (key = "") => reads[key]

export const Top = Gpui.component({ name: "SheetTop", model: TopModel, message: TopMessage }).make({
  init: ($) => $.set(topInitial),
  update: {
    SawLayout: ($, { layout, reads }) =>
      $.evolve({ layout, reads }).run(...stepCommands(rememberWidth(layout, readOf(reads)))),
    SawWindow: ($, { fullscreen, platform, titlebar }) => $.evolve({ fullscreen, platform, titlebar }),
    SawOptions: ($, { options }) => $.evolve({ options }),
    SawKeys: ($, { palette }) => $.evolve({ palette }),
    Pressed: ($, { id }) => {
      const { layout, options, platform, reads } = $.model
      if (id === SEARCH_ID) return $.run(GpuiCommand.run("app.palette"))
      if (id === TOGGLE_ID) return $.run(...stepCommands(toggleSteps(layout, readOf(reads), platform, options)))
      return $.model
    }
  },
  subscriptions: () => [
    HerdrState.watch(
      "sheet.top.layout",
      (host) => {
        const layout = host.layout()
        const name = host.shared("layout")
        const source = Option.getOrUndefined(Schema.decodeUnknownOption(LayoutNode)(layout))?.cloned_from?.name
        const keys = [sidebarWidthKey(name), ...(source ? [sidebarWidthKey(source)] : []), "sidebar.width"]
        return { layout, reads: { layout: name, ...Object.fromEntries(keys.map((key) => [key, host.shared(key)])) } }
      },
      ({ layout, reads }) => TopMessage.SawLayout({ layout, reads })
    ),
    HerdrState.watch(
      "sheet.top.window",
      (host) => {
        const shown = host.window()
        return { platform: shown?.platform ?? "linux", fullscreen: shown?.fullscreen ?? false, titlebar: shown?.titlebar ?? "system" }
      },
      (shown) => TopMessage.SawWindow(shown)
    ),
    HerdrState.watch("sheet.top.options", (host) => ({ ...host.layoutOptions() }), (options) => TopMessage.SawOptions({ options })),
    HerdrState.watch(
      "sheet.top.keys",
      (host) => host.keys().find((binding) => binding.section === "global" && binding.action === "app.palette")?.keys ?? "",
      (palette) => TopMessage.SawKeys({ palette })
    )
  ],
  view: (h, model) => {
    const { narrow, width } = sidebarOf(model.layout)
    const mac = model.platform === "macos"
    const label = narrow ? "Expand sidebar" : sidebarMode(model.options) === "hide" ? "Hide sidebar" : "Fold sidebar"
    const toggle = button(TOGGLE_ID, "sidebar", label)
    const hasLights = mac && !model.fullscreen
    if (narrow) {
      const rail = h.row.size_full().justify_center()
      return hasLights && model.titlebar === "none" ? rail : rail.pt(11).items_center().children(toggle)
    }
    if (hasLights) return h.row.size_full().pt(11).pr(8).items_center().justify_end().children(toggle)
    return h.row.size_full().pt(11).pl(10).pr(8).gap(3).items_center()
      .children(searchRow(formatShortcut(model.palette, mac), width), toggle)
  }
})

const FootMessage = UiSchema.TaggedEnum({
  ...chromeCases,
  SawMachine: { machine: Schema.NullOr(Schema.String) },
  SawNarrow: { narrow: Schema.Boolean },
  SawUpdate: { ready: Schema.Boolean }
})

const FootModel = Schema.Struct({
  machine: Schema.NullOr(Schema.String),
  narrow: Schema.Boolean,
  ready: Schema.Boolean
})

const footInitial = FootModel.make({ machine: null, narrow: false, ready: false })

export const Foot = Gpui.component({ name: "SheetFoot", model: FootModel, message: FootMessage }).make({
  init: ($) => $.set(footInitial),
  update: {
    SawMachine: ($, { machine }) => $.evolve({ machine }),
    SawNarrow: ($, { narrow }) => $.evolve({ narrow }),
    SawUpdate: ($, { ready }) => $.evolve({ ready }),
    Pressed: ($, { id }) =>
      id === MACHINES_ID
        ? $.run(openMachinesMenu())
        : id === SETTINGS_ID
        ? $.run(GpuiCommand.run("app.settings"))
        : $.model
  },
  subscriptions: () => [
    HerdrState.watch("sheet.foot.machine", (host) => host.spaces().find((space) => space.active)?.machine ?? null, (machine) =>
      FootMessage.SawMachine({ machine })),
    HerdrState.watch("sheet.foot.layout", (host) => sidebarOf(host.layout()).narrow, (narrow) => FootMessage.SawNarrow({ narrow })),
    HerdrState.watch("sheet.foot.updates", (host) => Boolean(host.updates().app.ready), (ready) => FootMessage.SawUpdate({ ready }))
  ],
  view: (h, model) => {
    const { machine, narrow, ready } = model
    const label = machine ?? "This computer"
    const glyph = machine ? "server" : "monitor"
    const settings = button(SETTINGS_ID, "settings", "Settings").relative()
      .children(ready ? dot() : null)
    if (narrow) {
      return h.row.size_full().items_center().justify_center()
        .children(button(MACHINES_ID, glyph, label).w(22), settings.w(22))
    }
    return h.row.size_full().px(8).items_center().justify_between().border_t(1).border_color(border)
      .children(
        h.row.id(MACHINES_ID).h(28).min_w(0).px(8).gap(9).items_center().rounded(7).text_size(12.5).text_color(muted)
          .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground))).cursor_pointer().on("click", Chrome.Pressed({ id: MACHINES_ID }))
          .children(icon(glyph, 15), h.div.min_w(0).truncate().children(label), icon("chevron-down", 13)),
        settings
      )
  }
})
