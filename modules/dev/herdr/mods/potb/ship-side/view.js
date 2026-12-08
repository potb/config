import { Clock, Command, Component, Effect, Gpui, GpuiCommand, Herdr, Schema, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"
import { due, isStale, staleLabel } from "../stale.js"

const SHIP_EVERY = 90000
const LINEAR_EVERY = 180000
const SLACK = 8000
const SCAN_TIMEOUT = 60000
const HEADER_H = 41
const BORDER = 1
const LABEL_H = 30
const LINE_H = 18
const CHARS_PER_LINE = 64
const MAX_LINES = 3
const MORE_H = 28
const NOTE_H = 26
const BOTTOM_PAD = 10
const CI_STUCK_MIN = 20
const STALE_MIN = 10
const REASON = new Map([
  ["conflict", "conflict"],
  ["red", "CI red"],
  ["cancelled-required", "cancelled"],
  ["pending-long", "CI pending"],
  ["draft-forgotten", "old draft"],
  ["ready-unmerged", "unmerged"],
  ["stack-waiting", "stack"]
])
const PLURAL = new Map([
  ["conflict", "conflicts"],
  ["red", "CI red"],
  ["pending-long", "CI pending"]
])

const Pr = Schema.Struct({
  number: Schema.Number,
  ticket: Schema.optional(Schema.NullOr(Schema.String)),
  ticketTitle: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  reason: Schema.optional(Schema.NullOr(Schema.String)),
  isDraft: Schema.optional(Schema.NullOr(Schema.Boolean)),
  ciRunningMin: Schema.optional(Schema.NullOr(Schema.Number)),
  idleH: Schema.optional(Schema.NullOr(Schema.Number)),
  ageH: Schema.optional(Schema.NullOr(Schema.Number)),
  linearUrl: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String))
})

const Prs = Schema.Struct({
  ts: Schema.optional(Schema.NullOr(Schema.Number)),
  prs: Schema.optional(Schema.NullOr(Schema.Array(Pr)))
})

const Issue = Schema.Struct({
  identifier: Schema.String,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.optional(Schema.NullOr(Schema.String))
})

const Blocker = Schema.Struct({
  issue: Issue,
  blocksTransitively: Schema.optional(Schema.NullOr(Schema.Number))
})

const Project = Schema.Struct({
  rootBlockers: Schema.optional(Schema.NullOr(Schema.Array(Blocker))),
  noPr: Schema.optional(Schema.NullOr(Schema.Array(Issue))),
  startable: Schema.optional(Schema.NullOr(Schema.Array(Issue))),
  stale: Schema.optional(Schema.NullOr(Schema.Array(Issue)))
})

const Linear = Schema.Struct({
  projects: Schema.optional(Schema.NullOr(Schema.Array(Project)))
})

const Event = Schema.Struct({
  title: Schema.String,
  body: Schema.optional(Schema.String)
})

const ScanOutput = Schema.Struct({
  ok: Schema.optional(Schema.Boolean),
  events: Schema.optional(Schema.NullOr(Schema.Array(Event)))
})

const Message = UiSchema.TaggedEnum({
  Polled: {},
  ScanTicked: { now: Schema.Number },
  Ticked: { now: Schema.Number },
  Loaded: { prs: Schema.NullOr(Prs), linear: Schema.NullOr(Linear) },
  Scanned: { events: Schema.Array(Event), linear: Schema.Boolean, at: Schema.Number },
  Toggled: { id: Schema.String },
  RowClicked: { url: Schema.String },
  BodySized: { height: Schema.Number },
  ContentSized: { height: Schema.Number }
})

const Model = Schema.Struct({
  prs: Schema.NullOr(Prs),
  linear: Schema.NullOr(Linear),
  loaded: Schema.Boolean,
  expanded: Schema.Array(Schema.String),
  scanning: Schema.Boolean,
  scanned: Schema.Struct({ ship: Schema.Number, linear: Schema.Number }),
  contentH: Schema.Number,
  viewH: Schema.NullOr(Schema.Number),
  now: Schema.Number,
  px: Schema.Number
})

