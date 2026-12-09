import { div, View, type AsyncContext, type Context, type Element, type FocusHandle, type ViewClass } from "gpui-kit"
import { ScrollHandle, v_flex } from "gpui-base"
import * as herdr from "herdr"
import * as Cause from "effect/Cause"
import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import type * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import * as Queue from "effect/Queue"
import * as Stream from "effect/Stream"
import type * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import { Handles, live, Reads, type ScrollStrategy } from "./GpuiHost.ts"
import { makeClock } from "./clock.ts"
import { makeHost, replayRoot, type GNode } from "./Host.ts"
import { makeObserver, type Observer } from "./observe.ts"
import { makeRescue, monotonicNow, rescueAfter } from "./rescue.ts"
import { makeScheduler } from "./scheduler.ts"
import { trace } from "./trace.ts"
import { type FocusName, type ReplayEnv, type ScrollName, themed, type Theme } from "./Theme.ts"
import { installTimers } from "./timers.ts"
import type { Elements } from "./Vocabulary.ts"

export {
  type ExecOptions,
  type ExecResult,
  Handles,
  Host,
  type HostService,
  type LayoutOptions,
  live as hostLayer,
  Reads,
  type ScrollStrategy
} from "./GpuiHost.ts"
export { replay, replayRoot, type GNode } from "./Host.ts"
export { trace } from "./trace.ts"
export {
  type FocusName,
  FocusRef,
  focusRef,
  isThemed,
  mix,
  type ReplayEnv,
  type ScrollName,
  ScrollRef,
  scrollRef,
  type Theme,
  Themed,
  themed,
  type ThemeKey,
  themeKeys
} from "./Theme.ts"
export {
  type Args,
  type Call,
  callsProp,
  type ClickPayload,
  component,
  type Ctor,
  ctorProp,
  type DropPayload,
  el,
  Elements,
  type EventName,
  GpuiElement,
  type H,
  type Handlers,
  helper,
  idProp,
  type KeyPayload,
  type MouseButton,
  type MouseMovePayload,
  type MousePayload,
  type Point,
  type ScrollWheelPayload,
  type SizePayload,
  type StyleKey,
  styleKeys,
  type Styles,
  type TagName,
  tagNames,
  type Tags,
  tags,
  vocabulary
} from "./Vocabulary.ts"

type AnyComponent = Component.Members<string, any, any, any, any, any, Elements, any>

export type RequirementsOf<C> = C extends Component.Members<any, any, any, any, any, infer R, any, any> ? R : never

export type PropsOf<C> = C extends Component.Members<any, infer P, any, any, any, any, any, any> ? P : never

export type Missing<C, F extends string, S extends string, RL> = Exclude<
  RequirementsOf<C>,
  FocusName<F> | ScrollName<S> | RL
>

export type Checked<M> = [M] extends [never] ? unknown
  : { readonly "effect-gpui: declare these handles in the view options or provide these services": M }

export interface WatchdogOptions {
  readonly after?: number | undefined
  readonly limit?: number | undefined
  readonly window?: number | undefined
}

export interface ViewOptions<Props, RL = never, F extends string = never, S extends string = never> {
  readonly props?: Props | undefined
  readonly layer?: Layer.Layer<RL, unknown> | undefined
  readonly focus?: ReadonlyArray<F> | undefined
  readonly scroll?: ReadonlyArray<S> | undefined
  readonly watchdog?: false | WatchdogOptions | undefined
}

const errorLimit = 1500

const truncate = (text: string): string => text.length <= errorLimit ? text : `${text.slice(0, errorLimit)}...`

export const currentTheme = (): Theme => herdr.theme() as unknown as Theme

const hostProps = (): unknown => {
  try {
    return herdr.props()
  } catch {
    return undefined
  }
}

const isPlain = (u: object): boolean => {
  const proto = Object.getPrototypeOf(u)
  return proto === Object.prototype || proto === null
}

export const structural = (self: unknown, that: unknown): boolean => {
  if (Object.is(self, that)) return true
  if (typeof self !== "object" || typeof that !== "object" || self === null || that === null) return false
  if (Array.isArray(self)) {
    if (!Array.isArray(that) || self.length !== that.length) return false
    for (let i = 0; i < self.length; i++) if (!structural(self[i], that[i])) return false
    return true
  }
  if (Array.isArray(that) || !isPlain(self) || !isPlain(that)) return false
  const left = self as Readonly<Record<string, unknown>>
  const right = that as Readonly<Record<string, unknown>>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  for (const key of keys) {
    if (!Object.hasOwn(right, key) || !structural(left[key], right[key])) return false
  }
  return true
}

