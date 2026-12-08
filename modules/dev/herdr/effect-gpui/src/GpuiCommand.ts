import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Command from "effect/ui/Command"
import * as Component from "effect/ui/Component"
import { Handles, type HostService, type ScrollStrategy } from "./GpuiHost.ts"
import * as Herdr from "./Herdr.ts"

type Issued<Msg> = Command.Issued<Msg, never, Msg, "Effect">

const quietly = <E, R>(effect: Effect.Effect<unknown, E, R>) =>
  effect.pipe(Effect.ignoreCause({ log: "Warn" }), Effect.as(Component.noop))

export const Run = Command.make(
  "GpuiCommand.run",
  { args: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) } },
  ({ args, name }) => quietly(Herdr.run(name, args))
)

export const run = (name: string, args: { readonly [key: string]: unknown } = {}) => Run.make({ name, args })

const CloseOverlay = Command.make(
  "GpuiCommand.closeOverlay",
  { args: { id: Schema.String } },
  ({ id }) => quietly(Herdr.closeOverlay(id))
)

export const closeOverlay = (id: string) => CloseOverlay.make({ id })

const OpenOverlay = Command.make(
  "GpuiCommand.openOverlay",
  { args: { spec: Schema.Unknown } },
  ({ spec }) => quietly(Herdr.openOverlay(spec as Parameters<HostService["openOverlay"]>[0]))
)

export const openOverlay = (spec: Parameters<HostService["openOverlay"]>[0]) => OpenOverlay.make({ spec })

const Notify = Command.make(
  "GpuiCommand.notify",
  { args: { notification: Schema.Unknown } },
  ({ notification }) => quietly(Herdr.notify(notification as Parameters<HostService["notify"]>[0]))
)

export const notify = (notification: Parameters<HostService["notify"]>[0]) => Notify.make({ notification })

const SetShared = Command.make(
  "GpuiCommand.setShared",
  { args: { key: Schema.String, value: Schema.Unknown } },
  ({ key, value }) => quietly(Herdr.setShared(key, value))
)

export const setShared = (key: string, value: unknown) => SetShared.make({ key, value })

const SetAgentOrder = Command.make(
  "GpuiCommand.setAgentOrder",
  { args: { addresses: Schema.Array(Schema.String) } },
  ({ addresses }) => quietly(Herdr.setAgentOrder(addresses))
)

export const setAgentOrder = (addresses: ReadonlyArray<string>) => SetAgentOrder.make({ addresses })

const Focus = Command.make(
  "GpuiCommand.focus",
  { args: { name: Schema.String } },
  ({ name }) => quietly(Handles.use((handles) => handles.focus(name)))
)

export const focus = (name: string) => Focus.make({ name })

const ScrollToItem = Command.make(
  "GpuiCommand.scrollToItem",
  {
    args: {
      name: Schema.String,
      index: Schema.Number,
      strategy: Schema.optional(Schema.Literals(["top", "center"]))
    }
  },
  ({ index, name, strategy }) => quietly(Handles.use((handles) => handles.scrollToItem(name, index, strategy)))
)

export const scrollToItem = (name: string, index: number, strategy?: ScrollStrategy) =>
  ScrollToItem.make(strategy === undefined ? { name, index } : { name, index, strategy })

const Copy = Command.make(
  "GpuiCommand.copy",
  { args: { text: Schema.String } },
  ({ text }) => quietly(Handles.use((handles) => handles.writeClipboard(text)))
)

export const copy = (text: string) => Copy.make({ text })

const OpenUrl = Command.make(
  "GpuiCommand.openUrl",
  { args: { url: Schema.String } },
  ({ url }) => quietly(Handles.use((handles) => handles.openUrl(url)))
)

export const openUrl = (url: string) => OpenUrl.make({ url })

type Step = Command.Issued<Component.Noop, never, never, "Effect">

export const sequence = (...steps: ReadonlyArray<Step>) =>
  Command.make(
    "GpuiCommand.sequence",
    { args: { steps: Schema.Array(Schema.String) } },
    () => quietly(Effect.forEach(steps, (step) => step.effect, { discard: true }))
  ).make({ steps: steps.map((step) => step.name) })

const After = Command.make(
  "GpuiCommand.after",
  { args: { millis: Schema.Number, message: Schema.Unknown } },
  ({ message, millis }) => Effect.sleep(millis).pipe(Effect.as(message))
)

export const after = <Msg>(duration: Duration.Input, message: Msg): Issued<Msg> =>
  After.make({ millis: Duration.toMillis(duration), message }) as Issued<unknown> as Issued<Msg>
