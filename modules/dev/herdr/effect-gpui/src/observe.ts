import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import type { Scheduler } from "effect/Scheduler"
import * as Scope from "effect/Scope"
import * as Tracer from "effect/Tracer"
import * as MessageLog from "effect/ui/MessageLog"
import * as Renderer from "effect/ui/Renderer"
import { monotonicNow } from "./rescue.ts"

export interface Executor {
  readonly scheduler: Scheduler | undefined
  readonly schedule: (task: () => void) => void
}

export const CurrentExecutor = Context.Reference<Executor>("effect/ui/internal/Executor", {
  defaultValue: () => ({
    scheduler: undefined,
    schedule: (task) => {
      Promise.resolve().then(task)
    }
  })
})

const CurrentTree = Context.Reference<unknown>("effect/ui/internal/CurrentTree", {
  defaultValue: () => undefined
})

export const budgets = { update: 50, view: 50, flush: 200 } as const

export const messagesKept = 200

export const spansKept = 50

export const slowEvery = 10000

const unrunKept = 100

const recentShown = 10

const spansShown = 5

class Ring<A> {
  readonly #size: number
  #items: Array<A> = []
  #start = 0

  constructor(size: number) {
    this.#size = size
  }

  push(item: A): void {
    if (this.#items.length < this.#size) {
      this.#items.push(item)
      return
    }
    this.#items[this.#start] = item
    this.#start = (this.#start + 1) % this.#size
  }