interface ReadEntry {
  readonly read: () => unknown
  readonly equals: (self: unknown, that: unknown) => boolean
  readonly emit: (value: unknown) => void
  has: boolean
  last: unknown
}

class ReadSet {
  readonly #entries = new Set<ReadEntry>()
  #pending: Array<() => void> = []
  readonly #changed: () => void

  constructor(changed: () => void) {
    this.#changed = changed
  }

  get pending(): boolean {
    return this.#pending.length > 0
  }

  #sample(entry: ReadEntry): boolean {
    let value: unknown
    try {
      value = entry.read()
    } catch {
      return false
    }
    if (entry.has && entry.equals(entry.last, value)) return false
    entry.has = true
    entry.last = value
    return true
  }

  register<A>(read: () => A, equals?: (self: A, that: A) => boolean): Stream.Stream<A> {
    return Stream.callback<A>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const entry: ReadEntry = {
            read,
            equals: (equals ?? structural) as (self: unknown, that: unknown) => boolean,
            emit: (value) => {
              Queue.offerUnsafe(queue, value as A)
            },
            has: false,
            last: undefined
          }
          this.#entries.add(entry)
          if (this.#sample(entry)) entry.emit(entry.last)
          this.#changed()
          return entry
        }),
        (entry) =>
          Effect.sync(() => {
            this.#entries.delete(entry)
          })
      )
    )
  }

  poll(): void {
    for (const entry of this.#entries) {
      if (!this.#sample(entry)) continue
      const value = entry.last
      this.#pending.push(() => entry.emit(value))
    }
    if (this.#pending.length > 0) this.#changed()
  }

  flush(): number {
    const pending = this.#pending
    this.#pending = []
    for (const deliver of pending) deliver()
    return pending.length
  }
}

type Op = (task: AsyncContext) => void

interface Mounting {
  readonly component: AnyComponent
  readonly props: unknown
}

interface RuntimeOptions {
  readonly layer?: Layer.Layer<any, unknown> | undefined
  readonly focus?: ReadonlyArray<string> | undefined
  readonly scroll?: ReadonlyArray<string> | undefined
  readonly watchdog?: false | WatchdogOptions | undefined
}

const stallAfter = 30000

const checkEvery = 2000

const watchdogDefaults = { after: 5000, limit: 3, window: 600000 } as const

interface Watchdog {
  readonly after: number
  readonly limit: number
  readonly window: number
}

const watchdogOf = (options: false | WatchdogOptions | undefined): Watchdog | undefined =>
  options === false ? undefined : {
    after: options?.after ?? watchdogDefaults.after,
    limit: options?.limit ?? watchdogDefaults.limit,
    window: options?.window ?? watchdogDefaults.window
  }

interface Cancellable {
  readonly cancel: () => void
}

interface TreeState {
  readonly scheduled: boolean
  readonly closed: boolean
  readonly dirty: ReadonlyArray<unknown>
}

const treeOf = (root: unknown): TreeState | undefined => {
  const tree = (root as { readonly instance?: { readonly tree?: unknown } } | undefined)?.instance?.tree
  if (typeof tree !== "object" || tree === null) return undefined
  const state = tree as Partial<TreeState>
  return typeof state.scheduled === "boolean" && typeof state.closed === "boolean" && Array.isArray(state.dirty)
    ? (tree as TreeState)
    : undefined
}

interface Mount {
  readonly generation: number
  readonly root: GNode
  readonly observer: Observer
  fiber: Fiber.Fiber<never, unknown> | undefined
  tree: TreeState | undefined
}

const labelOf = (component: AnyComponent): string => {
  const name = (component as { readonly definition?: { readonly name?: unknown } }).definition?.name
  return typeof name === "string" && name !== "" ? name : "view"
}

const makeView = (options: RuntimeOptions | undefined, pick: (props: unknown) => Mounting): ViewClass => {
  const layer = (options?.layer ?? Layer.empty) as Layer.Layer<never, unknown>
  const watchdog = watchdogOf(options?.watchdog)
  return class EffectGpuiView extends View {
    #mount: Mount | undefined = undefined
    #generation = 0
    #mounting: Mounting | undefined = undefined
    #remounts: Array<number> = []
    #gaveUp = false
    #pendingSince: number | undefined = undefined
    #failure: string | undefined = undefined
    #release: (() => void) | undefined = undefined
    #dirty = false
    #done = false
    #wake: (() => void) | undefined = undefined
    #ops: Array<Op> = []
    #cx: AsyncContext | undefined = undefined
    #pump = 0
    #owed: number | undefined = undefined
    #checking = false
    #label = "view"
    #committedAt = 0
    #deliveredAt = 0
    #renderedAt = 0
    #stalled = false
    #unrunTraced = false
    #ticker: Cancellable | undefined = undefined
    readonly #rescue = makeRescue()
    readonly #focus = new Map<string, FocusHandle>()
    readonly #scroll = new Map<string, ScrollHandle>()
    readonly #reads = new ReadSet(() => this.#poke())
    readonly #env: Omit<ReplayEnv, "theme"> = {
      focus: (name) => {
        const handle = this.#focus.get(name)
        if (handle === undefined) throw new Error(`effect-gpui: no focus handle named ${name}`)
        return handle
      },
      scroll: (name) => {
        const handle = this.#scroll.get(name)
        if (handle === undefined) throw new Error(`effect-gpui: no scroll handle named ${name}`)
        return handle
      }
    }

    override init(props: unknown, cx: AsyncContext): void {
      this.#release = installTimers(cx)
      for (const name of options?.focus ?? []) this.#focus.set(name, cx.focus_handle())
      for (const name of options?.scroll ?? []) this.#scroll.set(name, ScrollHandle.new())
      this.#cx = cx
      const mounting = pick(props ?? hostProps() ?? {})
      this.#mounting = mounting
      this.#label = labelOf(mounting.component)
      this.#start()
      this.#startPump()
      this.#startTicker()
    }

    #start(): void {
      const cx = this.#cx
      const mounting = this.#mounting
      if (cx === undefined || mounting === undefined) return
      const generation = ++this.#generation
      const current = () => generation === this.#generation
      const observer = makeObserver((kind, detail) => trace(this.#label, kind, detail))
      const { host, root } = makeHost(() => {
        if (!current()) return
        this.#committedAt = monotonicNow()
        this.#stalled = false
        this.#gaveUp = false
        this.#signal()
      })
      const mount: Mount = { generation, root, observer, fiber: undefined, tree: undefined }
      this.#mount = mount
      const program = Renderer.mount(mounting.component, mounting.props as never, root, {
        fallback: (failure, h) =>
          h.div.text_color(themed((t) => t.blocked)).children(truncate(Cause.pretty(failure.cause)))
      }).pipe(
        Effect.tap((mounted) =>
          Effect.sync(() => {
            mount.tree = treeOf(mounted)
            if (mount.tree === undefined && watchdog !== undefined) {
              trace(this.#label, "watchdog-blind", "the mounted root exposes no tree state; no remount will happen")
            }
          })
        ),
        Effect.andThen(Effect.never),
        Effect.scoped,
        Effect.provide(Renderer.layer(host)),
        Effect.provide(observer.layer),
        Effect.provide(layer),
        Effect.provide(Layer.succeed(Handles, this.#handles())),
        Effect.provide(
          Layer.succeed(Reads, {
            register: (read, equals) => {
              observer.attach()
              return this.#reads.register(read, equals)
            }
          })
        ),
        Effect.provide(live),
        Effect.provideService(Clock.Clock, makeClock(cx.timer, this.#rescue, observer.attach))
      ) as Effect.Effect<never, unknown>
      const scheduler = makeScheduler(cx.timer, this.#rescue, (error) =>
        trace(this.#label, "task-threw", error instanceof Error ? `${error.message} ${error.stack ?? ""}`.slice(0, 600) : String(error))
      )
      const fiber = Effect.runFork(program, { scheduler })
      mount.fiber = fiber
      fiber.addObserver((exit) => {
        observer.close()
        if (!current()) return
        this.#releaseTimers()
        this.#done = true
        if (Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)) {
          this.#failure = truncate(Cause.pretty(exit.cause))
          trace(this.#label, "failed", this.#failure.slice(0, 300))
        }
        this.#signal()
      })
    }

    #remount(reason: string, now: number): void {
      if (watchdog === undefined) return
      this.#remounts = this.#remounts.filter((at) => now - at < watchdog.window)
      const per = `${Math.round(watchdog.window / 1000)}s`
      if (this.#remounts.length >= watchdog.limit) {
        if (this.#gaveUp) return
        this.#gaveUp = true
        trace(this.#label, "remount-gave-up", `${reason}; already ${this.#remounts.length} remounts in ${per}; ${this.#stallSummary(now)}`)
        return
      }
      this.#remounts.push(now)
      trace(
        this.#label,
        "remounted",
        `${reason}; remount ${this.#remounts.length} of ${watchdog.limit} in ${per}; ${this.#stallSummary(now)}`
      )
      const old = this.#mount
      this.#mount = undefined
      this.#pendingSince = undefined
      this.#stalled = false
      this.#unrunTraced = false
      this.#failure = undefined
      this.#start()
      if (old !== undefined) {
        old.observer.close()
        try {
          old.fiber?.interruptUnsafe()
        } catch (error) {
          trace(this.#label, "remount-interrupt-failed", String(error))
        }
      }
      this.#owed = undefined
      this.#wake = undefined
      this.#startPump()
      this.#signal()
    }

    #watch(now: number): void {
      const mount = this.#mount
      const tree = mount?.tree
      if (watchdog === undefined || mount === undefined || tree === undefined || tree.closed) {
        this.#pendingSince = undefined
        return
      }
      if (!tree.scheduled && tree.dirty.length === 0) {
        this.#pendingSince = undefined
        return
      }
      const movedAt = Math.max(this.#committedAt, mount.observer.flushMovedAt())
      const since = this.#pendingSince
      if (since === undefined || movedAt >= since) {
        this.#pendingSince = now
        return
      }
      if (now - since <= watchdog.after) return
      this.#remount(
        `work pending for ${Math.round(now - since)}ms (scheduled ${tree.scheduled ? "yes" : "no"}, dirty ${tree.dirty.length}) ` +
          "with no flush started or finished",
        now
      )
    }

    #stallSummary(now: number): string {
      const age = (at: number) => (at === 0 ? "never" : `${Math.round((now - at) / 1000)}s ago`)
      const updatedAt = this.#mount?.observer.lastUpdateAt() ?? 0
      return `reads delivered ${age(this.#deliveredAt)}, last update ${age(updatedAt)}, last commit ${age(this.#committedAt)}, ` +
        `last render ${age(this.#renderedAt)}, owed ${this.#owed === undefined ? "no" : age(this.#owed)}, ` +
        `timers listed ${this.#rescue.size()}, ops ${this.#ops.length}; ${this.#mount?.observer.summary() ?? "no mount"}`
    }

    #startTicker(): void {
      const cx = this.#cx
      if (cx === undefined || this.#done) return
      const every = watchdog === undefined ? checkEvery : Math.min(checkEvery, Math.max(50, watchdog.after / 2))
      try {
        this.#ticker = cx.timer.every(every, () => this.#check())
      } catch (error) {
        trace(this.#label, "ticker-failed", String(error))
      }
    }

    #startPump(): void {
      const cx = this.#cx
      if (cx === undefined) return
      const generation = ++this.#pump
      try {
        cx.spawn(async (task) => {
          await null
          for (;;) {
            if (generation !== this.#pump) return
            if (!this.#dirty && this.#ops.length === 0 && !this.#reads.pending) {
              this.#owed = undefined
              await new Promise<void>((resolve) => {
                this.#wake = resolve
              })
              if (generation !== this.#pump) return
            }
            this.#owed = undefined
            for (const op of this.#ops.splice(0)) op(task)
            if (this.#reads.flush() > 0 && this.#deliveredAt <= this.#committedAt) this.#deliveredAt = monotonicNow()
            if (this.#dirty) {
              this.#dirty = false
              try {
                task.notify()
              } catch (error) {
                trace(this.#label, "notify-failed", String(error))
                this.#stop()
                return
              }
            }
            if (this.#done) return
          }
        })
      } catch (error) {
        trace(this.#label, "spawn-failed", String(error))
      }
    }

    #check(): void {
      this.#checking = false
      if (this.#done) return
      const late = this.#rescue.rescue()
      if (late.length > 0) trace(this.#label, "rescued", late.join(", "))
      const now = monotonicNow()
      const observer = this.#mount?.observer
      const updatedAt = observer?.lastUpdateAt() ?? 0
      const waiting = (at: number) => at > this.#committedAt && now - at > stallAfter
      if (!this.#stalled && (waiting(this.#deliveredAt) || waiting(updatedAt))) {
        this.#stalled = true
        trace(this.#label, "stalled", this.#stallSummary(now))
      }
      const unrun = observer?.unrunSince()
      if (unrun === undefined) this.#unrunTraced = false
      else if (!this.#unrunTraced && now - unrun > rescueAfter) {
        this.#unrunTraced = true
        trace(this.#label, "flush-unrun", `a queued flush has not run for ${Math.round(now - unrun)}ms; ${observer?.summary() ?? ""}`)
      }
      this.#watch(now)
      if (this.#done) return
      const owed = this.#owed
      if (owed === undefined) return
      const waited = monotonicNow() - owed
      if (waited <= rescueAfter) return
      trace(this.#label, "pump-restarted", `${Math.round(waited)}ms without running`)
      this.#owed = monotonicNow()
      this.#wake = undefined
      this.#startPump()
    }

    #scheduleCheck(): void {
      if (this.#checking) return
      this.#checking = true
      Promise.resolve().then(() => this.#check())
    }

    #handles(): Handles["Service"] {
      const op = (run: (task: AsyncContext) => void, redraw: boolean): Effect.Effect<void> =>
        Effect.callback<void>((resume) => {
          this.#ops.push((task) => {
            try {
              run(task)
              if (redraw) this.#dirty = true
              resume(Effect.void)
            } catch (error) {
              resume(Effect.die(error))
            }
          })
          this.#poke()
        })
      return {
        focus: (name) => op(() => this.#env.focus(name).focus(), true),
        scrollToItem: (name, index, strategy) =>
          op(() => {
            const handle = this.#env.scroll(name) as unknown as {
              readonly scroll_to_item: (index: number, strategy?: ScrollStrategy) => void
            }
            if (strategy === undefined) handle.scroll_to_item(index)
            else handle.scroll_to_item(index, strategy)
          }, true),
        writeClipboard: (text) => op((task) => task.write_to_clipboard(text), false),
        openUrl: (url) => op((task) => task.open_url(url), false)
      }
    }

    #poke(): void {
      if (this.#owed === undefined) this.#owed = monotonicNow()
      const wake = this.#wake
      this.#wake = undefined
      wake?.()
    }

    #signal(): void {
      this.#dirty = true
      this.#poke()
    }

    #stop(): void {
      this.#mount?.fiber?.interruptUnsafe()
    }

    #releaseTimers(): void {
      this.#release?.()
      this.#release = undefined
      const ticker = this.#ticker
      this.#ticker = undefined
      try {
        ticker?.cancel()
      } catch {
        return
      }
    }

    #releaseHandles(): void {
      for (const handle of [...this.#focus.values(), ...this.#scroll.values()]) {
        try {
          handle.release()
        } catch {
          continue
        }
      }
      this.#focus.clear()
      this.#scroll.clear()
    }

    override close(_cx: AsyncContext): void {
      this.#pump++
      this.#stop()
      this.#releaseTimers()
      this.#mount?.observer.close()
      this.#releaseHandles()
    }

    override render(_cx: Context): Element | string {
      this.#renderedAt = monotonicNow()
      this.#reads.poll()
      this.#scheduleCheck()
      const root = this.#mount?.root
      const theme = currentTheme()
      const content = root === undefined ? "" : replayRoot(root, { theme, ...this.#env })
      if (this.#failure === undefined) return content
      return v_flex().child(content).child(div().text_color(theme.blocked).child(this.#failure))
    }
  }
}

export const view = <
  C extends AnyComponent,
  const F extends string = never,
  const S extends string = never,
  RL = never
>(
  component: C & Checked<Missing<C, F, S, RL>>,
  options?: ViewOptions<PropsOf<C>, RL, F, S>
): ViewClass =>
  makeView(options, (props) => ({
    component,
    props: options?.props ?? props
  }))

export const viewBy = <
  C extends AnyComponent,
  P = { readonly [key: string]: unknown },
  const F extends string = never,
  const S extends string = never,
  RL = never
>(
  pick: (props: P) => C & Checked<Missing<C, F, S, RL>>,
  options?: ViewOptions<P, RL, F, S>
): ViewClass =>
  makeView(options, (props) => {
    const chosen = options?.props ?? (props as P)
    return { component: pick(chosen), props: chosen }
  })

export const read = <A>(
  read: () => A,
  equals?: (self: A, that: A) => boolean
): Stream.Stream<A, never, Reads> => Stream.unwrap(Reads.useSync((reads) => reads.register(read, equals)))
