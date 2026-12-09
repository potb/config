import assert from "node:assert/strict"
import { fakeContext, mountView, settle, sleep, textOf } from "./support.mjs"

const { Effect, Gpui, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs")).loadBundle()

const recording = (cx) => {
  const timer = cx.timer
  const tasks = []
  cx.timer = {
    after(ms, handler, opts) {
      const task = timer.after(ms, handler, opts)
      if (ms > 0) tasks.push(task)
      return task
    },
    every: (ms, handler, opts) => timer.every(ms, handler, opts)
  }
  return tasks
}

const deaf = () => {
  const cx = fakeContext()
  const timer = cx.timer
  const swallowed = { count: 0 }
  cx.timer = {
    after(ms, handler, opts) {
      if (ms === 0) return timer.after(ms, handler, opts)
      swallowed.count++
      return timer.after(ms, () => {}, opts)
    },
    every: (ms, handler, opts) => timer.every(ms, () => {}, opts)
  }
  return { cx, swallowed }
}

const Tick = UiSchema.TaggedEnum({ Ticked: {} })
const Ticker = Gpui.component({
  name: "Ticker",
  model: Schema.Struct({ ticks: Schema.Number }),
  message: Tick
}).make({
  init: () => ({ ticks: 0 }),
  update: { Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1 }) },
  subscriptions: () => [
    Subscription.make("tick", Stream.tick("5 millis").pipe(Stream.take(6), Stream.map(() => Tick.Ticked())))
  ],
  view: (h, model) => h.div.children(`ticks ${model.ticks}`)
})

const text = (mounted) => textOf(mounted.view.render(mounted.cx))

const converge = async (mounted, expected, what) => {
  const start = Date.now()
  while (text(mounted) !== expected) {
    if (Date.now() - start > 2000) throw new Error(`timed out waiting for ${what}, rendered ${text(mounted)}`)
    await settle(mounted.view, mounted.cx)
    await sleep(10)
  }
}

const ownCx = fakeContext()
const own = recording(ownCx)
const ticker = await mountView(Gpui.view(Ticker), {}, ownCx)
const newer = deaf()
const other = await mountView(Gpui.view(Ticker), {}, newer.cx)
await converge(ticker, "ticks 6", "a ticking view while a newer view drops every timer")
assert.ok(own.length >= 5, `the ticks sleep on the view's own timer, saw ${own.length}`)
const swallowedByOther = newer.swallowed.count
other.view.close(other.cx)
ticker.view.close(ticker.cx)

const Sleep = UiSchema.TaggedEnum({ Woke: {} })
const Sleeper = Gpui.component({
  name: "Sleeper",
  model: Schema.Struct({ woke: Schema.Boolean }),
  message: Sleep
}).make({
  init: () => ({ woke: false }),
  update: { Woke: ($) => $.evolve({ woke: true }) },
  subscriptions: () => [
    Subscription.make("sleep", Stream.fromEffect(Effect.sleep("1 hour").pipe(Effect.as(Sleep.Woke()))))
  ],
  view: (h, model) => h.div.children(model.woke ? "woke" : "asleep")
})
const sleeperCx = fakeContext()
const sleeps = recording(sleeperCx)
const sleeper = await mountView(Gpui.view(Sleeper), {}, sleeperCx)
await settle(sleeper.view, sleeper.cx)
assert.equal(sleeps.length, 1, "a long sleep arms one timer on the view's own timer")
assert.equal(sleeps[0].is_done(), false)
sleeper.view.close(sleeper.cx)
await sleep(20)
assert.equal(sleeps[0].is_done(), true, "closing the view cancels its pending sleep")

const Done = UiSchema.TaggedEnum({ Done: {} })
const once = (name, effect) =>
  Gpui.component({
    name,
    model: Schema.Struct({ done: Schema.Boolean }),
    message: Done
  }).make({
    init: () => ({ done: false }),
    update: { Done: ($) => $.evolve({ done: true }) },
    subscriptions: () => [Subscription.make("once", Stream.fromEffect(effect.pipe(Effect.as(Done.Done()))))],
    view: (h, model) => h.div.children(model.done ? "done" : "waiting")
  })

const armed = (cx) => {
  const timer = cx.timer
  const delays = []
  cx.timer = {
    after(ms, handler, opts) {
      if (ms > 0) delays.push(ms)
      return timer.after(ms, handler, opts)
    },
    every: (ms, handler, opts) => timer.every(ms, handler, opts)
  }
  return delays
}

const zeroCx = fakeContext()
const zeroDelays = armed(zeroCx)
const zero = await mountView(Gpui.view(once("Zero", Effect.sleep(0))), {}, zeroCx)
await converge(zero, "done", "a zero sleep")
assert.deepEqual(zeroDelays, [], "a zero sleep arms no timer")
zero.view.close(zero.cx)

const foreverCx = fakeContext()
const foreverDelays = armed(foreverCx)
const forever = await mountView(Gpui.view(once("Forever", Effect.sleep(Number.POSITIVE_INFINITY))), {}, foreverCx)
await settle(forever.view, forever.cx)
assert.equal(text(forever), "waiting")
assert.deepEqual(foreverDelays, [], "an infinite sleep arms no timer")
forever.view.close(forever.cx)

const longCx = fakeContext()
const longDelays = armed(longCx)
const long = await mountView(Gpui.view(once("Long", Effect.sleep("30 days"))), {}, longCx)
await settle(long.view, long.cx)
assert.deepEqual(longDelays, [2 ** 31 - 1], "a sleep past the longest timer arms the longest one first")
long.view.close(long.cx)

const helper = await mountView(Gpui.view(Ticker), {}, fakeContext())
const refusingCx = fakeContext()
const kept = refusingCx.timer
let refusals = 0
refusingCx.timer = {
  after(ms, handler, opts) {
    if (ms === 0) return kept.after(ms, handler, opts)
    refusals++
    throw new Error("no timer")
  },
  every: (ms, handler, opts) => kept.every(ms, handler, opts)
}
const fallback = await mountView(Gpui.view(once("Fallback", Effect.sleep("5 millis"))), {}, refusingCx)
await converge(fallback, "done", "a sleep whose own timer throws")
assert.ok(refusals >= 1, "the sleep tried the view's own timer first")
fallback.view.close(fallback.cx)
helper.view.close(helper.cx)

const reloadedCx = fakeContext()
const reloaded = await mountView(Gpui.view(Ticker), {}, reloadedCx)
await sleep(3)
reloadedCx.reload()
const frozenAt = text(reloaded)
assert.notEqual(frozenAt, "ticks 6", "the reload lands before the ticks run out")
await sleep(60)
await settle(reloaded.view, reloaded.cx)
assert.equal(text(reloaded), frozenAt, "a view whose timers the host cancelled stops ticking")
assert.doesNotMatch(text(reloaded), /Error|Defect/, "and does not fail")
const fresh = await mountView(Gpui.view(Ticker), {}, fakeContext())
await converge(fresh, "ticks 6", "a new view after a reload")
fresh.view.close(fresh.cx)
reloaded.view.close(reloaded.cx)

console.log(`clock: ticks run on the view's own timer while a newer view drops every timer (${swallowedByOther} swallowed there), closing a view cancels its sleep, zero, infinite and very long sleeps arm the right timers, a refused timer falls back to the shim, and host-cancelled ticks stop quietly`)
