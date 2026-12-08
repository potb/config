import {
  Command,
  Component,
  Effect,
  Gpui,
  GpuiCommand,
  Herdr,
  HerdrState,
  Option,
  Schema,
  UiSchema
} from "../lib/effect-gpui.js"
import { toCommands } from "../repo/repo.js"
import { plan, Step, Wish } from "./entry.js"

const KNOWN = "new-menu.agents"
const MACHINES = "new-menu.machines"
const FOCUS = "new-menu"

const Agent = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  tint: Schema.Boolean,
  tile: Schema.NullOr(Schema.String),
  color: Schema.NullOr(Schema.String),
  shell: Schema.Boolean,
  agent: Schema.Boolean,
  run: Schema.Array(Schema.String),
  installed: Schema.Boolean
})

const Known = Schema.Record(Schema.String, Schema.Array(Agent))
const Names = Schema.Array(Schema.String)
const Props = Schema.Struct({
  machine: Schema.optional(Schema.NullOr(Schema.String)),
  overlay: Schema.optional(Schema.String),
  folder: Schema.optional(Schema.String),
  space: Schema.optional(Schema.String)
})
const Space = Schema.Struct({ id: Schema.String, active: Schema.Boolean, machine: Schema.NullOr(Schema.String) })
const Binding = Schema.Struct({ section: Schema.String, keys: Schema.String, action: Schema.String })
const Win = Schema.NullOr(Schema.Struct({ platform: Schema.String }))
const Listing = Schema.Struct({
  machines: Schema.optional(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        temporary: Schema.optional(Schema.Boolean),
        state: Schema.optional(Schema.String)
      })
    )
  )
})

const Message = UiSchema.TaggedEnum({
  LoadedMachines: { machines: Names },
  LoadedAgents: { machine: Schema.NullOr(Schema.String), agents: Schema.Array(Agent) },
  FailedAgents: { machine: Schema.NullOr(Schema.String) },
  SpacesChanged: { spaces: Schema.Array(Space) },
  KeysChanged: { keys: Schema.Array(Binding) },
  WindowChanged: { window: Win },
  Picked: { machine: Schema.NullOr(Schema.String) },
  Launch: { name: Schema.optional(Schema.String), argv: Schema.optional(Schema.Array(Schema.String)) },
  Routed: { steps: Schema.Array(Step) }
})

const Model = Schema.Struct({
  machine: Schema.NullOr(Schema.String),
  machines: Names,
  agents: Schema.Array(Agent),
  failed: Schema.Boolean,
  props: Props,
  spaces: Schema.Array(Space),
  keys: Schema.Array(Binding),
  window: Win,
  launching: Schema.Boolean
})

const plainSpaces = Effect.map(Herdr.spaces, (spaces) =>
  spaces.map((space) => ({ id: space.id, active: space.active, machine: space.machine })))

const plainWindow = Effect.map(Herdr.window, (window) => (window ? { platform: window.platform } : null))

const storedNames = Effect.map(Herdr.shared(MACHINES), (value) => Schema.decodeUnknownOption(Names)(value))

const storedKnown = Effect.map(Herdr.shared(KNOWN), (value) => Schema.decodeUnknownOption(Known)(value))

const nothingKnown = Schema.decodeUnknownSync(Known)({})

const seed = Effect.gen(function*() {
  return {
    spaces: yield* plainSpaces,
    keys: yield* Herdr.keys,
    window: yield* plainWindow,
    machines: Option.getOrElse(yield* storedNames, () => []),
    known: Option.getOrElse(yield* storedKnown, () => nothingKnown)
  }
})

const startup = () => Effect.runSync(seed.pipe(Effect.provide(Gpui.hostLayer)))

const cachedAgents = (machine = "") =>
  Effect.runSync(
    storedKnown.pipe(
      Effect.map((known) => Option.getOrElse(known, () => nothingKnown)[machine] ?? []),
      Effect.provide(Gpui.hostLayer)
    )
  )

