import type { Task, Timer } from "gpui-kit"

export interface TimerContext {
  readonly timer: Timer
}

type Callback = (...args: ReadonlyArray<unknown>) => void

interface Registry {
  readonly contexts: Array<TimerContext>
  readonly tasks: Map<number, Task>
  next: number
  readonly fallback: {
    readonly setTimeout: ((f: Callback, ms?: number) => unknown) | undefined
    readonly clearTimeout: ((handle: unknown) => void) | undefined
    readonly setInterval: ((f: Callback, ms?: number) => unknown) | undefined
    readonly clearInterval: ((handle: unknown) => void) | undefined
  }
}

const registryKey = Symbol.for("effect-gpui/timers")

const globals = globalThis as unknown as Record<PropertyKey, unknown>

const original = <F>(name: string): F | undefined => {
  const value = globals[name]
  return typeof value === "function" ? (value.bind(globalThis) as F) : undefined
}

const schedule = (
  registry: Registry,
  start: (timer: Timer, run: () => void) => Task,
  run: () => void,
  fallback: (() => unknown) | undefined
): number | unknown => {
  const contexts = registry.contexts
  while (contexts.length > 0) {
    const context = contexts[contexts.length - 1]!
    try {
      const id = ++registry.next
      registry.tasks.set(id, start(context.timer, run))
      return id
    } catch {
      contexts.pop()
    }
  }
  if (fallback !== undefined) return fallback()
  throw new Error("effect-gpui: no live gpui context to run a timer on")
}

const cancel = (registry: Registry, handle: unknown, fallback: ((handle: unknown) => void) | undefined): void => {
  if (typeof handle === "number" && registry.tasks.has(handle)) {
    const task = registry.tasks.get(handle)!
    registry.tasks.delete(handle)
    try {
      task.cancel()
    } catch {
      return
    }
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
    let id = 0
    const run = () => {
      registry.tasks.delete(id)
      f(...args)
    }
    const handle = schedule(
      registry,
      (timer, body) => timer.after(Math.max(0, Number(ms) || 0), body),
      run,
      fallback.setTimeout === undefined ? undefined : () => fallback.setTimeout!(() => f(...args), ms)
    )
    if (typeof handle === "number") id = handle
    return handle
  }
  globals["setInterval"] = (f: Callback, ms = 0, ...args: ReadonlyArray<unknown>) =>
    schedule(
      registry,
      (timer, body) => timer.every(Math.max(1, Number(ms) || 0), body),
      () => f(...args),
      fallback.setInterval === undefined ? undefined : () => fallback.setInterval!(() => f(...args), ms)
    )
  globals["clearTimeout"] = (handle: unknown) => cancel(registry, handle, fallback.clearTimeout)
  globals["clearInterval"] = (handle: unknown) => cancel(registry, handle, fallback.clearInterval)
  return registry
}

const registry = install()

export const installTimers = (context: TimerContext): () => void => {
  const contexts = registry.contexts
  if (!contexts.includes(context)) contexts.push(context)
  return () => {
    const at = contexts.indexOf(context)
    if (at >= 0) contexts.splice(at, 1)
  }
}
