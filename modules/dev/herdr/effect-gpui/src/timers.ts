import type { Task, Timer } from "gpui-kit"

export interface TimerContext {
  readonly timer: Timer
}

type Callback = (...args: ReadonlyArray<unknown>) => void

type Start = (timer: Timer, run: () => void) => Task

type Fallback = (run: () => void) => unknown

interface Scheduled {
  readonly start: Start
  readonly run: () => void
  readonly fallback: Fallback | undefined
  readonly clear: ((handle: unknown) => void) | undefined
  context: TimerContext | undefined
  task: Task | undefined
  handle: unknown
}

interface Registry {
  readonly contexts: Array<TimerContext>
  readonly tasks: Map<number, Scheduled>
  next: number
  readonly fallback: {
    readonly setTimeout: ((f: Callback, ms?: number) => unknown) | undefined
    readonly clearTimeout: ((handle: unknown) => void) | undefined
    readonly setInterval: ((f: Callback, ms?: number) => unknown) | undefined
    readonly clearInterval: ((handle: unknown) => void) | undefined
  }
}

const registryKey = Symbol.for("effect-gpui/timers/v4")

const ownerless = { owner: null }

const globals = globalThis as unknown as Record<PropertyKey, unknown>

const original = <F>(name: string): F | undefined => {
  const value = globals[name]
  return typeof value === "function" ? (value.bind(globalThis) as F) : undefined
}

const evict = (registry: Registry, context: TimerContext): void => {
  for (const scheduled of registry.tasks.values()) {
    if (scheduled.context !== context) continue
    stopScheduled(scheduled)
    scheduled.context = undefined
    try {
      place(registry, scheduled)
    } catch {
      continue
    }
  }
}

const place = (registry: Registry, scheduled: Scheduled): void => {
  const contexts = registry.contexts
  while (contexts.length > 0) {
    const context = contexts[contexts.length - 1]!
    try {
      scheduled.task = scheduled.start(context.timer, scheduled.run)
      scheduled.context = context
      return
    } catch {
      contexts.pop()
      evict(registry, context)
    }
  }
  scheduled.context = undefined
  scheduled.task = undefined
  if (scheduled.fallback === undefined) throw new Error("effect-gpui: no live gpui context to run a timer on")
  scheduled.handle = scheduled.fallback(scheduled.run)
}

const stopScheduled = (scheduled: Scheduled): void => {
  const task = scheduled.task
  scheduled.task = undefined
  if (task !== undefined) {
    try {
      task.cancel()
    } catch {
      return
    }
    return
  }
  if (scheduled.handle !== undefined) scheduled.clear?.(scheduled.handle)
  scheduled.handle = undefined
}

const schedule = (
  registry: Registry,
  start: Start,
  body: (id: number) => void,
  fallback: Fallback | undefined,
  clear: ((handle: unknown) => void) | undefined
): number => {
  const id = ++registry.next
  const scheduled: Scheduled = {
    start,
    run: () => body(id),
    fallback,
    clear,
    context: undefined,
    task: undefined,
    handle: undefined
  }
  place(registry, scheduled)
  registry.tasks.set(id, scheduled)
  return id
}

const cancel = (registry: Registry, handle: unknown, fallback: ((handle: unknown) => void) | undefined): void => {
  if (typeof handle === "number" && registry.tasks.has(handle)) {
    const scheduled = registry.tasks.get(handle)!
    registry.tasks.delete(handle)
    stopScheduled(scheduled)
    return
  }
  if (handle !== undefined && fallback !== undefined) fallback(handle)
}

const install = (): Registry => {
  const existing = globals[registryKey]
  if (existing !== undefined) return existing as Registry
  const registry: Registry = {
    contexts: [],
    tasks: new Map(),
    next: 0,
    fallback: {
      setTimeout: original("setTimeout"),
      clearTimeout: original("clearTimeout"),
      setInterval: original("setInterval"),
      clearInterval: original("clearInterval")
    }
  }
  Object.defineProperty(globalThis, registryKey, { value: registry, enumerable: false, configurable: false })
  const fallback = registry.fallback
  globals["setTimeout"] = (f: Callback, ms = 0, ...args: ReadonlyArray<unknown>) => {
    const delay = Math.max(0, Number(ms) || 0)
    return schedule(
      registry,
      (timer, run) => timer.after(delay, run, ownerless),
      (id) => {
        if (!registry.tasks.delete(id)) return
        f(...args)
      },
      fallback.setTimeout === undefined ? undefined : (run) => fallback.setTimeout!(run, delay),
      fallback.clearTimeout
    )
  }
  globals["setInterval"] = (f: Callback, ms = 0, ...args: ReadonlyArray<unknown>) => {
    const period = Math.max(1, Number(ms) || 0)
    return schedule(
      registry,
      (timer, run) => timer.every(period, run, ownerless),
      () => f(...args),
      fallback.setInterval === undefined ? undefined : (run) => fallback.setInterval!(run, period),
      fallback.clearInterval
    )
  }
  globals["clearTimeout"] = (handle: unknown) => cancel(registry, handle, fallback.clearTimeout)
  globals["clearInterval"] = (handle: unknown) => cancel(registry, handle, fallback.clearInterval)
  return registry
}

const registry = install()

const release = (context: TimerContext): void => {
  const contexts = registry.contexts
  const at = contexts.indexOf(context)
  if (at < 0) return
  contexts.splice(at, 1)
  for (const scheduled of registry.tasks.values()) {
    if (scheduled.context !== context) continue
    stopScheduled(scheduled)
    try {
      place(registry, scheduled)
    } catch {
      continue
    }
  }
}

const isWaiting = (scheduled: Scheduled): boolean =>
  scheduled.context === undefined && scheduled.task === undefined && scheduled.handle === undefined

export const installTimers = (context: TimerContext): () => void => {
  const contexts = registry.contexts
  if (!contexts.includes(context)) contexts.push(context)
  for (const scheduled of registry.tasks.values()) {
    if (!isWaiting(scheduled)) continue
    try {
      place(registry, scheduled)
    } catch {
      break
    }
  }
  return () => release(context)
}
