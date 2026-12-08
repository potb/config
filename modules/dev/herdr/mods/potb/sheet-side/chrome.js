import { Gpui, GpuiCommand, HerdrState, Option, Schema, UiSchema } from "../lib/effect-gpui.js"
import {
  button,
  Chrome,
  chromeCases,
  LayoutNode,
  rememberWidth,
  sidebarOf,
  sidebarWidthKey,
  stepCommands
} from "./common.js"

export const SETTINGS_ID = "sheet-settings"

const Reads = Schema.Record(Schema.String, Schema.Unknown)

const border = Gpui.themed((t) => t.border)
const accent = Gpui.themed((t) => t.accent)
const dot = Gpui.helper((h) => () => h.div.absolute().top(3).right(3).size(5).rounded_full().bg(accent))

const TopMessage = UiSchema.TaggedEnum({
  ...chromeCases,
  SawLayout: { layout: Schema.Unknown, reads: Reads }
})

const TopModel = Schema.Struct({
  layout: Schema.Unknown,
  reads: Reads
})

const topInitial = TopModel.make({
  layout: undefined,
  reads: {}
})

const readOf = (reads = topInitial.reads) => (key = "") => reads[key]

export const Top = Gpui.component({ name: "SheetTop", model: TopModel, message: TopMessage }).make({
  init: ($) => $.set(topInitial),
  update: {
    SawLayout: ($, { layout, reads }) =>
      $.evolve({ layout, reads }).run(...stepCommands(rememberWidth(layout, readOf(reads)))),
    Pressed: ($) => $.model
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
  ],
  view: (h) => h.row.size_full()
})

const FootMessage = UiSchema.TaggedEnum({
  ...chromeCases,
  SawNarrow: { narrow: Schema.Boolean },
  SawUpdate: { ready: Schema.Boolean }
})

const FootModel = Schema.Struct({
  narrow: Schema.Boolean,
  ready: Schema.Boolean
})

const footInitial = FootModel.make({ narrow: false, ready: false })

export const Foot = Gpui.component({ name: "SheetFoot", model: FootModel, message: FootMessage }).make({
  init: ($) => $.set(footInitial),
  update: {
    SawNarrow: ($, { narrow }) => $.evolve({ narrow }),
    SawUpdate: ($, { ready }) => $.evolve({ ready }),
    Pressed: ($, { id }) => id === SETTINGS_ID ? $.run(GpuiCommand.run("app.settings")) : $.model
  },
  subscriptions: () => [
    HerdrState.watch("sheet.foot.layout", (host) => sidebarOf(host.layout()).narrow, (narrow) => FootMessage.SawNarrow({ narrow })),
    HerdrState.watch("sheet.foot.updates", (host) => Boolean(host.updates().app.ready), (ready) => FootMessage.SawUpdate({ ready }))
  ],
  view: (h, model) => {
    const settings = button(SETTINGS_ID, "settings", "Settings").relative()
      .children(model.ready ? dot() : null)
    return model.narrow
      ? h.row.size_full().items_center().justify_center().children(settings.w(22))
      : h.row.size_full().px(8).items_center().justify_end().border_t(1).border_color(border).children(settings)
  }
})
