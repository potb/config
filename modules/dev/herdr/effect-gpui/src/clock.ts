import type { Timer } from "gpui-kit"
import * as Clock from "effect/Clock"
import * as Context from "effect/Context"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type { Rescue } from "./rescue.ts"

const longestTimer = 2 ** 31 - 1

const ownerless = { owner: null }

export const makeClock = (timer: Timer, rescue: Rescue, sleeping: () => void = () => {}): Clock.Clock => {
  const system = Context.get(Context.empty(), Clock.Clock)
  const start = (millis: number, run: () => void): () => void => {
    const guarded = rescue.guard("sleep", millis, run)
    try {
      const task = timer.after(millis, guarded.fire, ownerless)
      return () => {
        guarded.cancel()
        task.cancel()
      }
    } catch {
      guarded.cancel()
      const handle = setTimeout(run, millis)
      return () => clearTimeout(handle)
    }
  }
  const sleepMillis = (millis: number): Effect.Effect<void> => {
    if (millis <= 0) return Effect.yieldNow
    if (!Number.isFinite(millis)) return Effect.never
    return Effect.callback<void>((resume) => {
      sleeping()
      const rest = millis > longestTimer ? sleepMillis(millis - longestTimer) : Effect.void
      const cancel = start(Math.min(millis, longestTimer), () => resume(rest))
      return Effect.sync(() => {
        try {
          cancel()
        } catch {
          return
        }
      })
    })
  }
  return {
    currentTimeMillisUnsafe: () => system.currentTimeMillisUnsafe(),
    currentTimeMillis: system.currentTimeMillis,
    currentTimeNanosUnsafe: () => system.currentTimeNanosUnsafe(),
    currentTimeNanos: system.currentTimeNanos,
    monotonicTimeNanosUnsafe: () => system.monotonicTimeNanosUnsafe(),
    monotonicTimeNanos: system.monotonicTimeNanos,
    sleep: (duration) => sleepMillis(Duration.toMillis(duration))
  }
}
