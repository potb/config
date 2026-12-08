import assert from "node:assert/strict"
import { mountView, realSetTimeout, textOf, until } from "./support.mjs"

const { Gpui, HerdrState, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs")).loadBundle()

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

const Beat = UiSchema.TaggedEnum({ Beat: {} })
const Beating = Gpui.component({
  name: "Beating",
  model: Schema.Struct({ beats: Schema.Number }),
  message: Beat
}).make({
  init: () => ({ beats: 0 }),
  update: { Beat: ($) => $.evolve({ beats: $.model.beats + 1 }) },
  subscriptions: () => [HerdrState.every("beat", "5 millis", Beat.Beat(), { whenVisible: true })],
  view: (h, model) => h.col.children(`beats ${model.beats}`)
})
const beating = await mountView(Gpui.view(Beating))
const beats = () => Number(/beats (\d+)/.exec(textOf(beating.view.render(beating.cx)))[1])
await until(() => beats() >= 3, "three beats of HerdrState.every")
assert.ok(beating.cx.afters >= 3, `HerdrState.every sleeps on cx timers, got ${beating.cx.afters}`)
beating.view.close(beating.cx)
await new Promise((resolve) => realSetTimeout(resolve, 30))
const beatAfters = beating.cx.afters
await new Promise((resolve) => realSetTimeout(resolve, 40))
assert.equal(beating.cx.afters, beatAfters, "closing the view stops HerdrState.every")
console.log(`subscription: ${counted} ticks on ${afters} cx timers and HerdrState.every, stopped on close`)
