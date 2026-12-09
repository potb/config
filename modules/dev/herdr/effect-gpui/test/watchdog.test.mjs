import assert from "node:assert/strict"
import { calls } from "herdr"
import { byId, click, mountView, sleep, textOf, until } from "./support.mjs"

const { Clock, Command, Component, Context, Effect, Gpui, Layer, Schema, Stream, Subscription, UiSchema } =
  await (await import("./support.mjs")).loadBundle()

const rejections = []
process.on("unhandledRejection", (error) => {
  rejections.push(error)
})

const traced = () =>
  calls
    .filter(([name, args]) => name === "writeTextFile" && args[0].endsWith("/data/effect-gpui-trace.log"))
    .map(([, args]) => args[1])
    .join("")

const linesOf = (pattern) => traced().split("\n").filter((line) => pattern.test(line))

const lineOf = (pattern) => linesOf(pattern)[0]

const Executor = Context.Reference("effect/ui/internal/Executor", { defaultValue: () => undefined })
const system = Context.get(Context.empty(), Clock.Clock)

const breaking = () => {
  const state = { inTask: false, armed: false, always: false }
  const executor = {
    scheduler: undefined,
    schedule: (task) => {
      Promise.resolve().then(() => {
        state.inTask = true
        try {
          task()
        } finally {
          state.inTask = false
        }
      })
    }
  }
  const clock = {
    currentTimeMillisUnsafe: () => system.currentTimeMillisUnsafe(),
    currentTimeMillis: system.currentTimeMillis,
    currentTimeNanosUnsafe: () => system.currentTimeNanosUnsafe(),
    currentTimeNanos: system.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => {
      if (state.inTask && (state.armed || state.always)) {
        state.armed = false
        throw new Error("the clock broke inside a flush")
      }
      return system.monotonicTimeNanosUnsafe()
    },
    monotonicTimeNanos: system.monotonicTimeNanos,
    sleep: (duration) => system.sleep(duration)
  }
  return { state, layer: Layer.mergeAll(Layer.succeed(Executor, executor), Layer.succeed(Clock.Clock, clock)) }
}

const shared = { saved: 0 }

const Counted = UiSchema.TaggedEnum({ Bumped: {}, Loaded: { saved: Schema.Number } })
const Load = Command.make("Recovering.load", {}, () => Effect.sync(() => Counted.Loaded({ saved: shared.saved })))
const Save = Command.make("Recovering.save", { args: { count: Schema.Number } }, ({ count }) =>
  Effect.sync(() => {
    shared.saved = count
    return Component.noop
  }))
const Recovering = Gpui.component({
  name: "Recovering",
  model: Schema.Struct({ count: Schema.Number, saved: Schema.Number }),
  message: Counted
}).make({
  init: ($) => $.set({ count: 0, saved: -1 }).run(Load.make({})),
  update: {
    Bumped: ($) => $.evolve({ count: $.model.count + 1 }).run(Save.make({ count: $.model.count + 1 })),
    Loaded: ($, message) => $.evolve({ saved: message.saved })
  },
  view: (h, model) => h.div.id("bump").on("click", Counted.Bumped()).children(`count ${model.count} saved ${model.saved}`)
})

const one = breaking()
const recovering = await mountView(Gpui.view(Recovering, { layer: one.layer, watchdog: { after: 300 } }))
const shown = () => textOf(byId(recovering.view.render(recovering.cx), "bump"))
await until(() => shown() === "count 0 saved 0", "the first load")
click(byId(recovering.view.render(recovering.cx), "bump"))
await until(() => shown() === "count 1 saved 0", "a healthy click")

one.state.armed = true
click(byId(recovering.view.render(recovering.cx), "bump"))
await until(() => lineOf(/ Recovering flush-threw /) !== undefined, "the throwing flush")
await sleep(100)
assert.equal(shown(), "count 1 saved 0", "the wedged tree commits nothing")
assert.equal(lineOf(/ Recovering remounted /), undefined, "no remount before the threshold")

