import { Command, Effect, Gpui, GpuiCommand, Herdr, HerdrState, Option, Schema, UiSchema } from "../lib/effect-gpui.js"
import { DEFAULT_COLOR, formatShortcut, icon, markFill, PALETTE, PaletteToken, place, SpaceColors } from "./common.js"

export const Props = Schema.Struct({
  menu: Schema.Literal("space"),
  space: Schema.optional(Schema.String),
  overlay: Schema.optional(Schema.String)
})

const GitKind = Schema.Literals(["main", "linked"])

const SpaceRow = Schema.Struct({
  id: Schema.String,
  active: Schema.Boolean,
  machine: Schema.NullOr(Schema.String)
})

const Binding = Schema.Struct({ action: Schema.String, keys: Schema.String })

export const Message = UiSchema.TaggedEnum({
  Probed: { git: Schema.NullOr(GitKind) },
  SawSpaces: { spaces: Schema.Array(SpaceRow) },
  SawKeys: { bindings: Schema.Array(Binding) },
  SawWindow: { mac: Schema.Boolean },
  SawColors: { assigned: SpaceColors.schema },
  Keyed: { key: Schema.String },
  Chose: { index: Schema.Number },
  Picked: { token: PaletteToken }
})

const Model = Schema.Struct({
  props: Props,
  at: Schema.Number,
  colorAt: Schema.Number,
  colors: Schema.Boolean,
  git: Schema.NullOr(GitKind),
  spaces: Schema.Array(SpaceRow),
  bindings: Schema.Array(Binding),
  mac: Schema.Boolean,
  assigned: SpaceColors.schema
})

const Go = UiSchema.TaggedEnum({
  Run: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) },
  Worktree: { action: Schema.Literals(["new", "open", "remove"]) },
  Colors: {}
})

const NO_GO = Schema.decodeUnknownSync(Go)({ _tag: "Colors" })

const initial = Model.make({
  props: { menu: "space" },
  at: 0,
  colorAt: -1,
  colors: false,
  git: null,
  spaces: [],
  bindings: [],
  mac: false,
  assigned: {}
})

const entry = (label = "", glyph = "", go = NO_GO, extra = {}) => ({
  label,
  glyph,
  hint: "",
  checked: false,
  separated: false,
  ...extra,
  go
})

const shortcut = (model = initial, name = "", id = "") =>
  formatShortcut(model.bindings.find((b) => b.action === name || b.action === `${name}:${id}`)?.keys, model.mac)

const spaceItems = (model = initial) => {
  const id = model.props.space ?? ""
  const command = (label = "", glyph = "", name = "", extra = {}) =>
    entry(label, glyph, Go.Run({ name, args: { id } }), { hint: shortcut(model, name, id), ...extra })
  const worktree = (label = "", go = NO_GO) => entry(label, "git-branch", go)
  return [
    command("Rename", "square-pen", "space.rename"),
    ...(model.git
      ? [
        worktree("New worktree", Go.Worktree({ action: "new" })),
        worktree("Open worktree", Go.Worktree({ action: "open" }))
      ]
      : []),
    ...(model.git === "linked" ? [worktree("Remove worktree", Go.Worktree({ action: "remove" }))] : []),
    entry("Color", "circle-check", Go.Colors()),
    command("Close", "x", "space.close", { separated: true })
  ]
}

const items = (model = initial) => spaceItems(model)

const closing = (model = initial, command = GpuiCommand.run("", {})) =>
  model.props.overlay === undefined ? command : GpuiCommand.sequence(GpuiCommand.closeOverlay(model.props.overlay), command)

const dismissal = (model = initial) => (model.props.overlay === undefined ? [] : [GpuiCommand.closeOverlay(model.props.overlay)])

const activation = (model = initial, index = 0) => {
  const item = items(model)[index]
  if (item === undefined) return { toggle: false, commands: [] }
  return Go.match(item.go, {
    Colors: () => ({ toggle: true, commands: [] }),
    Run: ({ name, args }) => ({ toggle: false, commands: [closing(model, GpuiCommand.run(name, args))] }),
    Worktree: ({ action }) => ({
      toggle: false,
      commands: [
        closing(
          model,
          GpuiCommand.openOverlay({
            mod: "worktree",
            kind: "dialog",
            ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }),
            props: { space: model.props.space, action }
          })
        )
      ]
    })
  })
}

const NO_TOKEN = Schema.decodeUnknownSync(PaletteToken)(DEFAULT_COLOR)

const coloring = (model = initial, token = NO_TOKEN) => {
  const id = model.props.space ?? ""
  return model.spaces.some((s) => s.id === id)
    ? [closing(model, GpuiCommand.setShared(SpaceColors.key, { ...model.assigned, [id]: token }))]
    : dismissal(model)
}

const ProbeGit = Command.make("ProbeGit", { args: { space: Schema.String } }, ({ space }) =>
  Effect.gen(function*() {
    const found = (yield* Herdr.spaces).find((s) => s.id === space)
    const cwd = found && place(found, yield* Herdr.panes)
    if (!found || !cwd) return null
    const options = { cwd, on: found.machine }
    const [top, common] = yield* Effect.all([
      Herdr.exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], options),
      Herdr.exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], options)
    ])
    if (top.code !== 0 || common.code !== 0) return null
    return common.stdout.replace(/\n$/, "") === `${top.stdout.replace(/\n$/, "")}/.git` ? "main" : "linked"
  }).pipe(
    Effect.match({
      onSuccess: (git) => Message.Probed({ git }),
      onFailure: () => Message.Probed({ git: null })
    })
  ))

const wrapped = (at = 0, step = 0, count = 1) => (at + step + count) % count

