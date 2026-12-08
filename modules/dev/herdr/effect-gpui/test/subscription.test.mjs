import assert from "node:assert/strict"
import { mountView, realSetTimeout, textOf, until } from "./support.mjs"

const { Command, Effect, Gpui, HerdrState, Schema, Stream, Subscription, UiSchema } = await (await import("./support.mjs"))
  .loadBundle()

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
const Gate = UiSchema.TaggedEnum({ Started: { live: Schema.Boolean }, Ticked: {}, Kept: {} })
const Start = Command.make("Gated.start", {}, () => Effect.succeed(Gate.Started({ live: true })))
const Gated = Gpui.component({
  name: "Gated",
  model: Schema.Struct({ live: Schema.Boolean, visible: Schema.Boolean, ticks: Schema.Number, kept: Schema.Number }),
  message: Gate
}).make({
  init: ($) => $.set({ live: false, visible: true, ticks: 0, kept: 0 }).run(Start.make({})),
  update: {
    Started: ($, { live }) => $.evolve({ live }),
    Ticked: ($) => $.evolve({ ticks: $.model.ticks + 1, live: $.model.ticks + 1 < 3 }),
    Kept: ($) => $.evolve({ kept: $.model.kept + 1 })
  },
  subscriptions: ({ model }) => [
    model.live && model.visible &&
    Subscription.make("gated.tick", Stream.tick("5 millis").pipe(Stream.map(() => Gate.Ticked()))),
    Subscription.make("gated.kept", Stream.tick("5 millis").pipe(Stream.map(() => Gate.Kept()))),
    false,
    null,
    undefined
  ],
  view: (h, model) => h.col.children(`live ${model.live} ticks ${model.ticks} kept ${model.kept}`)
})
const gated = await mountView(Gpui.view(Gated))
const gatedText = () => textOf(gated.view.render(gated.cx))
const gatedTicks = () => Number(/ticks (\d+)/.exec(gatedText())[1])
const gatedKept = () => Number(/kept (\d+)/.exec(gatedText())[1])
await until(() => gatedTicks() >= 3, "ticks of a Subscription added once Started sets live")
await until(() => /live false/.test(gatedText()), "the third tick to clear live")
const keptAtStop = gatedKept()
await new Promise((resolve) => realSetTimeout(resolve, 60))
assert.equal(gatedTicks(), 3, "removing the Subscription stops its ticks")
assert.ok(gatedKept() > keptAtStop, "a Subscription kept across model changes keeps running")
gated.view.close(gated.cx)

const ticker = await mountView(Gpui.view(Clock))
const tickerTicks = () => Number(/ticks (\d+)/.exec(textOf(ticker.view.render(ticker.cx)))[1])
await until(() => tickerTicks() >= 2, "the ticker to tick")
const overlay = await mountView(Gpui.view(Beating))
const beforeDrop = tickerTicks()
await until(() => tickerTicks() >= beforeDrop + 2, "the ticker to sleep on the newest view's timers")
overlay.cx.drop()
const afterDrop = tickerTicks()
await until(
  () => tickerTicks() >= afterDrop + 3,
  "the ticker to keep ticking after a view it never belonged to is released without close"
)
overlay.view.close(overlay.cx)
ticker.view.close(ticker.cx)
console.log(`subscription: ${counted} ticks on ${afters} cx timers and HerdrState.every, stopped on close; gated ticks start on live and stop when removed; timers survive a released view`)
