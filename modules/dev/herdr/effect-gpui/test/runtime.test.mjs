import assert from "node:assert/strict"
import { calls, results, state } from "herdr"
import { scrollHandles } from "gpui-base"
import { byId, click, fakeContext, mountView, settle, sleep, textOf, until } from "./support.mjs"

const { Command, Effect, Gpui, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs"))
  .loadBundle()

const Shown = UiSchema.TaggedEnum({ Noop: {} })
const showProps = (name) =>
  Gpui.component({
    name,
    props: Schema.Struct({ label: Schema.optional(Schema.String) }),
    model: Schema.Struct({}),
    message: Shown
  }).make({
    init: () => ({}),
    update: { Noop: ($) => $.model },
    view: (h) => h.div.children(`${name}:${h.props.label ?? "none"}`)
  })
const Labelled = showProps("Labelled")
const Other = showProps("Other")

const render = (mounted) => textOf(mounted.view.render(mounted.cx))

state.props = { label: "from-herdr" }
const fromHerdr = new (Gpui.view(Labelled))(undefined)
const herdrCx = fakeContext()
fromHerdr.init(undefined, herdrCx)
await until(() => herdrCx.notifications > 0, "the herdr-props mount")
assert.equal(render({ view: fromHerdr, cx: herdrCx }), "Labelled:from-herdr", "an undefined init falls back to herdr.props()")
fromHerdr.close(herdrCx)

const fromInit = await mountView(Gpui.view(Labelled), { label: "from-init" })
assert.equal(render(fromInit), "Labelled:from-init", "init props win over herdr.props()")
fromInit.view.close(fromInit.cx)

const fromOptions = await mountView(Gpui.view(Labelled, { props: { label: "from-options" } }), { label: "from-init" })
assert.equal(render(fromOptions), "Labelled:from-options", "options.props win over everything")
fromOptions.view.close(fromOptions.cx)

state.props = null
const empty = new (Gpui.view(Labelled))(undefined)
const emptyCx = fakeContext()
empty.init(undefined, emptyCx)
await until(() => emptyCx.notifications > 0, "the empty-props mount")
assert.equal(render({ view: empty, cx: emptyCx }), "Labelled:none", "no props at all mount with {}")
empty.close(emptyCx)

let picks = 0
const ByKind = Gpui.viewBy((props) => {
  picks++
  return props.label === "other" ? Other : Labelled
})
const pickedOther = await mountView(ByKind, { label: "other" })
assert.equal(render(pickedOther), "Other:other")
const pickedLabelled = await mountView(ByKind, { label: "x" })
assert.equal(render(pickedLabelled), "Labelled:x")
render(pickedLabelled)
assert.equal(picks, 2, "viewBy picks the component once per init")
pickedOther.view.close(pickedOther.cx)
pickedLabelled.view.close(pickedLabelled.cx)

const source = { value: 1, reads: 0, broken: false }
const Read = UiSchema.TaggedEnum({ Read: { value: Schema.Number } })
const Reader = Gpui.component({
  name: "Reader",
  model: Schema.Struct({ value: Schema.Number, received: Schema.Number }),
  message: Read
}).make({
  init: () => ({ value: 0, received: 0 }),
  update: { Read: ($, message) => $.evolve({ value: message.value, received: $.model.received + 1 }) },
  subscriptions: () => [
    Subscription.make(
      "source",
      Gpui.read(() => {
        source.reads++
        if (source.broken) throw new Error("not ready")
        return { value: source.value }
      }).pipe(Stream.map((read) => Read.Read({ value: read.value })))
    )
  ],
  view: (h, model) => h.div.children(`value ${model.value} received ${model.received}`)
})

const reader = await mountView(Gpui.view(Reader))
await until(() => render(reader) === "value 1 received 1", "the read to run once at registration")
const readsAfterRegistration = source.reads
render(reader)
assert.ok(source.reads > readsAfterRegistration, "render runs every registered read")
await settle(reader.view, reader.cx)
await sleep(30)
assert.equal(render(reader), "value 1 received 1", "an unchanged read emits nothing")

source.value = 2
const renders = await settle(reader.view, reader.cx)
assert.equal(render(reader), "value 2 received 2", "a changed read reaches the model")
assert.ok(renders <= 4, `one host change converges in a bounded number of renders, took ${renders}`)

source.broken = true
await settle(reader.view, reader.cx)
assert.equal(render(reader), "value 2 received 2", "a read that throws yields no value")
source.broken = false
source.value = 3
await settle(reader.view, reader.cx)
assert.equal(render(reader), "value 3 received 3")
reader.view.close(reader.cx)

const Handled = UiSchema.TaggedEnum({ Go: {}, Done: {} })
const Act = Command.make("Act", {}, () =>
  Effect.gen(function*() {
    const handles = yield* Gpui.Handles
    yield* handles.focus("search")
    yield* handles.scrollToItem("list", 4, "center")
    yield* handles.writeClipboard("copied")
    yield* handles.openUrl("https://example.com")
    return Handled.Done()
  }))
const Acting = Gpui.component({
  name: "Acting",
  model: Schema.Struct({ done: Schema.Boolean }),
  message: Handled
}).make({
  init: () => ({ done: false }),
  update: {
    Go: ($) => $.run(Act.make({})),
    Done: ($) => $.evolve({ done: true })
  },
  view: (h, model) =>
    h.div.id("go").on("click", Handled.Go()).track_focus(Gpui.focusRef("search")).children(
      model.done ? "done" : "idle"
    )
})
const acting = await mountView(Gpui.view(Acting, { focus: ["search"], scroll: ["list"] }))
const list = scrollHandles.at(-1)
click(byId(acting.view.render(acting.cx), "go"))
await until(() => render(acting) === "done", "the Command using Gpui.Handles")
assert.equal(acting.cx.focusHandles[0].focused, 1)
assert.deepEqual(list.scrolled, [[4, "center"]])
assert.deepEqual(acting.cx.clipboard, ["copied"])
assert.deepEqual(acting.cx.opened, ["https://example.com"])
acting.view.close(acting.cx)
assert.equal(list.released, true)

const store = new Map()
globalThis.localStorage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, String(value)),
  removeItem: (key) => store.delete(key)
}
state.spaces = [{ id: "s1" }]
state.layoutOptions = { compact: true }
results.set("file:/tmp/x", "content")
const host = await Effect.runPromise(Gpui.Host.useSync((service) => service).pipe(Effect.provide(Gpui.hostLayer)))
assert.deepEqual(host.spaces(), [{ id: "s1" }])
assert.deepEqual(host.layoutOptions(), { compact: true })
assert.equal(host.props(), state.props)
assert.equal(host.checking(), false)
assert.equal(await host.readTextFile("/tmp/x"), "content")
assert.equal(host.notify({ title: "hi" }).startsWith("n"), true)
assert.equal(host.openOverlay({ mod: "menu" }).startsWith("o"), true)
host.closeOverlay("o1")
host.setShared("layout", "main")
assert.equal(host.shared("layout"), "main")
host.setAgentOrder(["a"])
host.storageSet("k", "v")
assert.equal(host.storageGet("k"), "v")
host.storageSet("k", null)
assert.equal(host.storageGet("k"), null)
const watch = host.watchFolder("/tmp")
watch.cancel()
assert.deepEqual(await watch, [])
for (const getter of ["panes", "terminals", "agents", "focused", "machines", "layout", "window", "settings", "keys", "theme", "updates"]) {
  assert.equal(host[getter](), getter === "theme" ? state.theme : state[getter], `Host.${getter} reads herdr`)
}
await host.hc(["ls"])
await host.knownAgents()
for (const name of ["notify", "openOverlay", "closeOverlay", "setShared", "setAgentOrder", "watchFolder", "hc", "knownAgents"]) {
  assert.ok(calls.some(([called]) => called === name), `Host.${name} reaches herdr`)
}