await until(() => lineOf(/ Recovering remounted /) !== undefined, "the watchdog to remount the view", 5000)
const remounted = lineOf(/ Recovering remounted /)
assert.match(remounted, / remounted work pending for \d+ms \(scheduled yes, dirty \d+\) with no flush started or finished/)
assert.match(remounted, /remount 1 of 3 in 600s/)
assert.match(remounted, /last commit \d+(\.\d)?s ago/)
assert.match(remounted, /flush tasks queued \d+ ran \d+ done \d+ threw 1/)
assert.match(remounted, /recent \[.*Bumped/)
await until(() => /^count 0 saved [1-9]\d*$/.test(shown()), "the fresh mount to load the shared state")
const saved = shared.saved
assert.equal(shown(), `count 0 saved ${saved}`, "state kept outside the tree survives the remount")

click(byId(recovering.view.render(recovering.cx), "bump"))
await until(() => shown() === `count 1 saved ${saved}`, "a click on the remounted view")
click(byId(recovering.view.render(recovering.cx), "bump"))
await until(() => shown() === `count 2 saved ${saved}`, "a second click on the remounted view")
await until(() => shared.saved === 2, "the remounted view to save")
assert.equal(linesOf(/ Recovering remounted /).length, 1, "a recovered view is remounted once")
assert.ok(rejections.length > 0, "the flush error still ends as an unhandled rejection")
await sleep(50)
assert.equal(recovering.cx.spawned - recovering.cx.settled, 1, "a remount leaves only the current render pump running")
assert.equal(recovering.cx.liveIntervals(), 1, "the exit of the old mount does not release the ticker of the remounted view")
recovering.view.close(recovering.cx)
assert.equal(recovering.cx.liveIntervals(), 0, "close cancels the ticker")

const Seen = UiSchema.TaggedEnum({ Seen: { value: Schema.Number }, Clicked: {} })
let reads = 0
let handled = 0
const Reading = Gpui.component({
  name: "Reading",
  model: Schema.Struct({ clicks: Schema.Number }),
  message: Seen
}).make({
  init: () => ({ clicks: 0 }),
  update: {
    Seen: ($) => {
      handled++
      return $.model
    },
    Clicked: ($) => $.evolve({ clicks: $.model.clicks + 1 })
  },
  subscriptions: () => [
    Subscription.make("reads", Gpui.read(() => reads++).pipe(Stream.map((value) => Seen.Seen({ value }))))
  ],
  view: (h, model) => h.div.id("reading").on("click", Seen.Clicked()).children(`clicks ${model.clicks}`)
})
const Idle = Gpui.component({
  name: "Idle",
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Never: {} })
}).make({
  init: () => ({}),
  update: { Never: ($) => $.model },
  view: (h) => h.div.children("idle")
})

const quick = { after: 200 }
const reading = await mountView(Gpui.view(Reading, { watchdog: quick }))
const idle = await mountView(Gpui.view(Idle, { watchdog: quick }))
const started = Date.now()
while (Date.now() - started < 1500) {
  reading.view.render(reading.cx)
  idle.view.render(idle.cx)
  await sleep(20)
}
assert.ok(handled > 20, `reads that change nothing were handled, got ${handled}`)
click(byId(reading.view.render(reading.cx), "reading"))
await until(() => textOf(byId(reading.view.render(reading.cx), "reading")) === "clicks 1", "a click on the reading view")
assert.equal(lineOf(/ Reading remount/), undefined, "reads that change nothing never remount")
assert.equal(lineOf(/ Idle remount/), undefined, "an idle view is never remounted")
reading.view.close(reading.cx)
idle.view.close(idle.cx)

const Done = UiSchema.TaggedEnum({ Done: {} })
const Finish = Command.make("Wedged.finish", {}, () => Effect.succeed(Done.Done()))
let mounts = 0
const Wedged = Gpui.component({
  name: "Wedged",
  model: Schema.Struct({ done: Schema.Boolean }),
  message: Done
}).make({
  init: ($) => {
    mounts++
    return $.set({ done: false }).run(Finish.make({}))
  },
  update: { Done: ($) => $.evolve({ done: true }) },
  view: (h, model) => h.div.children(model.done ? "done" : "busy")
})
const two = breaking()
two.state.always = true
const wedged = await mountView(Gpui.view(Wedged, { layer: two.layer, watchdog: { after: 200, limit: 2, window: 60000 } }))
await until(() => lineOf(/ Wedged remount-gave-up /) !== undefined, "the watchdog to give up", 8000)
await sleep(1500)
assert.equal(linesOf(/ Wedged remounted /).length, 2, "at most limit remounts per window")
assert.equal(linesOf(/ Wedged remount-gave-up /).length, 1, "giving up is traced once")
assert.match(lineOf(/ Wedged remount-gave-up /), /2 remounts in 60s/)
assert.equal(mounts, 3, "the first mount and two remounts")
wedged.view.close(wedged.cx)

console.log("watchdog: a wedged flush is remounted, idle and unchanged views are left alone, remounts are rate limited")
