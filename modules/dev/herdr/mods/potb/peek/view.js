import { Gpui, GpuiCommand, HerdrState, Schema, UiSchema } from "../lib/effect-gpui.js"

const SPIN = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]

const WORDS = new Map([["working", "working"], ["blocked", "needs you"], ["done", "finished"], ["idle", "idle"]])

const Props = Schema.Struct({ terminal: Schema.String, overlay: Schema.String })

const Icon = Schema.Struct({ path: Schema.String, tint: Schema.Boolean })

const Message = UiSchema.TaggedEnum({
  TerminalChanged: {
    name: Schema.String,
    status: Schema.NullOr(Schema.String),
    icon: Schema.NullOr(Icon),
    parent: Schema.NullOr(Schema.String)
  },
  AgentChanged: { status: Schema.NullOr(Schema.String) },
  PanesChanged: { home: Schema.Boolean },
  ClickedKeep: {},
  ClickedClose: {}
})

const Model = Schema.Struct({
  name: Schema.String,
  terminalStatus: Schema.NullOr(Schema.String),
  agentStatus: Schema.NullOr(Schema.String),
  icon: Schema.NullOr(Icon),
  parent: Schema.NullOr(Schema.String),
  home: Schema.Boolean
})

const button = Gpui.helper(Message, (h) => (id = "", text = "") =>
  h.div
    .id(id)
    .px(8)
    .py(2)
    .rounded(5)
    .text_color(Gpui.themed((t) => t.muted))
    .cursor_pointer()
    .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
    .children(text))

const Peek = Gpui.component({ name: "Peek", props: Props, model: Model, message: Message }).make({
  init: ($) =>
    $.set({ name: $.props.terminal, terminalStatus: null, agentStatus: null, icon: null, parent: null, home: false }),
  update: ($, message) =>
    Message.match(message, {
      TerminalChanged: ({ name, status, icon, parent }) => $.evolve({ name, terminalStatus: status, icon, parent }),
      AgentChanged: ({ status }) => $.evolve({ agentStatus: status }),
      PanesChanged: ({ home }) => $.evolve({ home }),
      ClickedKeep: () =>
        $.run(
          GpuiCommand.sequence(
            GpuiCommand.run($.model.home ? "pane.focus" : "terminal.keep", { terminal: $.props.terminal }),
            GpuiCommand.closeOverlay($.props.overlay)
          )
        ),
      ClickedClose: () => $.run(GpuiCommand.closeOverlay($.props.overlay))
    }),
  subscriptions: ($) => {
    const terminal = $.props.terminal
    return [
      HerdrState.terminals((terminals) => {
        const k = terminals.find((t) => t.address === terminal)
        const parent = k?.parent ? terminals.find((p) => p.address === k.parent) : null
        return Message.TerminalChanged({
          name: k?.name || k?.template || k?.program?.name || terminal || "",
          status: k?.status ?? null,
          icon: k?.program?.icon ? { path: k.program.icon, tint: Boolean(k.program.tint) } : null,
          parent: parent ? parent.name || parent.address : null
        })
      }),
      HerdrState.agents((agents) =>
        Message.AgentChanged({ status: agents.find((a) => a.address === terminal)?.status ?? null })
      ),
      HerdrState.panes((panes) => Message.PanesChanged({ home: panes.some((p) => p.terminal === terminal) }))
    ]
  },
  view: (h, model) => {
    const st = model.agentStatus ?? model.terminalStatus
    const tone = Gpui.themed((t) => t[Gpui.themeKeys.find((key) => key === st) ?? "dim"])
    const glyph = h.div.w(12).flex_none().text_color(tone)
    const icon = model.icon
    return h.row
      .size_full()
      .px(12)
      .gap(8)
      .items_center()
      .bg(Gpui.themed((t) => t.surface))
      .border_b(1)
      .border_color(Gpui.themed((t) => t.border))
      .text_size(12)
      .children(
        (st === "working" ? glyph.frames(SPIN, 90) : glyph).children(
          st === "working" ? SPIN[0] : st === "idle" ? "○" : st ? "●" : "·"
        ),
        icon && (icon.tint
          ? h.svg.src(icon.path).size(14).flex_none().text_color(Gpui.themed((t) => t.foreground))
          : h.image.src(icon.path).w(14).h(14).flex_none()),
        h.div.truncate().font_semibold().text_color(Gpui.themed((t) => t.foreground)).children(model.name),
        st && h.div.flex_none().text_color(tone).children(WORDS.get(st) ?? st),
        model.parent !== null && h.div.truncate().text_color(Gpui.themed((t) => t.dim)).children(`from ${model.parent}`),
        h.div.flex_1(),
        button("keep", model.home ? "↗ go to" : "↗ keep").on("click", Message.ClickedKeep()),
        button("close", "✕").on("click", Message.ClickedClose())
      )
  }
})

export { Peek }
