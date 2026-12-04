import { Command, Effect, Gpui, GpuiCommand, Herdr, Schema, Stream, Subscription, UiSchema } from "./lib/effect-gpui.js"

const Message = UiSchema.TaggedEnum({ ClickedIncrement: {}, Ticked: {} })

const Model = Schema.Struct({ count: Schema.Number, ticks: Schema.Number })

const Probe = Command.make("Probe", {}, () =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    return yield* Herdr.exec("ls", [home], { timeout: 1000 })
  }).pipe(
    Effect.match({
      onSuccess: () => Message.Ticked(),
      onFailure: () => Message.Ticked()
    })
  ))

const Counter = Gpui.component({ name: "Counter", model: Model, message: Message }).make({
  init: () => ({ count: 0, ticks: 0 }),
  update: {
    ClickedIncrement: ($) =>
      $.evolve({ count: $.model.count + 1 }).run(
        GpuiCommand.run("layout.resize", { id: "counter", px: 120 }),
        Probe.make({})
      ),
    Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1 })
  },
  subscriptions: () => [
    Subscription.make("tick", Stream.tick("1 second").pipe(Stream.map(() => Message.Ticked())))
  ],
  view: (h, model) =>
    h.col.gap(6).p(12).bg(Gpui.themed((t) => t.chrome)).text_color(Gpui.themed((t) => t.foreground)).children(
      h.row.text_size(13).children(`count ${model.count} ticks ${model.ticks}`),
      h.div
        .px(10)
        .py(4)
        .rounded(6)
        .cursor_pointer()
        .bg(Gpui.themed((t) => t.raised))
        .hover(Gpui.themed((t) => (style) => style.bg(t.hover)))
        .on("click", Message.ClickedIncrement())
        .children("+1")
    )
})

const define = Gpui.component({ name: "Mistakes", model: Model, message: Message })

define.make({ init: () => ({ count: 0, ticks: 0 }), update: ($) => $.evolve({ ticks: 1 }), view: (h) => h.col() })

// @ts-expect-error
define.make({ init: () => ({ count: "zero", ticks: 0 }), update: ($) => $.evolve({ ticks: 1 }), view: (h) => h.col() })

define.make({
  init: () => ({ count: 0, ticks: 0 }),
  update: {
    ClickedIncrement: ($) => $.evolve({ count: 1 }),
    Ticked: ($) => $.evolve({ ticks: 1 })
  },
  view: (h) =>
    h.col.children(
      // @ts-expect-error
      h.div.text_size("big"),
      // @ts-expect-error
      h.div.gapp(6),
      // @ts-expect-error
      h.div.on("click", Message.Nope()),
      // @ts-expect-error
      h.div.on("click", { _tag: "Unknown" }),
      // @ts-expect-error
      h.div.bg(Gpui.themed((t) => t.mutd))
    )
})

export default Gpui.view(Counter)
