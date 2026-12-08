import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { type ExecOptions, type ExecResult, Host, type HostService } from "./GpuiHost.ts"

export type { ExecOptions, ExecResult }

export class HerdrError extends Data.TaggedError("HerdrError")<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

const describe = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause)

const failure = (operation: string, cause: unknown): HerdrError =>
  new HerdrError({ operation, message: describe(cause), cause })

const attempt = <A>(operation: string, f: (host: HostService) => A): Effect.Effect<A, HerdrError, Host> =>
  Host.use((host) =>
    Effect.try({
      try: () => f(host),
      catch: (cause) => failure(operation, cause)
    })
  )

const attemptPromise = <A>(
  operation: string,
  f: (host: HostService) => PromiseLike<A>
): Effect.Effect<A, HerdrError, Host> =>
  Host.use((host) =>
    Effect.tryPromise({
      try: () => f(host),
      catch: (cause) => failure(operation, cause)
    })
  )

type Result<K extends keyof HostService> = ReturnType<HostService[K]>

export const exec = (
  command: string,
  args: ReadonlyArray<string> = [],
  options?: ExecOptions
): Effect.Effect<ExecResult, HerdrError, Host> => attemptPromise(`exec ${command}`, (host) => host.exec(command, args, options))

export const hc = (args: ReadonlyArray<string>): Effect.Effect<ExecResult, HerdrError, Host> =>
  attemptPromise(["hc", ...args].join(" "), (host) => host.hc(args))

export const run = (
  name: string,
  args?: Readonly<Record<string, unknown>>
): Effect.Effect<void, HerdrError, Host> =>
  attempt(`run ${name}`, (host) => {
    host.run(name, args)
  })

export const readTextFile = (
  path: string,
  options?: Parameters<HostService["readTextFile"]>[1]
): Effect.Effect<Awaited<Result<"readTextFile">>, HerdrError, Host> =>
  attemptPromise(`readTextFile ${path}`, (host) => host.readTextFile(path, options))

export const knownAgents = (
  options?: Parameters<HostService["knownAgents"]>[0]
): Effect.Effect<Awaited<Result<"knownAgents">>, HerdrError, Host> =>
  attemptPromise("knownAgents", (host) => host.knownAgents(options))

export const notify = (
  notification: Parameters<HostService["notify"]>[0]
): Effect.Effect<Result<"notify">, HerdrError, Host> =>
  attempt(`notify ${notification.title}`, (host) => host.notify(notification))

export const openOverlay = (
  spec: Parameters<HostService["openOverlay"]>[0]
): Effect.Effect<Result<"openOverlay">, HerdrError, Host> =>
  attempt(`openOverlay ${spec.mod ?? ""}`, (host) => host.openOverlay(spec))

export const closeOverlay = (id: string): Effect.Effect<void, HerdrError, Host> =>
  attempt(`closeOverlay ${id}`, (host) => {
    host.closeOverlay(id)
  })

export const setShared = (key: string, value: unknown): Effect.Effect<void, HerdrError, Host> =>
  attempt(`setShared ${key}`, (host) => {
    host.setShared(key, value)
  })

export const setAgentOrder = (addresses: ReadonlyArray<string>): Effect.Effect<void, HerdrError, Host> =>
  attempt("setAgentOrder", (host) => host.setAgentOrder(addresses))

export const storageSet = (key: string, value: string | null): Effect.Effect<void, HerdrError, Host> =>
  attempt(`storageSet ${key}`, (host) => host.storageSet(key, value))

export const watchFolder = (path: string): Effect.Effect<ReadonlyArray<string>, HerdrError, Host> =>
  Host.use((host) =>
    Effect.callback<ReadonlyArray<string>, HerdrError>((resume) => {
      let watch: Result<"watchFolder">
      try {
        watch = host.watchFolder(path)
      } catch (cause) {
        resume(Effect.fail(failure(`watchFolder ${path}`, cause)))
        return
      }
      watch.then(
        (paths) => resume(Effect.succeed(paths)),
        (cause: unknown) => resume(Effect.fail(failure(`watchFolder ${path}`, cause)))
      )
      return Effect.sync(() => watch.cancel())
    })
  )

type Getter = {
  readonly [K in keyof HostService]: Parameters<HostService[K]> extends [] ? K : never
}[keyof HostService]

type Read<K extends Getter> = Effect.Effect<Result<K>, never, Host>

const read = <K extends Getter>(key: K): Read<K> =>
  Host.useSync((host) => (host[key] as (this: HostService) => Result<K>).call(host))

export const home: Read<"home"> = read("home")
export const checking: Read<"checking"> = read("checking")
export const props: Read<"props"> = read("props")
export const spaces: Read<"spaces"> = read("spaces")
export const panes: Read<"panes"> = read("panes")
export const terminals: Read<"terminals"> = read("terminals")
export const agents: Read<"agents"> = read("agents")
export const focused: Read<"focused"> = read("focused")
export const machines: Read<"machines"> = read("machines")
export const layout: Read<"layout"> = read("layout")
export const layoutOptions: Read<"layoutOptions"> = read("layoutOptions")
export const window: Read<"window"> = read("window")
export const settings: Read<"settings"> = read("settings")
export const keys: Read<"keys"> = read("keys")
export const theme: Read<"theme"> = read("theme")
export const updates: Read<"updates"> = read("updates")

export const shared = (key: string): Effect.Effect<unknown, never, Host> => Host.useSync((host) => host.shared(key))

export const storageGet = (key: string): Effect.Effect<string | null, never, Host> =>
  Host.useSync((host) => host.storageGet(key))
