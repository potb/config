import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"
import { Host } from "./GpuiHost.ts"

const parse = (raw: string): Option.Option<unknown> => {
  try {
    return Option.some(JSON.parse(raw))
  } catch {
    return Option.none()
  }
}

export const get = <S extends Schema.Codec<any, any, never, never>>(
  key: string,
  schema: S
): Effect.Effect<Option.Option<S["Type"]>, never, Host> =>
  Host.useSync((host) => {
    let raw: string | null
    try {
      raw = host.storageGet(key)
    } catch {
      return Option.none()
    }
    if (raw === null) return Option.none()
    return Option.flatMap(parse(raw), Schema.decodeUnknownOption(schema))
  })

const write = (key: string, value: () => string | null): Effect.Effect<void, never, Host> =>
  Host.useSync((host) => {
    if (host.checking()) return
    try {
      host.storageSet(key, value())
    } catch {
      return
    }
  })

export const set = <S extends Schema.Codec<any, any, never, never>>(
  key: string,
  schema: S,
  value: S["Type"]
): Effect.Effect<void, never, Host> => write(key, () => JSON.stringify(Schema.encodeSync(schema)(value)))

export const remove = (key: string): Effect.Effect<void, never, Host> => write(key, () => null)

export const prune = <A>(
  entries: { readonly [key: string]: A },
  keep: (value: A, key: string) => boolean
): { [key: string]: A } => Object.fromEntries(Object.entries(entries).filter(([key, value]) => keep(value, key)))
