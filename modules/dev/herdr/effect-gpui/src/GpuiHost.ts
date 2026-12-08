import * as herdr from "herdr"
import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import type * as Stream from "effect/Stream"

export type ExecResult = herdr.ExecResult

export interface ExecOptions {
  readonly cwd?: string
  readonly on?: string | null
  readonly timeout?: number
}

export type LayoutOptions = Record<string, boolean | string>

export interface HostService {
  readonly run: (name: string, args?: Readonly<Record<string, unknown>>) => void
  readonly exec: (
    command: string,
    args?: ReadonlyArray<string>,
    options?: ExecOptions
  ) => Promise<ExecResult>
  readonly home: () => string
  readonly checking: typeof herdr.checking
  readonly props: () => unknown
  readonly hc: (args: ReadonlyArray<string>) => Promise<ExecResult>
  readonly readTextFile: typeof herdr.readTextFile
  readonly notify: typeof herdr.notify
  readonly openOverlay: typeof herdr.openOverlay
  readonly closeOverlay: typeof herdr.closeOverlay
  readonly shared: typeof herdr.shared
  readonly setShared: typeof herdr.setShared
  readonly setAgentOrder: (addresses: ReadonlyArray<string>) => void
  readonly knownAgents: typeof herdr.knownAgents
  readonly watchFolder: typeof herdr.watchFolder
  readonly storageGet: (key: string) => string | null
  readonly storageSet: (key: string, value: string | null) => void
  readonly spaces: typeof herdr.spaces
  readonly panes: typeof herdr.panes
  readonly terminals: typeof herdr.terminals
  readonly agents: typeof herdr.agents
  readonly focused: typeof herdr.focused
  readonly machines: typeof herdr.machines
  readonly layout: typeof herdr.layout
  readonly layoutOptions: () => LayoutOptions
  readonly window: typeof herdr.window
  readonly settings: typeof herdr.settings
  readonly keys: typeof herdr.keys
  readonly theme: typeof herdr.theme
  readonly updates: typeof herdr.updates
}

export class Host extends Context.Service<Host, HostService>()("effect-gpui/Gpui/Host") {}

export type ScrollStrategy = "top" | "center"

export class Handles extends Context.Service<Handles, {
  readonly focus: (name: string) => Effect.Effect<void>
  readonly scrollToItem: (name: string, index: number, strategy?: ScrollStrategy) => Effect.Effect<void>
  readonly writeClipboard: (text: string) => Effect.Effect<void>
  readonly openUrl: (url: string) => Effect.Effect<void>
}>()("effect-gpui/Gpui/Handles") {}

export class Reads extends Context.Service<Reads, {
  readonly register: <A>(read: () => A, equals?: (self: A, that: A) => boolean) => Stream.Stream<A>
}>()("effect-gpui/Gpui/Reads") {}

declare module "effect/ui/Command" {
  interface FrameworkServices {
    readonly GpuiHost: Host
    readonly GpuiHandles: Handles
    readonly GpuiReads: Reads
  }
}

const execOptions = (options: ExecOptions | undefined): { cwd?: string; on?: string | null; timeout?: number } => {
  const out: { cwd?: string; on?: string | null; timeout?: number } = {}
  if (options?.cwd !== undefined) out.cwd = options.cwd
  if (options?.on !== undefined) out.on = options.on
  if (options?.timeout !== undefined) out.timeout = options.timeout
  return out
}

interface Storage {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
  readonly removeItem: (key: string) => void
}

const storage = (): Storage | undefined => {
  const found: unknown = (globalThis as { readonly localStorage?: unknown }).localStorage
  return typeof found === "object" && found !== null ? (found as Storage) : undefined
}

const layoutOptions = (): LayoutOptions => {
  const read = (herdr as unknown as { readonly layoutOptions?: () => LayoutOptions }).layoutOptions
  return typeof read === "function" ? read() : {}
}

export const live: Layer.Layer<Host> = Layer.succeed(Host, {
  run: (name, args) => {
    herdr.run(name, args === undefined ? undefined : { ...args })
  },
  exec: (command, args, options) => herdr.exec(command, args === undefined ? [] : [...args], execOptions(options)),
  home: () => herdr.home(),
  checking: () => herdr.checking(),
  props: (): unknown => herdr.props(),
  hc: (args) => herdr.hc([...args]),
  readTextFile: (path, options) => herdr.readTextFile(path, options),
  notify: (notification) => herdr.notify(notification),
  openOverlay: (spec) => herdr.openOverlay(spec),
  closeOverlay: (id) => herdr.closeOverlay(id),
  shared: (key) => herdr.shared(key),
  setShared: (key, value) => herdr.setShared(key, value),
  setAgentOrder: (addresses) => {
    herdr.setAgentOrder([...addresses])
  },
  knownAgents: (options) => herdr.knownAgents(options),
  watchFolder: (path) => herdr.watchFolder(path),
  storageGet: (key) => storage()?.getItem(key) ?? null,
  storageSet: (key, value) => {
    const store = storage()
    if (store === undefined) return
    if (value === null) store.removeItem(key)
    else store.setItem(key, value)
  },
  spaces: () => herdr.spaces(),
  panes: () => herdr.panes(),
  terminals: () => herdr.terminals(),
  agents: () => herdr.agents(),
  focused: () => herdr.focused(),
  machines: () => herdr.machines(),
  layout: () => herdr.layout(),
  layoutOptions,
  window: () => herdr.window(),
  settings: () => herdr.settings(),
  keys: () => herdr.keys(),
  theme: () => herdr.theme(),
  updates: () => herdr.updates()
})
