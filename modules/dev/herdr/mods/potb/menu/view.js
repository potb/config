import { Command, Effect, Gpui, GpuiCommand, HerdrState, Schema, UiSchema } from "../lib/effect-gpui.js"
import { fallbackSteps, plan, Step, Wish } from "../new-menu/entry.js"
import { toCommands } from "../repo/repo.js"

const Target = Schema.Struct({
  id: Schema.optional(Schema.String),
  space: Schema.optional(Schema.String),
  pane: Schema.optional(Schema.String),
  terminal: Schema.optional(Schema.String)
})

const Props = Schema.Struct({
  tab: Schema.optional(Schema.String),
  target: Schema.optional(Target),
  overlay: Schema.optional(Schema.String)
})

const Terminal = Schema.Struct({
  address: Schema.String,
  name: Schema.String,
  parent: Schema.String,
  toProgram: Schema.Boolean
})

const Binding = Schema.Struct({ action: Schema.String, keys: Schema.String })

const Message = UiSchema.TaggedEnum({
  SawTerminals: { terminals: Schema.Array(Terminal) },
  SawPanes: { panes: Schema.Array(Schema.String) },
  SawKeys: { keys: Schema.Array(Binding) },
  Moved: { step: Schema.Number },
  Chose: { index: Schema.Number },
  Entered: {},
  Dismissed: {},
  Routed: { steps: Schema.Array(Step) }
})

const Model = Schema.Struct({
  at: Schema.Number,
  props: Props,
  terminals: Schema.Array(Terminal),
  panes: Schema.Array(Schema.String),
  keys: Schema.Array(Binding),
  launching: Schema.Boolean
})

const initial = Model.make({ at: 0, props: {}, terminals: [], panes: [], keys: [], launching: false })

const NO_WISH = Schema.decodeUnknownSync(Schema.UndefinedOr(Wish))(undefined)

const item = (label = "", command = "", args = {}, wish = NO_WISH) => ({ label, command, args, wish })

const items = (model = initial) => {
  const { tab, target = {} } = model.props
  switch (tab) {
    case "pane": {
      const term = model.terminals.find((t) => t.address === target.terminal)
      const parent = term && term.parent !== "" ? model.terminals.find((t) => t.address === term.parent) : undefined
      const inTab = model.panes.some((pane) => pane === target.pane)
      return [
        ...(inTab
          ? [
            item("Split right", "pane.split", { direction: "right", pane: target.pane }),
            item("Split down", "pane.split", { direction: "down", pane: target.pane }),
            item("Zoom", "pane.zoom", { pane: target.pane })
          ]
          : []),
        ...(term
          ? [
            term.toProgram
              ? item("Use Herdr right-click menu", "terminal.right_click", { terminal: term.address, to: "menu" })
              : item("Send right-clicks to pane", "terminal.right_click", { terminal: term.address, to: "program" })
          ]
          : []),
        ...(term && parent
          ? [item(`Send back to ${parent.name || parent.address}`, "terminal.park", { terminal: term.address })]
          : []),
        ...(inTab ? [item("Close pane", "pane.close", { pane: target.pane })] : [])
      ]
    }
    case "tab":
      return [
        item("Rename", "tab.rename", { id: target.id }),
        item("New tab", "tab.new", { space: target.space }, {
          ...(target.space === undefined ? {} : { space: target.space }),
          ...(target.id === undefined ? {} : { tab: target.id }),
          fallback: "tab"
        }),
        item("Close", "tab.close", { id: target.id })
      ]
    case "space":
      return [
        item("Rename", "space.rename", { id: target.id }),
        item("Close", "space.close", { id: target.id })
      ]
    default:
      return [
        item("New space", "space.new"),
        item("Keybinds", "app.help"),
        item("Theme: graphite", "app.theme", { name: "graphite" }),
        item("Theme: ink", "app.theme", { name: "ink" }),
        item("Theme: moss", "app.theme", { name: "moss" }),
        item("Theme: atom one dark", "app.theme", { name: "atom-one-dark" })
      ]
  }
}

const iconName = (command = "") =>
  command.endsWith(".close")
    ? "x"
    : command.endsWith(".rename")
    ? "square-pen"
    : command.endsWith(".new")
    ? "plus"
    : command === "app.help"
    ? "terminal"
    : command === "app.theme"
    ? "settings"
    : command === "pane.split"
    ? "panel-right"
    : command === "pane.zoom"
    ? "square"
    : "terminal"

const shortcut = (model = initial, command = "", args = {}) => {
  const value = Object.values(args)[0]
  const bound = model.keys.find((b) => b.action === command || b.action === `${command}:${value}`)
  return bound ? bound.keys : ""
}

