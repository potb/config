import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Command from "effect/ui/Command"
import * as Component from "effect/ui/Component"
import * as Herdr from "./Herdr.ts"

export const Run: Command.Factory<
  { readonly name: string; readonly args: { readonly [key: string]: unknown } },
  Component.Noop
> = Command.make(
  "GpuiCommand.run",
  { args: { name: Schema.String, args: Schema.Record(Schema.String, Schema.Unknown) } },
  ({ args, name }) => Herdr.run(name, args).pipe(Effect.ignore, Effect.as(Component.noop))
)

export const run = (name: string, args: { readonly [key: string]: unknown } = {}) => Run.make({ name, args })
