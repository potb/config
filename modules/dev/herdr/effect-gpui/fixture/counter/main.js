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
      h.div.bg(Gpui.themed((t) => t.mutd)),
      // @ts-expect-error
      h.div.on("click", (e) => (e.clicks > 1 ? Message.Ticked() : undefined)),
      // @ts-expect-error
      h.div.src("icons/close.svg"),
      // @ts-expect-error
      h.div.horizontal("bar"),
      // @ts-expect-error
      h.div.track_focus("search")
    )
})

const label = Gpui.helper((h) => (text = "") => h.div.text_size(12).children(text))
const press = Gpui.helper(Message, (h) => (text = "") => h.div.on("click", Message.ClickedIncrement()).children(text))

const Search = Gpui.component({ name: "Search", model: Model, message: Message }).make({
  init: () => ({ count: 0, ticks: 0 }),
  update: {
    ClickedIncrement: ($) =>
      $.evolve({ count: $.model.count + 1 }).run(
        Command.make("Focus", {}, () =>
          Effect.gen(function*() {
            const handles = yield* Gpui.Handles
            yield* handles.focus("search")
            yield* handles.scrollToItem("rows", $.model.count, "center")
            return Message.Ticked()
          })).make({})
      ),
    Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1 })
  },
  subscriptions: () => [
    Subscription.make(
      "spaces",
      Gpui.read(() => ({ at: 1 })).pipe(Stream.filter((read) => read.at > 0), Stream.map(() => Message.Ticked()))
    )
  ],
  view: (h, model) =>
    h.col.id("keep").track_focus(Gpui.focusRef("search")).on("key_down", (e) =>
      e.key === "enter" && !e.modifiers.shift ? Message.ClickedIncrement() : undefined, { preventDefault: true }).children(
        h.svg.src("icons/close.svg").size(12).text_color(Gpui.themed((t) => t.muted)),
        h.image.src("icons/app.png").size(16),
        h.button.key("restore-sidebar").children("restore"),
        h.div.id("rows").overflow_y_scrollbar().track_scroll(Gpui.scrollRef("rows")).children(
          label(`count ${model.count}`),
          Gpui.el.row.children("free"),
          press("+1")
        ),
        h.scrollbar.vertical("rows"),
        h.div
          .on("mouse_down_left", (e) => (e.click_count > 1 ? Message.Ticked() : undefined))
          .on("scroll_wheel", (e) => (e.delta.y < 0 ? Message.Ticked() : undefined))
          .on("size_change", (e) => (e.width > 10 ? Message.Ticked() : undefined))
          .on("hover", (hovered) => (hovered ? Message.Ticked() : undefined))
          .on("drop", (e) => (e.paths.length > 0 ? Message.Ticked() : undefined))
          .hover(Gpui.themed((t) => (s) => s.bg(t.hover)))
      )
})

export const searchView = Gpui.view(Search, { focus: ["search"], scroll: ["rows"] })

// @ts-expect-error
export const missingHandle = Gpui.view(Search, { focus: ["search"], scroll: ["other"] })

export const byProps = Gpui.viewBy((props) => (props["search"] === true ? Search : Counter), {
  focus: ["search"],
  scroll: ["rows"]
})

// @ts-expect-error
export const byPropsMissing = Gpui.viewBy((props) => (props["search"] === true ? Search : Counter), { focus: ["search"] })

export default Gpui.view(Counter)