const separated = (list = items(), i = 0) => {
  const command = list[i]?.command ?? ""
  const previous = list[i - 1]?.command
  return i > 0 && (command.endsWith(".close") || command === "app.help" || (command === "app.theme" && previous !== "app.theme"))
}

const dismiss = (props = initial.props) => (props.overlay === undefined ? [] : [GpuiCommand.closeOverlay(props.overlay)])

const Enter = Command.make("Menu.enter", { args: { wish: Wish } }, ({ wish }) =>
  plan(wish).pipe(
    Effect.match({
      onSuccess: (steps) => Message.Routed({ steps }),
      onFailure: () => Message.Routed({ steps: fallbackSteps(wish) })
    })
  ))

const Menu = Gpui.component({ name: "Menu", props: Props, model: Model, message: Message }).make({
  init: ($) =>
    $.set({ at: 0, props: $.props, terminals: [], panes: [], keys: [], launching: false }).run(GpuiCommand.focus("terminal-menu")),
  update: {
    SawTerminals: ($, { terminals }) => $.evolve({ terminals }),
    SawPanes: ($, { panes }) => $.evolve({ panes }),
    SawKeys: ($, { keys }) => $.evolve({ keys }),
    Moved: ($, { step }) => {
      const count = items($.model).length
      return count === 0 ? $.model : $.evolve({ at: ($.model.at + step + count) % count })
    },
    Chose: ($, { index }) => {
      const chosen = items($.model)[index]
      return chosen === undefined || $.model.launching
        ? $.model
        : chosen.wish === undefined
        ? $.run(...dismiss($.model.props), GpuiCommand.run(chosen.command, chosen.args))
        : $.evolve({ launching: true }).run(Enter.make({ wish: chosen.wish }))
    },
    Entered: ($) => {
      const chosen = items($.model)[$.model.at]
      return chosen === undefined || $.model.launching
        ? $.model
        : chosen.wish === undefined
        ? $.run(...dismiss($.model.props), GpuiCommand.run(chosen.command, chosen.args))
        : $.evolve({ launching: true }).run(Enter.make({ wish: chosen.wish }))
    },
    Dismissed: ($) => $.run(...dismiss($.model.props)),
    Routed: ($, { steps }) => $.run(...dismiss($.model.props), ...toCommands(steps))
  },
  subscriptions: () => [
    HerdrState.watch(
      "terminals",
      (host) =>
        host.terminals().map((t) => ({
          address: String(t.address),
          name: String(t.name ?? ""),
          parent: String(t.parent ?? ""),
          toProgram: t.labels?.["herdr.right-click"] === "program"
        })),
      (terminals) => Message.SawTerminals({ terminals })
    ),
    HerdrState.watch("panes", (host) => host.panes().map((p) => p.pane), (panes) => Message.SawPanes({ panes })),
    HerdrState.watch(
      "keys",
      (host) => host.keys().filter((b) => b.section === "global").map((b) => ({ action: b.action, keys: b.keys })),
      (keys) => Message.SawKeys({ keys })
    )
  ],
  view: (h, model) => {
    const list = items(model)
    return h.col.id("menu")
      .track_focus(Gpui.focusRef("terminal-menu"))
      .w_full()
      .min_h(0)
      .p(5)
      .bg(Gpui.themed((t) => t.popover))
      .text_size(12.8)
      .on("key_down", (e) =>
        e.key === "down"
          ? Message.Moved({ step: 1 })
          : e.key === "up"
          ? Message.Moved({ step: -1 })
          : e.key === "enter"
          ? Message.Entered()
          : e.key === "escape"
          ? Message.Dismissed()
          : undefined, { preventDefault: true })
      .children(
        ...list.map((it, i) => {
          const base = h.row.id(`mi-${i}`)
            .h(31)
            .px(8)
            .gap(9)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(Gpui.themed((t) => t.foreground))
          const row = i === model.at ? base.bg(Gpui.themed((t) => t.selected)) : base
          return h.col.key(`item-${i}`).children(
            separated(list, i) && h.div.mx(7).my(4).h(1).bg(Gpui.themed((t) => t.border)),
            row
              .hover(Gpui.themed((t) => (style) => style.bg(t.hover)))
              .on("click", Message.Chose({ index: i }))
              .children(
                h.svg.src(`mods/workspace-chrome/${iconName(it.command)}.svg`).size(14).flex_none()
                  .text_color(Gpui.themed((t) => t.muted)),
                h.div.flex_1().children(it.label),
                h.div.text_size(11).text_color(Gpui.themed((t) => t.dim)).children(shortcut(model, it.command, it.args))
              )
          )
        })
      )
  }
})

export { Menu }
