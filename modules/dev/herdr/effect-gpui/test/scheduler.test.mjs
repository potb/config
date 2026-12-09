import assert from "node:assert/strict"
import { state } from "herdr"
import { fakeContext, mountView, realSetTimeout, settle, sleep, textOf } from "./support.mjs"

delete globalThis.setImmediate
delete globalThis.clearImmediate

const { Effect, Gpui, HerdrState, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs"))
  .loadBundle()

const lossy = () => {
  const cx = fakeContext()
  const timer = cx.timer
  const losses = { armed: 0, lost: 0 }
  cx.timer = {
    after(ms, handler, opts) {
      if (losses.armed > 0 && ms === 0) {
        losses.armed--
        losses.lost++
        return timer.after(ms, () => {}, opts)
      }
      return timer.after(ms, handler, opts)
    },
    every: (ms, handler, opts) => timer.every(ms, handler, opts)
  }
  return { cx, losses }
}

const Spaces = UiSchema.TaggedEnum({ Spaces: { ids: Schema.Array(Schema.String) } })
const Watcher = Gpui.component({
  name: "Watcher",
  model: Schema.Struct({ ids: Schema.Array(Schema.String) }),
  message: Spaces
}).make({
  init: () => ({ ids: [] }),
  update: { Spaces: ($, message) => $.evolve({ ids: message.ids }) },
  subscriptions: () => [
    HerdrState.watch("ids", (host) => ({ ids: host.spaces().map((space) => space.id) }), (read) => Spaces.Spaces(read))
  ],
  view: (h, model) => h.div.children(`ids ${model.ids.join(",")}`)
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

state.spaces = [{ id: "home" }, { id: "downloads" }]
const { cx, losses } = lossy()
const mounted = await mountView(Gpui.view(Watcher), {}, cx)
await converge(mounted, "ids home,downloads", "the first read")

losses.armed = 1
state.spaces = [{ id: "home" }]
mounted.view.render(mounted.cx)
await sleep(30)
losses.armed = 0
await converge(mounted, "ids home", "the read after a lost zero-delay timer")

state.spaces = [{ id: "home" }, { id: "probe" }]
await converge(mounted, "ids home,probe", "a later read")
mounted.view.close(mounted.cx)

const Spinner = Gpui.component({
  name: "Spinner",
  model: Schema.Struct({}),
  message: Spaces
}).make({
  init: () => ({}),
  update: { Spaces: ($) => $.model },
  subscriptions: () => [Subscription.make("spin", Stream.fromEffect(Effect.forever(Effect.yieldNow)))],
  view: (h) => h.div.children("spinning")
})
const spinning = await mountView(Gpui.view(Spinner))
const aftersBefore = spinning.cx.afters
let host = 0
realSetTimeout(() => host++, 0)
await sleep(50)
assert.equal(host, 1, "a fiber that keeps yielding leaves room for host timers")
assert.ok(spinning.cx.afters > aftersBefore, "a long run of scheduler ticks yields through a gpui timer")
spinning.view.close(spinning.cx)

const Finished = UiSchema.TaggedEnum({ Finished: {} })
const Runner = Gpui.component({
  name: "Runner",
  model: Schema.Struct({ done: Schema.Boolean }),
  message: Finished
}).make({
  init: () => ({ done: false }),
  update: { Finished: ($) => $.evolve({ done: true }) },
  subscriptions: () => [
    Subscription.make(
      "run",
      Stream.fromEffect(
        Effect.forEach(Array.from({ length: 10000 }), () => Effect.yieldNow, { discard: true }).pipe(Effect.as(Finished.Finished()))
      )
    )
  ],
  view: (h, model) => h.div.children(model.done ? "finished" : "running")
})
let refused = 0
const refusing = fakeContext()
const kept = refusing.timer
refusing.timer = {
  after(ms, handler, opts) {
    if (ms !== 0) return kept.after(ms, handler, opts)
    refused++
    throw new Error("no timer")
  },
  every: (ms, handler, opts) => kept.every(ms, handler, opts)
}
const running = await mountView(Gpui.view(Runner), {}, refusing)
await converge(running, "finished", "a long run while every zero-delay timer throws")
assert.ok(refused > 0, "a long run of ticks tries a timer")
assert.ok(refused <= 10, `a refused timer falls back to a microtask and the count starts over, tried ${refused} times`)
running.view.close(running.cx)

const Later = Gpui.component({
  name: "Later",
  model: Schema.Struct({ done: Schema.Boolean }),
  message: Finished
}).make({
  init: () => ({ done: false }),
  update: { Finished: ($) => $.evolve({ done: true }) },
  subscriptions: () => [
    Subscription.make(
      "run",
      Stream.fromEffect(
        Effect.sleep("40 millis").pipe(
          Effect.andThen(Effect.forEach(Array.from({ length: 10000 }), () => Effect.yieldNow, { discard: true })),
          Effect.as(Finished.Finished())
        )
      )
    )
  ],
  view: (h, model) => h.div.children(model.done ? "finished" : "running")
})
const own = await mountView(Gpui.view(Later))
const dropping = lossy()
dropping.losses.armed = Number.POSITIVE_INFINITY
const other = await mountView(Gpui.view(Watcher), {}, dropping.cx)
await converge(own, "finished", "a long run while a newer view drops every zero-delay timer")
own.view.close(own.cx)
other.view.close(other.cx)

console.log(`scheduler: reads keep flowing after ${losses.lost} lost zero-delay timer(s), a busy fiber still yields, and a run finishes when every timer throws (${refused} tried)`)
