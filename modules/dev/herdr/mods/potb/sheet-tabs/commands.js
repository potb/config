import * as herdr from "herdr"
import { Effect, Stream } from "../lib/effect-gpui.js"

export const NEW_TAB = "new-tab"

const waiting = new WeakMap()

const take = (next = herdr.nextCommand) => {
  const known = waiting.get(next)
  if (known) return known
  const started = next().finally(() => waiting.delete(next))
  waiting.set(next, started)
  return started
}

export const commandsFrom = (next = herdr.nextCommand) =>
  typeof next === "function"
    ? Stream.fromEffectRepeat(Effect.tryPromise(() => take(next))).pipe(Stream.catchCause(() => Stream.empty))
    : Stream.empty

export const hostCommands = () => commandsFrom(herdr.nextCommand)

export const newTabStream = (commands = hostCommands()) => commands.pipe(Stream.filter((command) => command === NEW_TAB))