export const PopupMenu = Gpui.component({ name: "PopupMenu", props: Props, model: Model, message: Message }).make({
  init: ($) =>
    $.set({ ...initial, props: $.props }).run(
      GpuiCommand.focus("sidebar-menu"),
      ProbeGit.make({ space: $.props.space ?? "" })
    ),
  update: {
    Probed: ($, { git }) => $.evolve({ git }),
    SawSpaces: ($, { spaces }) => $.evolve({ spaces }),
    SawKeys: ($, { bindings }) => $.evolve({ bindings }),
    SawWindow: ($, { mac }) => $.evolve({ mac }),
    SawColors: ($, { assigned }) => $.evolve({ assigned }),
    Chose: ($, { index }) => {
      const { toggle, commands } = activation($.model, index)
      return toggle
        ? $.evolve({ at: index, colors: !$.model.colors, colorAt: -1 })
        : $.evolve({ at: index }).run(...commands)
    },
    Picked: ($, { token }) => $.run(...coloring($.model, token)),
    Keyed: ($, { key }) => {
      const model = $.model
      const count = items(model).length
      if (count === 0) return model
      switch (key) {
        case "escape":
          return model.colors ? $.evolve({ colors: false, colorAt: -1 }) : $.run(...dismissal(model))
        case "up":
        case "down": {
          const at = wrapped(model.at, key === "down" ? 1 : -1, count)
          return $.evolve({ at, colorAt: -1 })
        }
        case "left":
        case "right":
          return $.evolve({
            colorAt: model.colorAt < 0
              ? key === "right" ? 0 : PALETTE.length - 1
              : wrapped(model.colorAt, key === "right" ? 1 : -1, PALETTE.length)
          })
        case "enter": {
          const token = PALETTE[model.colorAt]?.token
          if (model.colors && token !== undefined) return $.run(...coloring(model, token))
          const { toggle, commands } = activation(model, model.at)
          return toggle
            ? $.evolve({ colors: !model.colors, colorAt: -1 })
            : $.run(...commands)
        }
        default:
          return model
      }
    }
  },
  subscriptions: () => [
    HerdrState.watch(
      "spaces",
      (host) => host.spaces().map((s) => ({ id: s.id, active: s.active, machine: s.machine ?? null })),
      (spaces) => Message.SawSpaces({ spaces })
    ),
    HerdrState.watch(
      "keys",
      (host) => host.keys().filter((b) => b.section === "global").map((b) => ({ action: b.action, keys: b.keys })),
      (bindings) => Message.SawKeys({ bindings })
    ),
    HerdrState.watch("window", (host) => host.window()?.platform === "macos", (mac) => Message.SawWindow({ mac })),
    HerdrState.shared(SpaceColors.key, (value) =>
      Message.SawColors({
        assigned: Option.getOrElse(Schema.decodeUnknownOption(SpaceColors.schema)(value), () => ({}))
      }))
  ],
  view: (h, model) => {
    const list = items(model)
    const selected = model.assigned[model.props.space ?? ""] ?? DEFAULT_COLOR
    const root = h.col.id("sheet-side-menu")
      .track_focus(Gpui.focusRef("sidebar-menu"))
      .w_full()
      .min_h(0)
      .p(5)
      .bg(Gpui.themed((t) => t.popover))
      .text_size(12.8)
      .on("key_down", (e) =>
        e.key === "escape" || e.key === "up" || e.key === "down" || e.key === "enter" ||
          (model.colors && (e.key === "left" || e.key === "right"))
          ? Message.Keyed({ key: e.key })
          : undefined, { preventDefault: true })
    return root.children(
      ...list.map((item, i) => {
        const colorRow = item.go._tag === "Colors"
        const base = h.row.id(`menu-item-${i}`)
          .h(31)
          .px(8)
          .gap(9)
          .rounded(7)
          .items_center()
          .flex_none()
          .text_color(Gpui.themed((t) => t.foreground))
        const row = i === model.at ? base.bg(Gpui.themed((t) => t.selected)) : base
        return h.col.key(`item-${i}`).flex_none().children(
          item.separated && h.div.mx(7).my(4).h(1).bg(Gpui.themed((t) => t.border)),
          row
            .hover(Gpui.themed((t) => (style) => style.bg(t.hover)))
            .cursor_pointer()
            .on("click", Message.Chose({ index: i }))
            .children(
              icon(item.glyph, 14).text_color(Gpui.themed((t) => t.muted)),
              h.div.flex_1().truncate().children(item.label),
              item.hint && h.div.flex_none().text_size(11).text_color(Gpui.themed((t) => t.dim)).children(item.hint),
              item.checked && icon("check", 14),
              colorRow && icon(`chevron-${model.colors ? "down" : "right"}`, 11).text_color(Gpui.themed((t) => t.dim))
            ),
          colorRow && model.colors &&
            h.row.h(33).px(6).gap(3).items_center().children(
              ...PALETTE.map(({ token, name }, j) => {
                const swatch = h.row.key(`swatch-${token}`).id(`swatch-${token}`)
                  .size(28)
                  .items_center()
                  .justify_center()
                  .rounded(5)
                  .tooltip(name)
                  .cursor_pointer()
                const cell = j === model.colorAt ? swatch.bg(Gpui.themed((t) => t.selected)) : swatch
                return cell
                  .hover(Gpui.themed((t) => (style) => style.bg(t.hover)))
                  .on("click", Message.Picked({ token }))
                  .children(
                    h.row.size(16).items_center().justify_center().rounded(4).bg(markFill(token)).children(
                      token === selected && icon("check", 11).text_color(Gpui.themed((t) => t.chrome))
                    )
                  )
              })
            )
        )
      })
    )
  }
})
