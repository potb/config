import assert from "node:assert/strict"
import { calls } from "herdr"
import { fakeContext, settle, sleep, textOf } from "./support.mjs"

delete globalThis.setImmediate
delete globalThis.clearImmediate

const { Effect, Gpui, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs")).loadBundle()

const Finished = UiSchema.TaggedEnum({ Finished: {} })

const finishing = (name, work) =>
  Gpui.component({
    name,
    model: Schema.Struct({ done: Schema.Boolean }),
    message: Finished
  }).make({
    init: () => ({ done: false }),
    update: { Finished: ($) => $.evolve({ done: true }) },
    subscriptions: () => [Subscription.make("run", Stream.fromEffect(work.pipe(Effect.as(Finished.Finished()))))],
    view: (h, model) => h.div.children(model.done ? "finished" : "running")
  })

const dropsFirstTimer = (match) => {
  const cx = fakeContext()
  const timer = cx.timer
  const dropped = { count: 0 }
  cx.timer = {
    after(ms, handler, opts) {
      if (dropped.count === 0 && match(ms)) {
        dropped.count++
        return timer.after(ms, () => {}, opts)
      }
      return timer.after(ms, handler, opts)
    },
    every: (ms, handler, opts) => timer.every(ms, handler, opts)
  }
  return { cx, dropped }
}

const mount = (Component, cx) => {
  const ViewClass = Gpui.view(Component)
  const view = new ViewClass({})
  view.init({}, cx)
  return { cx, view }
}

const converge = async (mounted, what) => {
  const start = Date.now()
  while (textOf(mounted.view.render(mounted.cx)) !== "finished") {
    if (Date.now() - start > 4000) throw new Error(`timed out waiting for ${what}`)
    if (mounted.cx.notifications > 0) await settle(mounted.view, mounted.cx)
    await sleep(20)
  }
}

const traced = () =>
  calls
    .filter(([name, args]) => name === "writeTextFile" && args[0].endsWith("/data/effect-gpui-trace.log"))
    .map(([, args]) => args[1])
    .join("\n")

const ticks = dropsFirstTimer((ms) => ms === 0)
const long = mount(finishing("Long", Effect.forEach(Array.from({ length: 10000 }), () => Effect.yieldNow, { discard: true })), ticks.cx)
await converge(long, "a long run whose own zero-delay timer is lost")
assert.equal(ticks.dropped.count, 1)
long.view.close(long.cx)

const sleeps = dropsFirstTimer((ms) => ms > 0)
const sleeper = mount(finishing("Sleeper", Effect.sleep("20 millis")), sleeps.cx)
await converge(sleeper, "a sleep whose own timer is lost")
assert.equal(sleeps.dropped.count, 1)
sleeper.view.close(sleeper.cx)

const lostPump = fakeContext()
const spawn = lostPump.spawn
let spawns = 0
lostPump.spawn = (body, opts) => {
  spawns++
  if (spawns === 1) return { cancel() {}, is_done: () => false }
  return spawn(body, opts)
}
const pumped = mount(finishing("Pumped", Effect.void), lostPump)
const start = Date.now()
while (pumped.cx.notifications === 0) {
  if (Date.now() - start > 4000) throw new Error("timed out waiting for a view whose render task never ran to notify")
  pumped.view.render(pumped.cx)
  await sleep(20)
}
assert.equal(spawns, 2, "the render task is started again, once")
pumped.view.close(pumped.cx)

await sleep(100)
const written = traced()
for (const line of [/ Long rescued tick \d+ms late/, / Sleeper rescued sleep \d+ms late/, / Pumped pump-restarted \d+ms without running/]) {
  assert.match(written, line)
}

console.log("rescue: a lost zero-delay tick, a lost sleep and a lost render task are restarted and traced")
