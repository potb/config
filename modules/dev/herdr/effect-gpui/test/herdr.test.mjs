import assert from "node:assert/strict"
import { scrollHandles } from "gpui-base"
import { byId, click, mountView, sleep, textOf, until } from "./support.mjs"

const { Cause, Effect, Exit, Gpui, GpuiCommand, Herdr, Layer, Schema, UiSchema } = await (await import("./support.mjs"))
  .loadBundle()

const makeFake = () => {
  const log = []
  const state = {
    checking: false,
    props: { label: "fake" },
    shared: new Map([["k", 1]]),
    spaces: [{ id: "s1" }],
    panes: [{ pane: "p1" }],
    terminals: [{ id: "t1", selection: null }],
    agents: [{ address: "a1" }],
    focused: { space: "s1", tab: "t", pane: "p1" },
    machines: [{ name: null, layout: "ready" }],
    layout: { name: "fake" },
    layoutOptions: { wide: true },
    window: { platform: "linux", active: true },
    settings: { a: 1 },
    keys: [{ section: "s", keys: "k", action: "a" }],
    theme: { muted: "#111111" },
    updates: { checking: false }
  }
  const store = new Map()
  const record = (name, result) => (...args) => {
    log.push([name, ...args])
    return result
  }
  const host = {
    run: record("run", null),
    exec: async (...args) => {
      log.push(["exec", ...args])
      return { code: 0, stdout: "out", stderr: "" }
    },
    home: () => "/fake/home",
    checking: () => state.checking,
    props: () => state.props,
    hc: async (args) => {
      log.push(["hc", args])
      return { code: 0, stdout: "{}", stderr: "" }
    },
    readTextFile: async (...args) => {
      log.push(["readTextFile", ...args])
      return "text"
    },
    notify: record("notify", "n1"),
    openOverlay: record("openOverlay", "o1"),
    closeOverlay: record("closeOverlay", null),
    shared: (key) => state.shared.get(key),
    setShared: (key, value) => {
      log.push(["setShared", key, value])
      state.shared.set(key, value)
      return null
    },
    setAgentOrder: record("setAgentOrder", undefined),
    knownAgents: async (...args) => {
      log.push(["knownAgents", ...args])
      return [{ key: "claude" }]
    },
    watchFolder: (path) => {
      log.push(["watchFolder", path])
      const watch = Promise.resolve(["a.json"])
      watch.cancel = () => log.push(["cancel", path])
      return watch
    },
    storageGet: (key) => store.get(key) ?? null,
    storageSet: (key, value) => {
      if (value === null) store.delete(key)
      else store.set(key, value)
    },
    spaces: () => state.spaces,
    panes: () => state.panes,
    terminals: () => state.terminals,
    agents: () => state.agents,
    focused: () => state.focused,
    machines: () => state.machines,
    layout: () => state.layout,
    layoutOptions: () => state.layoutOptions,
    window: () => state.window,
    settings: () => state.settings,
    keys: () => state.keys,
    theme: () => state.theme,
    updates: () => state.updates
  }
  return { host, log, state, store, layer: Layer.succeed(Gpui.Host, host) }
}

const fake = makeFake()
const sync = (effect) => Effect.runSync(effect.pipe(Effect.provide(fake.layer)))
const promise = (effect) => Effect.runPromise(effect.pipe(Effect.provide(fake.layer)))

for (const name of ["spaces", "panes", "terminals", "agents", "focused", "machines", "layout", "layoutOptions", "window", "settings", "keys", "theme", "updates", "props"]) {
  assert.equal(sync(Herdr[name]), fake.state[name], `Herdr.${name} reads the host`)
}
assert.equal(sync(Herdr.checking), false)
assert.equal(sync(Herdr.home), "/fake/home")
assert.equal(sync(Herdr.shared("k")), 1)
assert.equal(sync(Herdr.storageGet("missing")), null)
sync(Herdr.storageSet("x", "1"))
assert.equal(sync(Herdr.storageGet("x")), "1")