const initial = Model.make({
  prs: null,
  linear: null,
  loaded: false,
  expanded: [],
  scanning: false,
  scanned: { ship: 0, linear: 0 },
  contentH: 0,
  viewH: null,
  now: 0,
  px: BORDER + HEADER_H
})

const Hex = Schema.TemplateLiteral(["#", Schema.String])

const hex = Schema.decodeUnknownSync(Hex)

const readText = (name = "") =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    const text = yield* Herdr.readTextFile(`${home}/.config/herdr-app/data/ship-core/${name}`)
    return text || null
  }).pipe(Effect.orElseSucceed(() => null))

const readPrs = readText("prs.json").pipe(
  Effect.flatMap((text) => (text ? Schema.decodeUnknownEffect(Schema.fromJsonString(Prs))(text) : Effect.succeed(null))),
  Effect.orElseSucceed(() => null)
)

const readLinear = readText("linear.json").pipe(
  Effect.flatMap((text) => (text ? Schema.decodeUnknownEffect(Schema.fromJsonString(Linear))(text) : Effect.succeed(null))),
  Effect.orElseSucceed(() => null)
)

const ReadData = Command.make("ReadData", {}, () =>
  Effect.gen(function*() {
    const prs = yield* readPrs
    const linear = yield* readLinear
    return Message.Loaded({ prs, linear })
  }))

const Scan = Command.make("Scan", { args: { linear: Schema.Boolean } }, ({ linear }) =>
  Effect.gen(function*() {
    const home = yield* Herdr.home
    const result = yield* Herdr.exec("python3", ["-I", `${home}/.config/herdr-app/tools/scan-ship.py`, ...(linear ? ["--linear"] : [])], {
      timeout: SCAN_TIMEOUT
    })
    if (result.code !== 0) return []
    const output = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ScanOutput))(result.stdout)
    return output.ok ? output.events ?? [] : []
  }).pipe(
    Effect.orElseSucceed(() => []),
    Effect.flatMap((events) =>
      Effect.map(Clock.currentTimeMillis, (at) => Message.Scanned({ events, linear, at }))
    )
  ))

const OpenUrl = Command.make("OpenUrl", { args: { url: Schema.String } }, ({ url }) =>
  Effect.gen(function*() {
    const shown = yield* Herdr.window
    yield* Herdr.exec(shown?.platform === "macos" ? "open" : "xdg-open", [url])
  }).pipe(
    Effect.ignore,
    Effect.as(Component.noop)
  ))

const noIssue = Issue.make({ identifier: "" })

const noPr = Pr.make({ number: 0 })

const resize = (px = BORDER + HEADER_H) => GpuiCommand.run("layout.resize", { id: "ship-side", px })

const tone = {
  muted: Gpui.themed((t) => t.muted),
  dim: Gpui.themed((t) => t.dim),
  foreground: Gpui.themed((t) => t.foreground),
  accent: Gpui.themed((t) => t.accent),
  blocked: Gpui.themed((t) => t.blocked),
  working: Gpui.themed((t) => t.working),
  done: Gpui.themed((t) => t.done),
  ansi3: Gpui.themed((t) => t.ansi3)
}

const age = (h = 0) => (h >= 48 ? `${Math.round(h / 24)}d` : h >= 1 ? `${Math.round(h)}h` : `${Math.max(1, Math.round(h * 60))}m`)
const shortTitle = (s = "") => String(s).replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "")
const plural = (n = 0, word = "") => `${n} ${word}${n === 1 ? "" : "s"}`