const LoadMachines = Command.make("LoadMachines", {}, () =>
  Effect.gen(function*() {
    const result = yield* Herdr.hc(["machine", "ls", "--json"])
    if (result.code !== 0) return Component.noop
    const listing = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Listing))(result.stdout)
    const machines = (listing.machines ?? []).filter((m) => !m.temporary && m.state === "connected").map((m) => m.name)
    yield* Herdr.setShared(MACHINES, machines)
    return Message.LoadedMachines({ machines })
  }).pipe(Effect.match({ onSuccess: (message) => message, onFailure: () => Component.noop })))

const LoadAgents = Command.make("LoadAgents", { args: { machine: Schema.NullOr(Schema.String) } }, ({ machine }) =>
  Effect.gen(function*() {
    const found = yield* Herdr.knownAgents({ on: machine })
    const known = Option.getOrElse(yield* storedKnown, () => nothingKnown)
    yield* Herdr.setShared(KNOWN, { ...known, [machine ?? ""]: found })
    return Message.LoadedAgents({ machine, agents: found })
  }).pipe(Effect.match({ onSuccess: (message) => message, onFailure: () => Message.FailedAgents({ machine }) })))

const Enter = Command.make("Enter", { args: { wish: Wish } }, ({ wish }) =>
  plan(wish).pipe(Effect.map((steps) => Message.Routed({ steps }))))