assert.equal(sync(Herdr.notify({ title: "hi" })), "n1")
assert.equal(sync(Herdr.openOverlay({ mod: "m" })), "o1")
sync(Herdr.closeOverlay("o1"))
sync(Herdr.setShared("k", 2))
sync(Herdr.setAgentOrder(["a1"]))
sync(Herdr.run("pane.focus", { pane: "p1" }))
assert.deepEqual((await promise(Herdr.hc(["machine", "ls"]))).stdout, "{}")
assert.equal(await promise(Herdr.readTextFile("/x", { on: null })), "text")
assert.deepEqual(await promise(Herdr.knownAgents()), [{ key: "claude" }])
assert.deepEqual(await promise(Herdr.watchFolder("/w")), ["a.json"])
assert.deepEqual(fake.log, [
  ["notify", { title: "hi" }],
  ["openOverlay", { mod: "m" }],
  ["closeOverlay", "o1"],
  ["setShared", "k", 2],
  ["setAgentOrder", ["a1"]],
  ["run", "pane.focus", { pane: "p1" }],
  ["hc", ["machine", "ls"]],
  ["readTextFile", "/x", { on: null }],
  ["knownAgents", undefined],
  ["watchFolder", "/w"]
])

const pending = makeFake()
let cancelled = 0
pending.host.watchFolder = () => {
  const watch = new Promise(() => {})
  watch.cancel = () => cancelled++
  return watch
}
const watching = Effect.runFork(Herdr.watchFolder("/w").pipe(Effect.provide(pending.layer)))
await sleep(5)
assert.equal(cancelled, 0)
watching.interruptUnsafe()
await until(() => cancelled === 1, "an interrupted watchFolder to cancel its watch")

const broken = makeFake()
for (const name of ["run", "notify", "openOverlay", "closeOverlay", "setShared", "setAgentOrder"]) {
  broken.host[name] = () => {
    throw new Error(`${name} broke`)
  }
}
for (const name of ["hc", "readTextFile", "knownAgents"]) broken.host[name] = () => Promise.reject(new Error(`${name} broke`))
const failing = [
  ["run", Herdr.run("x")],
  ["notify", Herdr.notify({ title: "t" })],
  ["openOverlay", Herdr.openOverlay({ mod: "m" })],
  ["closeOverlay", Herdr.closeOverlay("o")],
  ["setShared", Herdr.setShared("k", 1)],
  ["setAgentOrder", Herdr.setAgentOrder([])],
  ["hc", Herdr.hc(["x"])],
  ["readTextFile", Herdr.readTextFile("/x")],
  ["knownAgents", Herdr.knownAgents()]
]
for (const [name, effect] of failing) {
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provide(Layer.succeed(Gpui.Host, broken.host))))
  assert.ok(Exit.isFailure(exit), `${name} fails`)
  const error = Cause.squash(exit.cause)
  assert.equal(error._tag, "HerdrError", `${name} fails with HerdrError`)
  assert.equal(error.message, `${name} broke`)
  assert.match(error.operation, new RegExp(`^${name}`))
}

