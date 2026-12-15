import { Clock, Command, Effect, Gpui, GpuiCommand, Herdr, Schema, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"
import { staleLabel } from "../stale.js"

const HEADER_H = 34
const ACCOUNT_H = 22
const ROW_H = 20
const BOTTOM_PAD = 8
const STALE_MS = 16 * 60000

const Limit = Schema.Struct({
  label: Schema.String,
  percent: Schema.Number,
  resetsAt: Schema.optional(Schema.NullOr(Schema.String)),
  windowH: Schema.optional(Schema.NullOr(Schema.Number)),
  active: Schema.optional(Schema.NullOr(Schema.Boolean))
})

const Account = Schema.Struct({
  name: Schema.String,
  limits: Schema.optional(Schema.NullOr(Schema.Array(Limit))),
  error: Schema.optional(Schema.NullOr(Schema.String)),
  staleError: Schema.optional(Schema.Unknown),
  ts: Schema.optional(Schema.NullOr(Schema.Number))
})

const Usage = Schema.Struct({
  accounts: Schema.Array(Account)
})

const Message = UiSchema.TaggedEnum({
  Polled: {},
  Scanned: { usage: Usage, at: Schema.Number },
  ScanFailed: { at: Schema.Number },
  Ticked: { now: Schema.Number }
})

const Model = Schema.Struct({
  usage: Schema.NullOr(Usage),
  failed: Schema.Boolean,
  at: Schema.Number,
  now: Schema.Number,
  px: Schema.Number
})

const ScanUsage = Command.make("ScanUsage", {}, () =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    const result = yield* Herdr.exec("python3", ["-I", `${home}/.config/herdr-app/tools/scan-usage.py`], {
      timeout: 30000
    })
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Usage))(result.stdout)
  }).pipe(
    Effect.match({ onSuccess: (usage) => usage, onFailure: () => null }),
    Effect.flatMap((usage) =>
      Effect.map(Clock.currentTimeMillis, (at) => (usage ? Message.Scanned({ usage, at }) : Message.ScanFailed({ at })))
    )
  ))

const initial = Model.make({ usage: null, failed: false, at: 0, now: 0, px: HEADER_H })

const resize = (px = HEADER_H) => GpuiCommand.run("layout.resize", { id: "claude-usage", px })

const span = (ms = 0) => {
  if (!(ms > 0)) return "now"
  const h = ms / 3600000
  return h >= 24
    ? `${Math.floor(h / 24)}d ${Math.floor(h % 24)}h`
    : h >= 1
    ? `${Math.floor(h)}h ${Math.floor((ms / 60000) % 60)}m`
    : `${Math.max(1, Math.round(ms / 60000))}m`
}

const until = (iso = "", now = 0) => span(Date.parse(iso) - now)

const elapsed = (resetsAt = "", windowH = 0, now = 0) => {
  const end = Date.parse(resetsAt)
  if (!end || !windowH) return null
  const span = windowH * 3600000
  return Math.min(100, Math.max(0, 100 * (1 - (end - now) / span)))
}

const tone = (percent = 0, resetsAt = "", windowH = 0, now = 0) => {
  if (percent >= 90) return "blocked"
  if (percent >= 80) return "ansi3"
  const pace = elapsed(resetsAt, windowH, now)
  if (pace != null && percent > pace + 10) return "ansi3"
  return "done"
}

const shown = (model = initial) =>
  model.failed || !model.usage
    ? []
    : model.usage.accounts.map((a) => ({
      ...a,
      limits: (a.limits ?? []).filter((l) => l.active !== false || l.percent > 0)
    }))

const heightOf = (model = initial) => {
  const accounts = shown(model)
  const body = accounts.reduce((sum, a) => sum + ACCOUNT_H + Math.max(a.limits.length, a.error ? 1 : 0) * ROW_H, 0)
  return HEADER_H + (body ? body + BOTTOM_PAD : 0)
}

