import assert from "node:assert/strict"
import { mountView, realSetTimeout, textOf, until } from "./support.mjs"

const { Gpui, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs")).loadBundle()

const Message = UiSchema.TaggedEnum({ Ticked: {} })

const Clock = Gpui.component({
  name: "Clock",
  model: Schema.Struct({ ticks: Schema.Number }),
  message: Message
}).make({
  init: () => ({ ticks: 0 }),
  update: { Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1 }) },
  subscriptions: () => [
    Subscription.make("clock", Stream.tick("5 millis").pipe(Stream.map(() => Message.Ticked())))
  ],
  view: (h, model) => h.col.children(`ticks ${model.ticks}`)
})

const { cx, view } = await mountView(Gpui.view(Clock))
const ticks = () => {
  const match = /ticks (\d+)/.exec(textOf(view.render(cx)))
  return match === null ? 0 : Number(match[1])
}

await until(() => ticks() >= 3, "three ticks of the Subscription")
assert.ok(cx.afters >= 2, `the Subscription's sleeps went through cx.timer.after, got ${cx.afters}`)

const counted = ticks()
view.close(cx)
await new Promise((resolve) => realSetTimeout(resolve, 30))
const afters = cx.afters
await new Promise((resolve) => realSetTimeout(resolve, 40))
assert.equal(cx.afters, afters, "closing the view stops the Subscription's timers")
console.log(`subscription: ${counted} ticks on ${afters} cx timers, stopped on close`)
