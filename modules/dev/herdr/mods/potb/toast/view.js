import { Gpui, GpuiCommand, Schema, UiSchema } from "../lib/effect-gpui.js"

const Message = UiSchema.TaggedEnum({ Close: {} })

const Toast = Gpui.component({
  name: "Toast",
  props: Schema.Struct({ overlay: Schema.String }),
  model: Schema.Struct({ overlay: Schema.String }),
  message: Message
}).make({
  init: ($) => $.set({ overlay: $.props.overlay }).run(GpuiCommand.after(0, Message.Close())),
  update: {
    Close: ($) => $.run(GpuiCommand.closeOverlay($.model.overlay))
  },
  view: (h) => h.div()
})

export { Toast }