const ClaudeUsage = Gpui.component({ name: "ClaudeUsage", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(ScanUsage.make({}), resize(initial.px)),
  update: ($, message) => {
    const step = Message.match(message, {
      Polled: () => $.run(ScanUsage.make({})),
      Scanned: ({ at, usage }) => $.evolve({ usage, failed: false, at }),
      ScanFailed: ({ at }) => $.evolve({ failed: true, at }),
      Ticked: ({ now }) => $.evolve({ now })
    })
    const px = heightOf(step.model)
    return px === step.model.px ? step : step.evolve({ px }).run(resize(px))
  },
  subscriptions: () => [
    Subscription.make("poll", Stream.tick("5 minutes").pipe(Stream.drop(1), Stream.map(() => Message.Polled()))),
    Subscription.make(
      "clock",
      Stream.tick("1 minute").pipe(
        Stream.mapEffect(() => Clock.currentTimeMillis),
        Stream.map((now) => Message.Ticked({ now }))
      )
    )
  ],
  view: (h, model) => {
    const accounts = shown(model)
    const muted = Gpui.themed((t) => t.muted)
    const warn = Gpui.themed((t) => t.ansi3)
    const stale = staleLabel(model.at, model.now, STALE_MS)
    const summary = stale
      ? { text: stale, color: warn }
      : model.failed
      ? { text: "Unavailable", color: warn }
      : !model.usage
      ? { text: "Loading", color: muted }
      : { text: "", color: muted }
    const limitRow = (account = "", l = accounts[0].limits[0]) => {
      const pct = Math.round(l.percent)
      const fill = Math.min(100, Math.max(0, pct))
      const key = tone(l.percent, l.resetsAt ?? "", l.windowH ?? 0, model.now)
      return h.row.key(`u-${account}-${l.label}`).h(ROW_H).px(16).gap(8).items_center().children(
        h.div.w(52).flex_none().truncate().text_size(12).text_color(Gpui.themed((t) => t.foreground)).children(l.label),
        h.row.flex_1().h(4).rounded(2).bg(Gpui.themed((t) => t.hover)).children(
          h.div.w(`${fill}%`).h(4).rounded(2).bg(Gpui.themed((t) => t[key]))
        ),
        h.div.w(34).flex_none().text_right().text_size(12).font_semibold()
          .text_color(Gpui.themed((t) => Gpui.mix(t[key], t.foreground, 0.5)))
          .children(`${pct}%`),
        h.div.w(44).flex_none().text_right().text_size(11).text_color(muted).children(until(l.resetsAt ?? "", model.now))
      )
    }
    const accountBlock = (a = accounts[0]) => {
      const note = a.staleError ? `as of ${span(model.now - (a.ts ?? model.now))} ago` : ""
      const block = h.col.key(`a-${a.name}`).children(
        h.row.h(ACCOUNT_H).px(16).pt(6).gap(8).items_center().children(
          h.div.flex_1().truncate().text_size(11).font_medium().text_color(muted).children(a.name),
          note && h.div.text_size(11).text_color(muted).children(note)
        ),
        a.error && !a.limits.length
          ? h.div.h(ROW_H).px(16).flex().items_center().truncate().text_size(11).text_color(warn).children(a.error)
          : null,
        ...a.limits.map((l) => limitRow(a.name, l))
      )
      return stale ? block.opacity(0.55) : block
    }
    return h.col.w_full().size_full().bg(Gpui.themed((t) => t.chrome)).border_t(1)
      .border_color(Gpui.themed((t) => t.border))
      .children(
        h.row.px(16).h(HEADER_H).pt(12).pb(4).flex_none().gap(8).items_center().children(
          h.div.flex_1().text_size(12).font_medium().text_color(muted).children("Claude usage"),
          h.div.text_size(12).text_color(summary.color).children(summary.text)
        ),
        ...accounts.map(accountBlock)
      )
  }
})

export { ClaudeUsage }
