import type * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Stream from "effect/Stream"
import * as Subscription from "effect/ui/Subscription"
import { Host, type HostService, Reads } from "./GpuiHost.ts"
import * as Herdr from "./Herdr.ts"

export interface WatchOptions<A> {
  readonly equals?: ((self: A, that: A) => boolean) | undefined
}

export const watch = <A, Msg>(
  name: string,
  read: (host: HostService) => A,
  toMsg: (value: A) => Msg,
  options?: WatchOptions<A>
): Subscription.Subscription<Msg, Host | Reads> =>
  Subscription.make(
    name,
    Stream.unwrap(
      Effect.gen(function*() {
        const host = yield* Host
        const reads = yield* Reads
        return reads.register(() => read(host), options?.equals)
      })
    ).pipe(Stream.map(toMsg))
  )

export type Ready<A> = <Msg>(
  toMsg: (value: A) => Msg,
  options?: WatchOptions<A>
) => Subscription.Subscription<Msg, Host | Reads>

type Result<K extends keyof HostService> = ReturnType<HostService[K]>

const ready = <A>(name: string, read: (host: HostService) => A): Ready<A> => (toMsg, options) =>
  watch(`herdr.${name}`, read, toMsg, options)

export const spaces: Ready<Result<"spaces">> = ready("spaces", (host) => host.spaces())
export const panes: Ready<Result<"panes">> = ready("panes", (host) => host.panes())
export const terminals: Ready<Result<"terminals">> = ready("terminals", (host) => host.terminals())
export const agents: Ready<Result<"agents">> = ready("agents", (host) => host.agents())
export const focused: Ready<Result<"focused">> = ready("focused", (host) => host.focused())
export const machines: Ready<Result<"machines">> = ready("machines", (host) => host.machines())
export const layout: Ready<Result<"layout">> = ready("layout", (host) => host.layout())
export const layoutOptions: Ready<Result<"layoutOptions">> = ready("layoutOptions", (host) => host.layoutOptions())
export const window: Ready<Result<"window">> = ready("window", (host) => host.window())
export const settings: Ready<Result<"settings">> = ready("settings", (host) => host.settings())
export const keys: Ready<Result<"keys">> = ready("keys", (host) => host.keys())
export const updates: Ready<Result<"updates">> = ready("updates", (host) => host.updates())
export const props: Ready<Result<"props">> = ready("props", (host) => host.props())

export const shared = <Msg>(
  key: string,
  toMsg: (value: unknown) => Msg,
  options?: WatchOptions<unknown>
): Subscription.Subscription<Msg, Host | Reads> => watch(`herdr.shared:${key}`, (host) => host.shared(key), toMsg, options)

export interface EveryOptions {
  readonly whenVisible?: boolean | undefined
}

const visible = (host: HostService): boolean => {
  try {
    const shown: object | null = host.window()
    return shown === null || !("visible" in shown) || shown.visible !== false
  } catch {
    return true
  }
}

export const every = <Msg>(
  name: string,
  interval: Duration.Input,
  message: Msg,
  options?: EveryOptions
): Subscription.Subscription<Msg, Host> =>
  Subscription.make(
    name,
    Stream.unwrap(
      Host.useSync((host) =>
        host.checking()
          ? Stream.never
          : Stream.tick(interval).pipe(
            Stream.drop(1),
            Stream.filter(() => options?.whenVisible !== true || visible(host)),
            Stream.map(() => message)
          )
      )
    )
  )

export const folder = <Msg>(
  name: string,
  path: string,
  toMsg: (paths: ReadonlyArray<string>) => Msg
): Subscription.Subscription<Msg, Host> =>
  Subscription.make(
    name,
    Stream.fromEffectRepeat(Herdr.watchFolder(path)).pipe(
      Stream.filter((paths) => paths.length > 0),
      Stream.map(toMsg),
      Stream.catchCause(() => Stream.empty)
    )
  )
