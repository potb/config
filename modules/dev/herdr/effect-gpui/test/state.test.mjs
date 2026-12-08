import assert from "node:assert/strict"
import { mountView, settle, sleep, textOf, until } from "./support.mjs"

const { Gpui, HerdrState, Layer, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

const makeFake = () => {
  const state = {
    checking: false,
    props: { label: "fake" },
    shared: new Map([["selected", "a1"]]),
    spaces: [{ id: "s1" }],
    panes: [{ pane: "p1" }],
    terminals: [],
    agents: [{ address: "a1" }],
    focused: null,
    machines: [{ name: null, layout: "ready" }],
    layout: { name: "fake" },
    layoutOptions: {},
    window: { platform: "linux", active: true, visible: true },
    settings: {},
    keys: [],
    updates: { checking: false }
  }
  const reads = new Map()
  const counted = (name) => () => {
    reads.set(name, (reads.get(name) ?? 0) + 1)
    return state[name]
  }
  const watches = []
  const host = {
    checking: () => state.checking,
    props: counted("props"),
    shared: (key) => state.shared.get(key),
    spaces: counted("spaces"),
    panes: counted("panes"),
    terminals: counted("terminals"),
    agents: counted("agents"),
    focused: counted("focused"),
    machines: counted("machines"),
    layout: counted("layout"),
    layoutOptions: counted("layoutOptions"),
    window: counted("window"),
    settings: counted("settings"),
    keys: counted("keys"),
    updates: counted("updates"),
    watchFolder: (path) => {
      let resolve
      const watch = new Promise((done) => {
        resolve = done
      })
      const entry = { path, resolve, cancelled: false }
      watch.cancel = () => {
        entry.cancelled = true
        resolve([])
      }
      watches.push(entry)
      return watch
    }
  }
  return { host, state, reads, watches, layer: Layer.succeed(Gpui.Host, host) }
}

const text = (mounted) => textOf(mounted.view.render(mounted.cx))

const Counted = UiSchema.TaggedEnum({ Count: { ids: Schema.Array(Schema.String) } })
const Watcher = Gpui.component({
  name: "Watcher",
  model: Schema.Struct({ ids: Schema.Array(Schema.String), received: Schema.Number }),
  message: Counted
}).make({
  init: () => ({ ids: [], received: 0 }),
  update: { Count: ($, message) => $.evolve({ ids: message.ids, received: $.model.received + 1 }) },
  subscriptions: () => [
    HerdrState.watch("ids", (host) => ({ ids: host.spaces().map((space) => space.id) }), (read) => Counted.Count(read))
  ],
  view: (h, model) => h.div.children(`ids ${model.ids.join(",")} received ${model.received}`)
})

const fake = makeFake()
const watcher = await mountView(Gpui.view(Watcher, { layer: fake.layer }))
await until(() => text(watcher) === "ids s1 received 1", "the first value")
await settle(watcher.view, watcher.cx)
const readsBefore = fake.reads.get("spaces")
for (let i = 0; i < 5; i++) text(watcher)
assert.ok(fake.reads.get("spaces") > readsBefore, "every render runs the read")
await settle(watcher.view, watcher.cx)
await sleep(30)
assert.equal(text(watcher), "ids s1 received 1", "an unchanged value, even a fresh object, sends no message")

fake.state.spaces = [{ id: "s1" }, { id: "s2" }]
const renders = await settle(watcher.view, watcher.cx)
assert.equal(text(watcher), "ids s1,s2 received 2", "a changed value sends one message")
assert.ok(renders <= 4, `render, message, view and render converge, took ${renders} renders`)
await sleep(30)
await settle(watcher.view, watcher.cx)
assert.equal(text(watcher), "ids s1,s2 received 2", "the loop stays quiet once converged")
watcher.view.close(watcher.cx)

const readyMade = [
  "spaces",
  "panes",
  "terminals",
  "agents",
  "focused",
  "machines",
  "layout",
  "layoutOptions",
  "window",
  "settings",
  "keys",
  "updates",
  "props"
]
const Got = UiSchema.TaggedEnum({ Got: { name: Schema.String } })
const Everything = Gpui.component({
  name: "Everything",
  model: Schema.Struct({ got: Schema.Array(Schema.String) }),
  message: Got
}).make({
  init: () => ({ got: [] }),
  update: { Got: ($, message) => $.evolve({ got: [...$.model.got, message.name] }) },
  subscriptions: () => [
    ...readyMade.map((name) => HerdrState[name](() => Got.Got({ name }))),
    HerdrState.shared("selected", (value) => Got.Got({ name: `shared:${value}` }))
  ],
  view: (h, model) => h.div.children(model.got.join(" "))
})

const everythingFake = makeFake()
const everything = await mountView(Gpui.view(Everything, { layer: everythingFake.layer }))
await until(() => text(everything).split(" ").length === readyMade.length + 1, "every ready-made watch")
assert.deepEqual(text(everything).split(" ").sort(), [...readyMade, "shared:a1"].sort())
everythingFake.state.shared.set("selected", "a2")
everythingFake.state.agents = [{ address: "a2" }]
await settle(everything.view, everything.cx)
assert.deepEqual(text(everything).split(" ").slice(readyMade.length + 1).sort(), ["agents", "shared:a2"])
everything.view.close(everything.cx)

const Ticks = UiSchema.TaggedEnum({ Tick: {} })
const ticker = (options) =>
  Gpui.component({
    name: "Ticker",
    model: Schema.Struct({ ticks: Schema.Number }),
    message: Ticks
  }).make({
    init: () => ({ ticks: 0 }),
    update: { Tick: ($) => $.evolve({ ticks: $.model.ticks + 1 }) },
    subscriptions: () => [HerdrState.every("tick", "5 millis", Ticks.Tick(), options)],
    view: (h, model) => h.div.children(`ticks ${model.ticks}`)
  })
const ticks = (mounted) => Number(/ticks (\d+)/.exec(text(mounted))[1])

const running = await mountView(Gpui.view(ticker(), { layer: makeFake().layer }))
assert.equal(ticks(running), 0, "every does not fire at once")
await until(() => ticks(running) >= 3, "every to tick")
running.view.close(running.cx)

const checkingFake = makeFake()
checkingFake.state.checking = true
const checked = await mountView(Gpui.view(ticker(), { layer: checkingFake.layer }))
await sleep(60)
assert.equal(ticks(checked), 0, "every is inert under checking()")
checked.view.close(checked.cx)

const hiddenFake = makeFake()
hiddenFake.state.window = { ...hiddenFake.state.window, visible: false }
const hidden = await mountView(Gpui.view(ticker({ whenVisible: true }), { layer: hiddenFake.layer }))
await sleep(60)
assert.equal(ticks(hidden), 0, "every with whenVisible waits while the window is hidden")
hiddenFake.state.window = { ...hiddenFake.state.window, visible: true }
await until(() => ticks(hidden) >= 2, "every to tick once the window shows")
hidden.view.close(hidden.cx)

const ignoredFake = makeFake()
ignoredFake.state.window = { ...ignoredFake.state.window, visible: false }
const ignored = await mountView(Gpui.view(ticker(), { layer: ignoredFake.layer }))
await until(() => ticks(ignored) >= 2, "every without whenVisible to tick while hidden")
ignored.view.close(ignored.cx)

const Folder = UiSchema.TaggedEnum({ Changed: { paths: Schema.Array(Schema.String) } })
const Watching = Gpui.component({
  name: "Watching",
  model: Schema.Struct({ batches: Schema.Array(Schema.String) }),
  message: Folder
}).make({
  init: () => ({ batches: [] }),
  update: { Changed: ($, message) => $.evolve({ batches: [...$.model.batches, message.paths.join("+")] }) },
  subscriptions: () => [HerdrState.folder("plans", "/plans", (paths) => Folder.Changed({ paths }))],
  view: (h, model) => h.div.children(`batches ${model.batches.join(" ")}`)
})

const folderFake = makeFake()
const folder = await mountView(Gpui.view(Watching, { layer: folderFake.layer }))
await until(() => folderFake.watches.length === 1, "the first watchFolder")
assert.equal(folderFake.watches[0].path, "/plans")
folderFake.watches[0].resolve(["a.md", "b.md"])
await until(() => text(folder) === "batches a.md+b.md", "the first batch")
await until(() => folderFake.watches.length === 2, "the next watchFolder")
folderFake.watches[1].resolve(["c.md"])
await until(() => text(folder) === "batches a.md+b.md c.md", "the second batch")
await until(() => folderFake.watches.length === 3, "the third watchFolder")
assert.equal(folderFake.watches[2].cancelled, false)
folder.view.close(folder.cx)
await until(() => folderFake.watches[2].cancelled, "closing the view to cancel the pending watch")
await sleep(20)
assert.equal(folderFake.watches.length, 3, "no watch starts after the view closed")
console.log("state: watch dedupes and converges, ready-made watches, every, whenVisible, checking and folder cancel passed")