function wrapTitle(s = "") {
  const words = String(s).split(/\s+/).filter(Boolean)
  const lines = [""]
  for (const w of words) {
    const cur = lines[lines.length - 1] ?? ""
    if (!cur) lines[lines.length - 1] = w
    else if (cur.length + 1 + w.length <= CHARS_PER_LINE) lines[lines.length - 1] = `${cur} ${w}`
    else lines.push(w)
  }
  if (lines.length <= MAX_LINES) return { text: lines.join(" "), lines: lines.length }
  const kept = lines.slice(0, MAX_LINES)
  const last = (kept[MAX_LINES - 1] ?? "").split(" ")
  while (last.length > 1 && last.join(" ").length + 3 > CHARS_PER_LINE) last.pop()
  kept[MAX_LINES - 1] = `${last.join(" ").replace(/[,;:]$/, "")}...`
  return { text: kept.join(" "), lines: MAX_LINES }
}

const stateOf = (model = initial) => {
  if (!model.loaded) return "loading"
  if (!model.prs) return "error"
  return isStale(model.prs.ts ?? 0, model.now, STALE_MIN * 60000) ? "stale" : "ok"
}

const pxOf = (model = initial) => BORDER + HEADER_H + (stateOf(model) === "error" ? NOTE_H : 0) + model.contentH

const sections = (model = initial) => {
  const projects = model.linear?.projects ?? []
  const roots = projects.flatMap((p) => p.rootBlockers ?? [])
  const mine = model.prs?.prs ?? []
  const prOf = new Map(mine.filter((p) => p.ticket).map((p) => [p.ticket, p]))
  const blocks = new Map(roots.map((b) => [b.issue.identifier, b.blocksTransitively ?? 0]))
  const noPrIssues = projects.flatMap((p) => p.noPr ?? [])
  const startable = projects.flatMap((p) => p.startable ?? [])
  const stale = projects.flatMap((p) => p.stale ?? [])
  const issues = new Map([...roots.map((b) => b.issue), ...noPrIssues, ...startable, ...stale].map((i) => [i.identifier, i]))
  const seen = new Set()

  const item = (ident = "", issue = noIssue, pr = noPr) => {
    if (ident) seen.add(ident)
    const ci = pr.ciRunningMin
    const title = issue.title ?? pr.ticketTitle ?? shortTitle(pr.title ?? "")
    return {
      key: `pr-${pr.number}`,
      wrap: wrapTitle(title),
      ref: [ident, `#${pr.number}`].filter(Boolean).join("  "),
      reason: pr.reason ?? null,
      draft: Boolean(pr.isDraft),
      blocks: blocks.get(ident) ?? 0,
      age: pr.ageH ?? 0,
      meta: ci != null
        ? { text: `CI ${age(ci / 60)}`, color: ci >= CI_STUCK_MIN ? tone.blocked : tone.working }
        : pr.idleH != null
        ? { text: `idle ${age(pr.idleH)}`, color: tone.muted }
        : null,
      url: pr.linearUrl ?? pr.url
    }
  }
  const byImpact = (a = { blocks: 0, age: 0 }, b = { blocks: 0, age: 0 }) => b.blocks - a.blocks || b.age - a.age

  const stuck = mine.filter((p) => p.reason).map((p) => item(p.ticket ?? undefined, issues.get(p.ticket ?? ""), p)).sort(byImpact)
  const blockers = roots.map((b) => b.issue)
    .filter((i) => !seen.has(i.identifier) && prOf.has(i.identifier))
    .map((i) => item(i.identifier, i, prOf.get(i.identifier))).sort(byImpact)
  const flight = mine.filter((p) => !p.reason && !(p.ticket && seen.has(p.ticket)))
    .map((p) => item(p.ticket ?? undefined, issues.get(p.ticket ?? ""), p)).sort((a, b) => a.age - b.age)
  const reasons = new Set(stuck.map((i) => i.reason))
  const shared = reasons.size === 1 && stuck.length > 1 ? ([...reasons][0] ?? null) : null
  const label = shared ? `Needs you, ${PLURAL.get(shared) ?? REASON.get(shared) ?? shared}` : "Needs you"
  return [
    { id: "prs", label, color: tone.blocked, max: 5, items: stuck, hideReason: shared },
    { id: "blockers", label: "Blocking others", color: tone.ansi3, max: 3, items: blockers, hideReason: null },
    { id: "flight", label: "In flight", color: tone.muted, max: 5, items: flight, hideReason: null }
  ].filter((s) => s.items.length > 0)
}

