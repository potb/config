import assert from "node:assert/strict"
import { fakeContext, mountView, sleep, until } from "./support.mjs"

for (const name of ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate"]) {
  delete globalThis[name]
}

const { Gpui, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

const Nothing = UiSchema.TaggedEnum({ Noop: {} })
const Idle = Gpui.component({
  name: "Idle",
  model: Schema.Struct({}),
  message: Nothing
}).make({
  init: () => ({}),
  update: { Noop: ($) => $.model },
  view: (h) => h.div.children("idle")
})

const first = await mountView(Gpui.view(Idle))
let fired = 0
globalThis.setTimeout(() => fired++, 20)
first.view.close(first.cx)
first.cx.dispose()
await sleep(60)
assert.equal(fired, 0, "a timer has nowhere to run while no view is mounted")

const second = await mountView(Gpui.view(Idle), {}, fakeContext())
await until(() => fired === 1, "the timer released without a live context to run on the next mounted view")

let cancelled = 0
const third = await mountView(Gpui.view(Idle))
second.view.close(second.cx)
const handle = globalThis.setTimeout(() => cancelled++, 20)
third.view.close(third.cx)
globalThis.clearTimeout(handle)
const fourth = await mountView(Gpui.view(Idle))
await sleep(60)
assert.equal(cancelled, 0, "a pending timer that was cleared never runs")
fourth.view.close(fourth.cx)
fourth.cx.dispose()

const fifth = await mountView(Gpui.view(Idle))
let ticks = 0
const interval = globalThis.setInterval(() => ticks++, 10)
await until(() => ticks > 0, "an interval to tick on a mounted view")
fifth.view.close(fifth.cx)
fifth.cx.dispose()
const stopped = ticks
await sleep(60)
assert.equal(ticks, stopped, "an interval has nowhere to tick while no view is mounted")
assert.throws(
  () => globalThis.setTimeout(() => {}, 10),
  /no live gpui context to run a timer on/,
  "a timer created while no view is mounted throws instead of waiting"
)
const sixth = await mountView(Gpui.view(Idle))
await until(() => ticks >= stopped + 2, "the released interval to tick again on the next mounted view")
globalThis.clearInterval(interval)
const cleared = ticks
await sleep(60)
assert.ok(ticks <= cleared + 1, "a cleared interval stops")

const dying = fakeContext()
const live = dying.timer
const placed = []
let gone = false
let dropped = 0
dying.timer = {
  after(ms, handler, opts) {
    if (gone) {
      dropped++
      throw new Error("the view of this context is gone")
    }
    const task = live.after(ms, handler, opts)
    placed.push(task)
    return task
  },
  every(ms, handler, opts) {
    if (gone) {
      dropped++
      throw new Error("the view of this context is gone")
    }
    const task = live.every(ms, handler, opts)
    placed.push(task)
    return task
  }
}
const seventh = await mountView(Gpui.view(Idle), {}, dying)
let early = 0
let late = 0
let beats = 0
globalThis.setTimeout(() => early++, 30)
const beating = globalThis.setInterval(() => beats++, 10)
gone = true
for (const task of placed) task.cancel()
globalThis.setTimeout(() => late++, 10)
await until(() => early === 1 && late === 1, "timers on a context that started throwing to run on the next live one")
const beat = beats
await until(() => beats > beat, "an interval on a context that started throwing to keep ticking")
globalThis.clearInterval(beating)
await sleep(60)
assert.equal(early, 1, "a timer moved off a dead context runs once")
assert.ok(dropped >= 1)
seventh.view.close(seventh.cx)
sixth.view.close(sixth.cx)

console.log("timers: a released timer or interval waits for the next context, a new one with no context throws, a cleared one stays cleared, and timers on a context that starts throwing move to a live one")
