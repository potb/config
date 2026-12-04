import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { type ExecOptions, type ExecResult, Host } from "./GpuiHost.ts"

export type { ExecOptions, ExecResult }

export class HerdrError extends Data.TaggedError("HerdrError")<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

const describe = (cause: unknown): string => cause instanceof Error ? cause.message : String(cause)

export const exec = (
  command: string,
  args: ReadonlyArray<string> = [],
  options?: ExecOptions
): Effect.Effect<ExecResult, HerdrError, Host> =>
  Host.use((host) =>
    Effect.tryPromise({
      try: () => host.exec(command, args, options),
      catch: (cause) => new HerdrError({ operation: `exec ${command}`, message: describe(cause), cause })
    })
  )

export const run = (
  name: string,
  args?: Readonly<Record<string, unknown>>
): Effect.Effect<void, HerdrError, Host> =>
  Host.use((host) =>
    Effect.try({
      try: () => host.run(name, args),
      catch: (cause) => new HerdrError({ operation: `run ${name}`, message: describe(cause), cause })
    })
  )

export const home: Effect.Effect<string, never, Host> = Host.useSync((host) => host.home())
