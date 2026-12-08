import { Command, Effect, Gpui, GpuiCommand, Herdr, Schema, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"

const HEADER_H = 41
const ROW_H = 46
const BOTTOM_PAD = 10

const Provider = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  missing: Schema.optional(Schema.NullOr(Schema.Boolean)),
  what: Schema.optional(Schema.NullOr(Schema.String)),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  week: Schema.optional(Schema.NullOr(Schema.Number)),
  month: Schema.optional(Schema.NullOr(Schema.Number))
})

const Spend = Schema.Struct({
  error: Schema.optional(Schema.NullOr(Schema.Unknown)),
  providers: Schema.optional(Schema.NullOr(Schema.Array(Provider)))
})

const State = UiSchema.TaggedEnum({
  Loading: {},
  Error: {},
  Loaded: { providers: Schema.Array(Provider) }
})

const Message = UiSchema.TaggedEnum({
  Polled: {},
  Fetched: { spend: Spend },
  FetchFailed: {}
})

const Model = Schema.Struct({
  state: State,
  px: Schema.Number
})

const Fetch = Command.make("Fetch", {}, () =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    const result = yield* Herdr.exec(
      `${home}/.local/share/fnm/aliases/default/bin/node`,
      [`${home}/.config/herdr-app/tools/ai-spend.mjs`],
      { timeout: 40000 }
    )
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Spend))(result.stdout)
  }).pipe(
    Effect.match({
      onSuccess: (spend) => Message.Fetched({ spend }),
      onFailure: () => Message.FetchFailed()
    })
  ))

const initial = Model.make({ state: State.Loading(), px: 0 })

const resize = (px = 0) => GpuiCommand.run("layout.resize", { id: "ai-spend", px })

const usd = (v = Number.NaN) =>
  Number.isNaN(v) ? "?" : v > 0 && v < 0.01 ? "< $0.01" : `$${v < 10 ? v.toFixed(2) : Math.round(v)}`
const span = (v = Number.NaN) => usd(v)

const providersOf = (model = initial) => (model.state._tag === "Loaded" ? model.state.providers : [])

const heightOf = (model = initial) => {
  const rows = providersOf(model).length
  return HEADER_H + (rows ? rows * ROW_H + BOTTOM_PAD : 0)
}

const AiSpend = Gpui.component({ name: "AiSpend", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(Fetch.make({})),
  update: ($, message) => {
    const step = Message.match(message, {
      Polled: () => $.run(Fetch.make({})),
      Fetched: ({ spend }) =>
        $.evolve({
          state: spend.error ? State.Error() : State.Loaded({ providers: spend.providers ?? [] })
        }),
      FetchFailed: () => $.evolve({ state: State.Error() })
    })
    const px = heightOf(step.model)
    return px === step.model.px ? step : step.evolve({ px }).run(resize(px))
  },
  subscriptions: () => [
    Subscription.make("poll", Stream.tick("5 minutes").pipe(Stream.drop(1), Stream.map(() => Message.Polled())))
  ],
  view: (h, model) => {
    const muted = Gpui.themed((t) => t.muted)
    const list = providersOf(model)
    const month = list.reduce((a, p) => a + (p.month ?? 0), 0)
    const known = list.some((p) => p.month != null)
    const summary = model.state._tag === "Loading"
      ? "Loading"
      : model.state._tag === "Error"
      ? "Unavailable"
      : known
      ? `this month ${usd(month)}`
      : ""
    return h.col.w_full().size_full().bg(Gpui.themed((t) => t.chrome)).border_t(1)
      .border_color(Gpui.themed((t) => t.border))
      .children(
        h.row.key("spend-header").px(16).h(HEADER_H).pt(14).pb(5).flex_none().gap(8).items_center().children(
          h.div.flex_1().text_size(12).font_medium().text_color(muted).children("AI spend"),
          h.div.text_size(12).text_color(muted).children(summary)
        ),
        ...list.map((p) => {
          const detail = p.missing ? `${p.what ?? "key"} missing` : p.error ? p.error : `month ${span(p.month ?? undefined)}`
          return h.col.key(`sp-${p.id}`).h(ROW_H).mx(8).px(8).gap(3).justify_center().children(
            h.row.gap(6).items_baseline().children(
              h.div.flex_1().text_size(13)
                .text_color(p.missing ? muted : Gpui.themed((t) => t.foreground)).children(p.name),
              !p.missing && !p.error &&
                h.div.text_size(14).font_semibold().text_color(Gpui.themed((t) => t.foreground))
                  .children(span(p.week ?? undefined))
            ),
            h.div.text_size(11.5).truncate().text_color(p.error ? Gpui.themed((t) => t.ansi3) : muted).children(detail)
          )
        })
      )
  }
})

export { AiSpend }