const NewMenu = Gpui.component({ name: "NewMenu", props: Props, model: Model, message: Message }).make({
  init: ($) => {
    const boot = startup()
    const given = $.props.machine
    const machine = given === undefined ? boot.spaces.find((s) => s.active)?.machine ?? null : given || null
    return $.set({
      machine,
      machines: boot.machines,
      agents: boot.known[machine ?? ""] ?? [],
      failed: false,
      props: $.props,
      spaces: boot.spaces,
      keys: boot.keys,
      window: boot.window,
      launching: false
    }).run(GpuiCommand.focus(FOCUS), LoadMachines.make({}), LoadAgents.make({ machine }))
  },
  update: {
    LoadedMachines: ($, { machines }) => $.evolve({ machines }),
    LoadedAgents: ($, { agents, machine }) =>
      machine === $.model.machine ? $.evolve({ agents, failed: false }) : $.model,
    FailedAgents: ($, { machine }) => machine === $.model.machine ? $.evolve({ failed: true }) : $.model,
    SpacesChanged: ($, { spaces }) => $.evolve({ spaces }),
    KeysChanged: ($, { keys }) => $.evolve({ keys }),
    WindowChanged: ($, { window }) => $.evolve({ window }),
    Picked: ($, { machine }) =>
      machine === $.model.machine
        ? $.model
        : $.evolve({ machine, agents: cachedAgents(machine ?? ""), failed: false }).run(LoadAgents.make({ machine })),
    Launch: ($, { argv, name }) =>
      $.model.launching
        ? $.model
        : $.evolve({ launching: true }).run(
          Enter.make({
            wish: {
              machine: $.model.machine,
              ...($.model.props.folder === undefined ? {} : { folder: $.model.props.folder }),
              ...($.model.props.space === undefined ? {} : { space: $.model.props.space }),
              ...(name === undefined ? {} : { name }),
              ...(argv === undefined ? {} : { argv }),
              fallback: "menu"
            }
          })
        ),
    Routed: ($, { steps }) => {
      const overlay = $.model.props.overlay
      const commands = toCommands(steps)
      return overlay === undefined ? $.run(...commands) : $.run(GpuiCommand.closeOverlay(overlay), ...commands)
    }
  },
  subscriptions: () => [
    HerdrState.watch(
      "spaces",
      (host) => host.spaces().map((s) => ({ id: s.id, active: s.active, machine: s.machine })),
      (spaces) => Message.SpacesChanged({ spaces })
    ),
    HerdrState.keys((keys) => Message.KeysChanged({ keys })),
    HerdrState.watch(
      "window",
      (host) => {
        const window = host.window()
        return window ? { platform: window.platform } : null
      },
      (window) => Message.WindowChanged({ window })
    )
  ],
  view: (h, model) => {
    const installed = model.agents.filter((a) => a.installed)
    const all = [null, ...model.machines.filter(Boolean)]
    const foreground = Gpui.themed((t) => t.foreground)
    const dim = Gpui.themed((t) => t.dim)

    const shortcut = (name = "") => {
      const k = model.keys.find((b) => b.section === "global" && b.action === name)
      if (!k?.keys.trim()) return ""
      const mac = model.window?.platform === "macos"
      const names = new Map(
        mac
          ? [["ctrl", "⌃"], ["alt", "⌥"], ["shift", "⇧"], ["cmd", "⌘"], ["fn", "fn"]]
          : [["ctrl", "Ctrl"], ["alt", "Alt"], ["shift", "Shift"], ["cmd", "Super"], ["fn", "Fn"]]
      )
      const alias = new Map([["secondary", mac ? "cmd" : "ctrl"], ["super", "cmd"], ["win", "cmd"]])
      return k.keys.trim().split(/\s+/).map((stroke) => {
        const parts = stroke.split("-")
        let key = parts.pop() ?? ""
        if (key === "") {
          key = "-"
          parts.pop()
        }
        const held = new Set(parts.map((m) => alias.get(m.toLowerCase()) ?? m.toLowerCase()))
        if (/^[A-Z]$/.test(key)) held.add("shift")
        const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase()
        return [...[...names].filter(([m]) => held.has(m)).map(([, symbol]) => symbol), label].join(mac ? "" : "+")
      }).join(" ")
    }

    const row = (id = "", launch = Message.Launch({})) =>
      h.row.key(id).id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
        .text_color(foreground)
        .hover(Gpui.themed((t) => (s) => s.bg(t.selected)))
        .on("click", launch)

    const chooser = all.length < 2 ? false : h.row.px(5).pt(2).pb(6).gap(4).flex_none().children(...all.map((m) => {
      const on = (model.machine ?? null) === m
      const id = `on-${m ?? "local"}`
      return h.row.key(id).id(id).h(24).px(8).gap(6).rounded(6).items_center().cursor_pointer()
        .text_size(11.5)
        .bg(Gpui.themed((t) => on ? t.selected : t.popover))
        .text_color(Gpui.themed((t) => on ? t.foreground : t.muted))
        .hover(Gpui.themed((t) => (s) => s.bg(t.hover).text_color(t.foreground)))
        .on("click", Message.Picked({ machine: m }))
        .children(
          h.svg.src(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(12).flex_none(),
          m ?? "This Mac"
        )
    }))

    const placeholder = model.failed
      ? "Could not load agents"
      : model.agents.length
      ? "No agent installed there"
      : "Checking installed agents…"

    return h.col.min_h(0).w_full().h(Math.min(527, 76 + (chooser ? 32 : 0) + Math.max(1, installed.length) * 31))
      .bg(Gpui.themed((t) => t.popover)).p(5).text_size(12.8)
      .id("new-menu").track_focus(Gpui.focusRef(FOCUS))
      .on("key_down", (e) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return undefined
        if (e.key === "tab" && all.length > 1) {
          const i = all.indexOf(model.machine ?? null)
          return Message.Picked({ machine: all[(i + (e.modifiers.shift ? all.length - 1 : 1)) % all.length] ?? null })
        }
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : undefined
        return agent ? Message.Launch({ name: agent.name, argv: agent.run }) : undefined
      })
      .children(
        chooser,
        row("terminal").children(
          h.svg.src("icons/shell.svg").size(14),
          h.div.flex_1().children("Terminal"),
          h.div.text_size(11).text_color(dim).children(shortcut("potb.new-tab"))
        ),
        h.div.px(9).pt(8).pb(4).text_size(11).text_color(dim)
          .children(model.machine ? `Start an agent on ${model.machine}` : "Start an agent"),
        h.col.flex_1().min_h(0).overflow_y_scrollbar().children(
          ...installed.map((a, i) =>
            row(a.key, Message.Launch({ name: a.name, argv: a.run })).children(
              !a.icon
                ? h.div.size(14)
                : a.tint
                ? h.svg.src(a.icon).size(14).text_color(foreground)
                : h.image.src(a.icon).size(14),
              h.div.flex_1().children(a.name),
              h.div.text_size(11).text_color(dim).children(i < 9 ? String(i + 1) : "")
            )
          ),
          installed.length === 0 && h.div.px(9).py(6).text_color(dim).children(placeholder)
        )
      )
  }
})

export { NewMenu }