const Message = UiSchema.TaggedEnum({ Go: {}, Handle: {}, Mixed: {}, Sequenced: {}, Later: {}, Now: {}, Fired: {} })
const commands = makeFake()
const Commanding = Gpui.component({
  name: "Commanding",
  model: Schema.Struct({ fired: Schema.Number }),
  message: Message
}).make({
  init: () => ({ fired: 0 }),
  update: {
    Go: ($) =>
      $.run(
        GpuiCommand.closeOverlay("o9"),
        GpuiCommand.run("pane.focus", { pane: "p1" }),
        GpuiCommand.notify({ title: "done" }),
        GpuiCommand.setShared("sel", "a1"),
        GpuiCommand.setAgentOrder(["a2", "a1"]),
        GpuiCommand.openOverlay({ mod: "menu" })
      ),
    Handle: ($) =>
      $.run(
        GpuiCommand.focus("search"),
        GpuiCommand.scrollToItem("list", 3),
        GpuiCommand.scrollToItem("list", 5, "center"),
        GpuiCommand.copy("copied"),
        GpuiCommand.openUrl("https://example.com")
      ),
    Mixed: ($) =>
      $.run(GpuiCommand.copy("first"), GpuiCommand.run("second"), GpuiCommand.focus("search"), GpuiCommand.closeOverlay("third")),
    Sequenced: ($) =>
      $.run(
        GpuiCommand.sequence(
          GpuiCommand.copy("first"),
          GpuiCommand.run("second"),
          GpuiCommand.focus("search"),
          GpuiCommand.closeOverlay("third")
        )
      ),
    Later: ($) => $.run(GpuiCommand.after("20 millis", Message.Fired())),
    Now: ($) => $.run(GpuiCommand.after(0, Message.Fired())),
    Fired: ($) => $.evolve({ fired: $.model.fired + 1 })
  },
  view: (h, model) =>
    h.col.children(
      h.div.id("go").on("click", Message.Go()).track_focus(Gpui.focusRef("search")).children(`fired ${model.fired}`),
      h.div.id("handle").on("click", Message.Handle()).children("handle"),
      h.div.id("mixed").on("click", Message.Mixed()).children("mixed"),
      h.div.id("sequenced").on("click", Message.Sequenced()).children("sequenced"),
      h.div.id("later").on("click", Message.Later()).children("later"),
      h.div.id("now").on("click", Message.Now()).children("now")
    )
})

const mounted = await mountView(Gpui.view(Commanding, { layer: commands.layer, focus: ["search"], scroll: ["list"] }))
const list = scrollHandles.at(-1)
const render = () => mounted.view.render(mounted.cx)
click(byId(render(), "go"))
await until(() => commands.log.length === 6, "the six host Commands")
assert.deepEqual(commands.log.map(([name]) => name), [
  "closeOverlay",
  "run",
  "notify",
  "setShared",
  "setAgentOrder",
  "openOverlay"
], "the Commands of one update run in the order they were issued")
assert.deepEqual(commands.log[1], ["run", "pane.focus", { pane: "p1" }])
assert.deepEqual(commands.log[3], ["setShared", "sel", "a1"])

click(byId(render(), "handle"))
await until(() => mounted.cx.opened.length === 1, "the handle Commands")
assert.equal(mounted.cx.focusHandles[0].focused, 1)
assert.deepEqual(list.scrolled, [[3], [5, "center"]])
assert.deepEqual(mounted.cx.clipboard, ["copied"])
assert.deepEqual(mounted.cx.opened, ["https://example.com"])

commands.log.length = 0
mounted.cx.write_to_clipboard = (text) => commands.log.push(["copy", text])
mounted.cx.focusHandles[0].focus = () => commands.log.push(["focus"])
click(byId(render(), "mixed"))
await until(() => commands.log.length === 4, "the mixed Commands")
assert.notDeepEqual(
  commands.log.map(([name]) => name),
  ["copy", "run", "focus", "closeOverlay"],
  "handle Commands wait for the view's task, so host Commands of the same update can pass them"
)
commands.log.length = 0
click(byId(render(), "sequenced"))
await until(() => commands.log.length === 4, "the sequenced Commands")
assert.deepEqual(commands.log.map(([name]) => name), ["copy", "run", "focus", "closeOverlay"], "sequence keeps the order")

const fired = () => /fired (\d+)/.exec(textOf(render()))?.[1]
click(byId(render(), "later"))
await sleep(5)
assert.equal(fired(), "0", "after waits for its duration")
await until(() => fired() === "1", "after to fire")
await sleep(60)
assert.equal(fired(), "1", "after fires once")
click(byId(render(), "now"))
await until(() => fired() === "2", "a zero-delay after to fire")
await sleep(30)
assert.equal(fired(), "2")
mounted.view.close(mounted.cx)
console.log("herdr: every Host method as an Effect, HerdrError, ordered GpuiCommands, handles and after passed")