const Ticking = UiSchema.TaggedEnum({ Ticked: {} })
const Clock = Gpui.component({
  name: "Clock",
  model: Schema.Struct({ ticks: Schema.Number }),
  message: Ticking
}).make({
  init: () => ({ ticks: 0 }),
  update: { Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1 }) },
  subscriptions: () => [Subscription.make("clock", Stream.tick("5 millis").pipe(Stream.map(() => Ticking.Ticked())))],
  view: (h, model) => h.div.children(`ticks ${model.ticks}`)
})
const ticksOf = (mounted) => Number(/ticks (\d+)/.exec(render(mounted))?.[1] ?? 0)
const first = await mountView(Gpui.view(Clock))
const second = await mountView(Gpui.view(Clock))
const third = await mountView(Gpui.view(Clock))
await until(() => ticksOf(first) >= 2 && ticksOf(second) >= 2 && ticksOf(third) >= 2, "three clocks to tick")
third.view.close(third.cx)
third.cx.dispose()
const firstAt = ticksOf(first)
const secondAt = ticksOf(second)
await until(() => ticksOf(first) >= firstAt + 3 && ticksOf(second) >= secondAt + 3, "the other clocks to keep ticking")
second.view.close(second.cx)
second.cx.dispose()
const firstLater = ticksOf(first)
await until(() => ticksOf(first) >= firstLater + 3, "the last clock to keep ticking")
first.view.close(first.cx)
first.cx.dispose()

console.log("runtime: props, viewBy, render-time reads, handles, host service and several views passed")