  last(count: number): Array<A> {
    const ordered = [...this.#items.slice(this.#start), ...this.#items.slice(0, this.#start)]
    return ordered.slice(-count)
  }
}

interface Noted {
  readonly at: number
  readonly text: string
}

interface OpenSpan {
  readonly name: string
  readonly at: number
}

interface DoneSpan {
  readonly name: string
  readonly ms: number
  readonly exit: string
}

const tagOf = (value: unknown): string => {
  if (typeof value === "object" && value !== null) {
    const tag = (value as { readonly _tag?: unknown })._tag
    if (typeof tag === "string") return tag
  }
  return typeof value
}

const sourceOf = (source: MessageLog.Source): string => {
  const name = (source as { readonly name?: unknown }).name
  return typeof name === "string" ? `${source._tag}:${name}` : source._tag
}

const firstLine = (text: string): string => (text.split("\n")[0] ?? "").slice(0, 200)

const describe = (entry: MessageLog.Entry): string => {
  const path = "path" in entry ? ` ${entry.path}` : ""
  switch (entry._tag) {
    case "Update":
      return `Update${path} ${sourceOf(entry.source)} ${tagOf(entry.message)}`
    case "Failed":
      return `Failed${path} in ${entry.in}${entry.name === undefined ? "" : ` ${entry.name}`} ${firstLine(Cause.pretty(entry.cause))}`
    case "CommandStarted":
    case "CommandEnded":
    case "CommandDropped":
    case "SubscriptionStarted":
    case "SubscriptionStopped":
    case "MountStarted":
      return `${entry._tag}${path} ${entry.name}`
    case "CommandInterrupted":
      return `${entry._tag}${path} ${entry.name} ${String(entry.reason)}`
    default:
      return `${entry._tag}${path}`
  }
}

const exitOf = (exit: Exit.Exit<unknown, unknown>): string =>
  Exit.isSuccess(exit) ? "ok" : Cause.hasInterruptsOnly(exit.cause) ? "interrupted" : "failed"

const errorText = (error: unknown): string =>
  error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`).slice(0, 1000) : String(error)

class Watched implements Tracer.Span {
  readonly _tag = "Span"
  readonly #inner: Tracer.Span
  readonly #ended: (exit: Exit.Exit<unknown, unknown>) => void

  constructor(inner: Tracer.Span, ended: (exit: Exit.Exit<unknown, unknown>) => void) {
    this.#inner = inner
    this.#ended = ended
  }

  get name(): string {
    return this.#inner.name
  }
  get spanId(): string {
    return this.#inner.spanId
  }
  get traceId(): string {
    return this.#inner.traceId
  }
  get parent(): Tracer.Span["parent"] {
    return this.#inner.parent
  }
  get annotations(): Tracer.Span["annotations"] {
    return this.#inner.annotations
  }
  get status(): Tracer.SpanStatus {
    return this.#inner.status
  }
  get attributes(): ReadonlyMap<string, unknown> {
    return this.#inner.attributes
  }
  get links(): ReadonlyArray<Tracer.SpanLink> {
    return this.#inner.links
  }
  get sampled(): boolean {
    return this.#inner.sampled
  }
  get kind(): Tracer.SpanKind {
    return this.#inner.kind
  }
  end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    const open = this.#inner.status._tag !== "Ended"
    this.#inner.end(endTime, exit)
    if (open) this.#ended(exit)
  }
  attribute(key: string, value: unknown): void {
    this.#inner.attribute(key, value)
  }
  event(name: string, startTime: bigint, attributes?: Record<string, unknown>): void {
    this.#inner.event(name, startTime, attributes)
  }
  addLinks(links: ReadonlyArray<Tracer.SpanLink>): void {
    this.#inner.addLinks(links)
  }
}

export interface Observer {
  readonly layer: Layer.Layer<never>
  readonly attach: () => void
  readonly lastUpdateAt: () => number
  readonly unrunSince: () => number | undefined
  readonly flushMovedAt: () => number
  readonly summary: () => string
  readonly close: () => void
}

export const makeObserver = (report: (kind: string, detail: string) => void): Observer => {
  const messages = new Ring<Noted>(messagesKept)
  let updates = 0
  let failures = 0
  let updatedAt = 0
  let noted = 0
  let notedAt = 0

  const flushes = {
    queued: 0,
    ran: 0,
    done: 0,
    threw: 0,
    running: undefined as number | undefined,
    movedAt: 0,
    unrun: [] as Array<number>
  }
  const pairs = { before: 0, after: 0, open: undefined as number | undefined, attached: false }
  const scope = Scope.makeUnsafe()
  let closed = false

  const open = new Set<OpenSpan>()
  const done = new Ring<DoneSpan>(spansKept)

  let slowAt = -Infinity
  let slowSkipped = 0

  const age = (now: number, at: number): string => `${((now - at) / 1000).toFixed(1)}s`

  const summary = (): string => {
    const now = monotonicNow()
    const unrun = flushes.unrun[0]
    const flushPart = `flush tasks queued ${flushes.queued} ran ${flushes.ran} done ${flushes.done} threw ${flushes.threw}` +
      `, in flight ${flushes.running === undefined ? "no" : age(now, flushes.running)}` +
      (unrun === undefined ? "" : `, unrun for ${age(now, unrun)}`)
    const pairPart = pairs.attached
      ? `onFlush before ${pairs.before} after ${pairs.after}${pairs.open === undefined ? "" : `, open for ${age(now, pairs.open)}`}`
      : "onFlush not attached"
    const messagePart = `messages ${noted}, updates ${updates}, failures ${failures}, last update ${
      updatedAt === 0 ? "never" : `${age(now, updatedAt)} ago`
    }, last message ${notedAt === 0 ? "never" : `${age(now, notedAt)} ago`}`
    const openPart = [...open].slice(-spansShown).map((span) => `${span.name} ${age(now, span.at)}`)
    const donePart = done.last(spansShown).map((span) => `${span.name} ${Math.round(span.ms)}ms ${span.exit}`)
    const recent = messages.last(recentShown).map((entry) => `-${age(now, entry.at)} ${entry.text}`)
    return `${flushPart}; ${pairPart}; ${messagePart}; spans open [${openPart.join(", ")}] done [${donePart.join(", ")}]; recent [${
      recent.join("; ")
    }]`
  }

  const record = (entry: MessageLog.Entry): void => {
    try {
      const now = monotonicNow()
      noted++
      notedAt = now
      if (entry._tag === "Update") {
        updates++
        updatedAt = now
      }
      const text = describe(entry)
      messages.push({ at: now, text })
      if (entry._tag === "Failed") {
        failures++
        report("failed-in", text)
      }
    } catch {
      return
    }
  }

  const messageLog = Layer.effect(
    MessageLog.MessageLog,
    Effect.map(Effect.service(MessageLog.MessageLog), (outer): MessageLog.MessageLog => ({
      enabled: true,
      record: (entry) => {
        record(entry)
        if (outer.enabled) outer.record(entry)
      }
    }))
  )

  const tracer = Layer.effect(
    Tracer.Tracer,
    Effect.map(Effect.service(Tracer.Tracer), (outer) =>
      Tracer.make({
        span(options) {
          const inner = outer.span(options)
          const opened: OpenSpan = { name: options.name, at: monotonicNow() }
          open.add(opened)
          attach()
          return new Watched(inner, (exit) => {
            open.delete(opened)
            done.push({ name: opened.name, ms: monotonicNow() - opened.at, exit: exitOf(exit) })
          })
        },
        ...(outer.context === undefined ? {} : { context: outer.context })
      }))
  )

  const executor = Layer.effect(
    CurrentExecutor,
    Effect.map(Effect.service(CurrentExecutor), (outer): Executor => ({
      scheduler: outer.scheduler,
      schedule: (task) => {
        flushes.queued++
        if (flushes.unrun.length < unrunKept) flushes.unrun.push(monotonicNow())
        outer.schedule(() => {
          flushes.unrun.shift()
          flushes.ran++
          flushes.running = flushes.movedAt = monotonicNow()
          try {
            task()
          } catch (error) {
            flushes.running = undefined
            flushes.movedAt = monotonicNow()
            flushes.threw++
            report("flush-threw", `${errorText(error)} | ${summary()}`)
            throw error
          }
          flushes.running = undefined
          flushes.movedAt = monotonicNow()
          flushes.done++
        })
      }
    }))
  )

  const slow = Renderer.slowPhases({
    update: budgets.update,
    view: budgets.view,
    flush: budgets.flush,
    onSlow: (phase) => {
      const now = monotonicNow()
      if (now - slowAt < slowEvery) {
        slowSkipped++
        return
      }
      slowAt = now
      const skipped = slowSkipped
      slowSkipped = 0
      const where = phase.phase === "flush" ? "" : ` ${phase.component} ${phase.path}`
      const message = phase.phase === "update" ? ` ${tagOf(phase.message)}` : ""
      report(
        "slow",
        `${phase.phase}${where}${message} ${Math.round(phase.duration)}ms, budget ${phase.budget}ms` +
          (skipped === 0 ? "" : `, ${skipped} more since the last line`)
      )
    }
  })

  const attach = (): void => {
    if (pairs.attached || closed) return
    const fiber = Fiber.getCurrent()
    if (fiber === undefined || Context.get(fiber.context, CurrentTree) === undefined) return
    pairs.attached = true
    try {
      Effect.runSyncWith(fiber.context)(
        Scope.provide(
          Renderer.onFlush({
            before: () => {
              pairs.before++
              if (pairs.open === undefined) pairs.open = monotonicNow()
            },
            after: () => {
              pairs.after++
              pairs.open = undefined
            }
          }),
          scope
        )
      )
    } catch {
      pairs.attached = false
    }
  }

  return {
    layer: Layer.mergeAll(messageLog, tracer, executor, slow),
    attach,
    lastUpdateAt: () => updatedAt,
    unrunSince: () => flushes.unrun[0],
    flushMovedAt: () => flushes.movedAt,
    summary,
    close: () => {
      if (closed) return
      closed = true
      try {
        Effect.runSync(Scope.close(scope, Exit.void))
      } catch {
        return
      }
    }
  }
}
