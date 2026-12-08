import assert from "node:assert/strict"
import { calls } from "herdr"
import { byId, click, mountView, sleep, textOf, until } from "./support.mjs"

const { Clock, Command, Context, Effect, Gpui, Layer, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

const rejections = []
process.on("unhandledRejection", (error) => {
  rejections.push(error)
})

const traced = () =>
  calls
    .filter(([name, args]) => name === "writeTextFile" && args[0].endsWith("/data/effect-gpui-trace.log"))
    .map(([, args]) => args[1])
    .join("")

const lineOf = (pattern) => traced().split("\n").find((line) => pattern.test(line))

let inTask = false
let armed = false
const Executor = Context.Reference("effect/ui/internal/Executor", { defaultValue: () => undefined })
const executor = {
  scheduler: undefined,
  schedule: (task) => {
    Promise.resolve().then(() => {
      inTask = true
      try {
        task()
      } finally {
        inTask = false
      }
    })
  }
}
const system = Context.get(Context.empty(), Clock.Clock)
const clock = {
  currentTimeMillisUnsafe: () => system.currentTimeMillisUnsafe(),
  currentTimeMillis: system.currentTimeMillis,
  currentTimeNanosUnsafe: () => system.currentTimeNanosUnsafe(),
  currentTimeNanos: system.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => {
    if (armed && inTask) {
      armed = false
      throw new Error("the clock broke inside a flush")
    }
    return system.monotonicTimeNanosUnsafe()
  },
  monotonicTimeNanos: system.monotonicTimeNanos,
  sleep: (duration) => system.sleep(duration)
}
const broken = Layer.mergeAll(Layer.succeed(Executor, executor), Layer.succeed(Clock.Clock, clock))

const Msg = UiSchema.TaggedEnum({ Bumped: {}, Slowed: {}, Done: {} })
const Quick = Command.make("Observed.quick", {}, () => Effect.succeed(Msg.Done()))
const Forever = Command.make("Observed.forever", {}, () => Effect.never)
const Observed = Gpui.component({
  name: "Observed",
  model: Schema.Struct({ count: Schema.Number, done: Schema.Boolean }),
  message: Msg
}).make({
  init: ($) => $.set({ count: 0, done: false }).run(Quick.make({}), Forever.make({})),
  update: {
    Bumped: ($) => $.evolve({ count: $.model.count + 1 }),
    Slowed: ($) => {
      const until = Date.now() + 80
      while (Date.now() < until) continue
      return $.evolve({ count: $.model.count + 10 })
    },
    Done: ($) => $.evolve({ done: true })
  },
  view: (h, model) =>
    h.col.children(
      h.div.id("bump").on("click", Msg.Bumped()).children(`count ${model.count} ${model.done ? "done" : "busy"}`),
      h.div.id("slow").on("click", Msg.Slowed()).children("slow")
    )
})

const { cx, view } = await mountView(Gpui.view(Observed, { layer: broken, watchdog: false }))
const shown = () => textOf(byId(view.render(cx), "bump"))
await until(() => shown() === "count 0 done", "the quick Command to finish")

click(byId(view.render(cx), "slow"))
await until(() => shown() === "count 10 done", "the slow update to commit")
await until(() => lineOf(/ Observed slow update /) !== undefined, "the slow update to be traced")
assert.match(lineOf(/ Observed slow update /), / slow update Observed \S+ Slowed \d+ms, budget 50ms/)

click(byId(view.render(cx), "bump"))
await until(() => shown() === "count 11 done", "a healthy click to commit")

armed = true
const before = cx.notifications
click(byId(view.render(cx), "bump"))
await until(() => lineOf(/ Observed flush-threw /) !== undefined, "the throwing flush to be traced")
const threw = lineOf(/ Observed flush-threw /)
assert.match(threw, / flush-threw Error: the clock broke inside a flush /)
assert.match(threw, / at \S*monotonicTimeNanosUnsafe /, "the stack is traced")
assert.match(threw, /flush tasks queued \d+ ran \d+ done \d+ threw 1, in flight no/)
assert.match(threw, /onFlush before \d+ after \d+/, "onFlush attached from a Command span")
assert.match(threw, /updates [1-9]\d*, failures 0, last update \d+\.\ds ago/)
assert.match(threw, /spans open \[Observed\.forever \d+\.\ds\]/)
assert.match(threw, /done \[Observed\.quick \d+ms ok\]/)
assert.match(threw, /recent \[.*Update \S+ \S+ Bumped/)
await until(() => rejections.length > 0, "the flush error to be rethrown")
assert.equal(rejections[0].message, "the clock broke inside a flush")

await sleep(100)
assert.equal(cx.notifications, before, "the throwing flush committed nothing")
click(byId(view.render(cx), "bump"))
await sleep(100)
assert.equal(cx.notifications, before, "after a flush threw, the tree never flushes again")

const Breaking = UiSchema.TaggedEnum({ Broke: {} })
const Broken = Gpui.component({
  name: "Broken",
  model: Schema.Struct({}),
  message: Breaking
}).make({
  init: () => ({}),
  update: {
    Broke: () => {
      throw new Error("update gave up")
    }
  },
  view: (h) => h.div.id("break").on("click", Breaking.Broke()).children("break")
})
const failing = await mountView(Gpui.view(Broken))
click(byId(failing.view.render(failing.cx), "break"))
await until(() => lineOf(/ Broken failed-in /) !== undefined, "the failed update to be traced")
assert.match(lineOf(/ Broken failed-in /), / failed-in Failed \S+ in update .*update gave up/)
failing.view.close(failing.cx)

await until(() => lineOf(/ Observed stalled /) !== undefined, "the periodic check to report the stuck view", 45000)
const stalled = lineOf(/ Observed stalled /)
assert.match(stalled, /last update \d+s ago, last commit \d+s ago/)
assert.match(stalled, /threw 1/)
assert.match(stalled, /spans open \[Observed\.forever/)
assert.match(stalled, /recent \[/)

view.close(cx)
console.log("observe: slow phases, a throwing flush, the wedged tree, failed updates and the periodic stall check are traced")
