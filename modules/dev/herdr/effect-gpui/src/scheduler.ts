import type { Timer } from "gpui-kit"
import { MixedScheduler, type Scheduler, type SchedulerDispatcher } from "effect/Scheduler"
import type { Rescue } from "./rescue.ts"

const ticksBeforeTimer = 2048

const ownerless = { owner: null }

const makeTick = (timer: Timer, rescue: Rescue): (f: () => void) => () => void => {
  let depth = -1
  const at = (level: number, f: () => void) => () => {
    const outer = depth
    depth = level
    try {
      f()
    } finally {
      depth = outer
    }
  }
  const microtask = (run: () => void) => {
    let live = true
    Promise.resolve().then(() => {
      if (live) run()
    })
    return () => {
      live = false
    }
  }
  return (f) => {
    const level = depth + 1
    if (level < ticksBeforeTimer) return microtask(at(level, f))
    const guarded = rescue.guard("tick", 0, at(0, f))
    try {
      const task = timer.after(0, guarded.fire, ownerless)
      return () => {
        guarded.cancel()
        task.cancel()
      }
    } catch {
      guarded.cancel()
      return microtask(at(0, f))
    }
  }
}

export const makeScheduler = (timer: Timer, rescue: Rescue, onThrow: (error: unknown) => void): Scheduler => {
  const mixed = new MixedScheduler("async", makeTick(timer, rescue))
  return {
    executionMode: mixed.executionMode,
    shouldYield: (fiber) => mixed.shouldYield(fiber),
    makeDispatcher: (): SchedulerDispatcher => {
      const inner = mixed.makeDispatcher()
      return {
        scheduleTask: (task, priority) =>
          inner.scheduleTask(() => {
            try {
              task()
            } catch (error) {
              onThrow(error)
            }
          }, priority),
        flush: () => inner.flush()
      }
    }
  }
}