const chip = Gpui.helper((h) => (text = "", color = tone.muted, strong = false) => {
  const base = h.div.flex_none().px(6).h(18).flex().items_center().rounded(5).text_size(11)
    .bg(Gpui.themed((t) => hex(`${color.resolve(t)}33`)))
    .text_color(Gpui.themed((t) => Gpui.mix(color.resolve(t), t.foreground, 0.45)))
  return strong ? base.font_semibold().children(text) : base.children(text)
})

const note = Gpui.helper((h) => (id = "", text = "", color = tone.muted) =>
  h.div.id(id).h(NOTE_H).px(16).flex().items_center().text_size(12).text_color(color).children(text)
)

const ShipSide = Gpui.component({ name: "ShipSide", model: Model, message: Message }).make({
  init: ($) => $.set(initial).run(ReadData.make({}), resize(initial.px)),
  update: ($, message) => {
    const step = Message.match(message, {
      Polled: () => $.run(ReadData.make({})),
      ScanTicked: ({ now }) => {
        const next = $.evolve({ now })
        const { scanned, scanning } = $.model
        if (scanning || !due(scanned.ship, now, SHIP_EVERY - SLACK)) return next
        const linear = due(scanned.linear, now, LINEAR_EVERY - SLACK)
        return next.evolve({ scanning: true }).run(Scan.make({ linear }))
      },
      Ticked: ({ now }) => $.evolve({ now }),
      Loaded: ({ linear, prs }) => $.evolve({ prs, linear, loaded: true }),
      Scanned: ({ at, events, linear }) =>
        $.evolve({
          scanning: false,
          scanned: { ship: at, linear: linear ? at : $.model.scanned.linear }
        }).run(
          ...events.map((ev) => GpuiCommand.notify(ev.body === undefined ? { title: ev.title, level: "warning" } : { title: ev.title, body: ev.body, level: "warning" })),
          ReadData.make({})
        ),
      Toggled: ({ id }) =>
        $.evolve({ expanded: $.model.expanded.includes(id) ? $.model.expanded.filter((e) => e !== id) : [...$.model.expanded, id] }),
      RowClicked: ({ url }) => $.run(OpenUrl.make({ url })),
      BodySized: ({ height }) => $.evolve({ viewH: height }),
      ContentSized: ({ height }) => $.evolve({ contentH: height })
    })
    const px = pxOf(step.model)
    return px === step.model.px ? step : step.evolve({ px }).run(resize(px))
  },
  subscriptions: () => [
    Subscription.make("load", Stream.tick("15 seconds").pipe(Stream.drop(1), Stream.map(() => Message.Polled()))),
    Subscription.make(
      "scan",
      Stream.tick("2 seconds").pipe(
        Stream.mapEffect(() => Clock.currentTimeMillis),
        Stream.map((now) => Message.ScanTicked({ now }))
      )
    ),
    Subscription.make(
      "clock",
      Stream.tick("1 minute").pipe(
        Stream.mapEffect(() => Clock.currentTimeMillis),
        Stream.map((now) => Message.Ticked({ now }))
      )
    )
  ],
  view: (h, model) => {
    const st = stateOf(model)
    const secs = st === "error" ? [] : sections(model)
    const count = (id = "") => secs.find((s) => s.id === id)?.items.length ?? 0
    const parts = [
      count("prs") && `${count("prs")} stuck`,
      count("blockers") && plural(count("blockers"), "blocker"),
      count("flight") && `${count("flight")} in flight`
    ].filter(Boolean)
    const summary = st === "loading" ? { text: "Loading", color: tone.muted }
      : st === "error" ? { text: "Scan failed", color: tone.ansi3 }
      : st === "stale" ? { text: staleLabel(model.prs?.ts ?? 0, model.now, STALE_MIN * 60000) ?? "stale", color: tone.ansi3 }
      : parts.length ? { text: parts.join(", "), color: tone.muted }
      : { text: "All clear", color: tone.done }
    const scrolls = model.contentH > (model.viewH ?? Infinity)
    const body = h.col.id("ship-body").flex_1().min_h(0).on("size_change", (e) => Message.BodySized({ height: Math.ceil(e.height) }))
    const scrolled = scrolls ? body.overflow_y_scrollbar() : body.overflow_y_scroll()
    const faded = st === "stale" ? scrolled.opacity(0.55) : scrolled
    const padded = secs.length > 0 || (st !== "error" && st !== "loading" && !model.linear)
    const content = h.col.id("ship-content").flex_none().w_full()
      .on("size_change", (e) => Message.ContentSized({ height: Math.ceil(e.height) }))
    const sized = padded ? content.pb(BOTTOM_PAD) : content
    return h.col.w_full().size_full().bg(Gpui.themed((t) => t.chrome)).border_t(BORDER)
      .border_color(Gpui.themed((t) => t.border))
      .children(
        h.row.id("ship-header").px(16).h(HEADER_H).pt(14).pb(5).flex_none().gap(8).items_center().children(
          h.div.flex_1().text_size(12).font_medium().text_color(tone.muted).children("Shipping"),
          h.div.text_size(12).text_color(summary.color).children(summary.text)
        ),
        st === "error" && note("ship-error", "Shipping data could not be read", tone.muted),
        faded.children(
          sized.children(
            ...secs.map((s) => {
              const overflow = s.items.length > s.max
              const open = model.expanded.includes(s.id)
              const hidden = open ? 0 : s.items.slice(s.max).reduce((n, i) => n + i.blocks, 0)
              const shown = open ? s.items.length : Math.min(s.items.length, s.max)
              const header = h.row.key(`sec-${s.id}`).id(`sec-${s.id}`).h(LABEL_H).pt(8).mx(8).px(8).gap(6).items_center().text_size(12).font_medium()
              const toggle = Message.Toggled({ id: s.id })
              return h.col.key(s.id).children(
                (overflow ? header.cursor_pointer().on("click", toggle) : header).children(
                  h.div.truncate().text_color(s.color).children(s.label),
                  h.div.text_color(tone.muted).children(String(s.items.length)),
                  h.div.flex_1(),
                  hidden > 0 && h.div.text_color(tone.muted).children(`blocks ${hidden} more`),
                  overflow && h.svg.src(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(tone.dim)
                ),
                ...s.items.slice(0, shown).map((it) => {
                  const showReason = Boolean(it.reason) && it.reason !== s.hideReason
                  const url = it.url
                  return h.row.key(it.key).id(it.key).py(7).mx(8).px(8).gap(8).items_center().rounded(8).cursor_pointer()
                    .on("click", () => (url ? Message.RowClicked({ url }) : undefined))
                    .children(
                      h.col.flex_1().min_w(0).gap(3).children(
                        h.div.whitespace_normal().text_size(13).line_height(`${LINE_H}px`).text_color(tone.foreground).children(it.wrap.text),
                        h.row.gap(6).items_center().text_size(12).children(
                          h.div.flex_none().text_color(tone.muted).children(it.ref),
                          h.div.flex_1(),
                          it.blocks > 0 && chip(`blocks ${it.blocks}`, tone.ansi3, true),
                          showReason && it.reason && chip(REASON.get(it.reason) ?? it.reason, tone.blocked, false),
                          !it.reason && it.draft && chip("draft", tone.muted, false),
                          it.meta && h.div.flex_none().text_color(it.meta.color).children(it.meta.text)
                        )
                      )
                    )
                }),
                overflow && h.row.key(`more-${s.id}`).id(`more-${s.id}`).h(MORE_H).mx(8).px(8).items_center().rounded(6).cursor_pointer()
                  .on("click", toggle)
                  .children(h.div.text_size(12).text_color(tone.accent).children(open ? "Show fewer" : `${s.items.length - s.max} more`))
              )
            }),
            st !== "error" && st !== "loading" && !model.linear && note("lin-missing", "Linear data unavailable", tone.ansi3)
          )
        )
      )
  }
})

export { ShipSide }
