import { Gpui, Schema, UiSchema } from "./lib/effect-gpui.js"
import { AiSpend } from "./ai-spend/view.js"
import { ClaudeUsage } from "./claude-usage/view.js"
import { Menu } from "./menu/view.js"
import { NewMenu } from "./new-menu/view.js"
import { Peek } from "./peek/view.js"
import { sheetSide } from "./sheet-side/view.js"
import { SheetTabs } from "./sheet-tabs/view.js"
import { ShipSide } from "./ship-side/view.js"
import { Toast } from "./toast/view.js"

export const Unknown = Gpui.component({
  name: "UnknownView",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Ignored: {} })
}).make({
  init: () => ({}),
  update: { Ignored: ($) => $.model },
  view: (h) => h.div.text_size(11).text_color(Gpui.themed((t) => t.dim)).children("potb: no view for these props")
})

const NO_PROPS = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))({})

export const pick = (props = NO_PROPS) => {
  switch (props.view) {
    case "sheet-side": return sheetSide(Boolean(props.menu), typeof props.part === "string" ? props.part : "spaces")
    case "sheet-tabs": return SheetTabs
    case "menu": return Menu
    case "new-menu": return NewMenu
    case "peek": return Peek
    case "toast": return Toast
    case "ship-side": return ShipSide
    case "claude-usage": return ClaudeUsage
    case "ai-spend": return AiSpend
  }
  if (typeof props.view !== "string") {
    if ("level" in props) return Toast
    if (props.tab === "pane" && "target" in props) return Menu
  }
  return Unknown
}

export default Gpui.viewBy(pick, {
  focus: ["sidebar-menu", "terminal-menu", "new-menu"],
  scroll: ["menu", "spaces", "tabs"]
})
