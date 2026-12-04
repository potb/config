import * as herdr from "herdr"
import * as Context from "effect/Context"
import * as Layer from "effect/Layer"

export type ExecResult = herdr.ExecResult

export interface ExecOptions {
  readonly cwd?: string
  readonly on?: string | null
  readonly timeout?: number
}

export class Host extends Context.Service<Host, {
  readonly run: (name: string, args?: Readonly<Record<string, unknown>>) => void
  readonly exec: (
    command: string,
    args?: ReadonlyArray<string>,
    options?: ExecOptions
  ) => Promise<ExecResult>
  readonly home: () => string
}>()("effect-gpui/Gpui/Host") {}

declare module "effect/ui/Command" {
  interface FrameworkServices {
    readonly GpuiHost: Host
  }
}

const execOptions = (options: ExecOptions | undefined): { cwd?: string; on?: string | null; timeout?: number } => {
  const out: { cwd?: string; on?: string | null; timeout?: number } = {}
  if (options?.cwd !== undefined) out.cwd = options.cwd
  if (options?.on !== undefined) out.on = options.on
  if (options?.timeout !== undefined) out.timeout = options.timeout
  return out
}

export const live: Layer.Layer<Host> = Layer.succeed(Host, {
  run: (name, args) => {
    herdr.run(name, args === undefined ? undefined : { ...args })
  },
  exec: (command, args, options) => herdr.exec(command, args === undefined ? [] : [...args], execOptions(options)),
  home: () => herdr.home()
})
