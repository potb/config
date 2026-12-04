import type { Modifiers, NativeElement } from "gpui-kit"
import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import type { Host } from "./GpuiHost.ts"
import type { GNode } from "./Node.ts"
import { styleKeys, type StyleKey } from "./styleKeys.generated.ts"
import type { Themed } from "./Theme.ts"

export type { StyleKey }

export const callsProp = "~gpui"

export type Call = readonly [method: StyleKey, args: ReadonlyArray<unknown>]

type RawArgs<K extends StyleKey> = NativeElement[K] extends (this: any, ...args: infer A) => any ? A : never

export type Args<K extends StyleKey> = RawArgs<K> extends infer A extends ReadonlyArray<unknown>
  ? { [I in keyof A]: A[I] | Themed<A[I]> }
  : never

export type Styles<Self> = { readonly [K in StyleKey]: (...args: Args<K>) => Self }

export interface ClickPayload {
  readonly click_count: number
  readonly modifiers: Readonly<Modifiers>
}

export interface Handlers {
  readonly click: ClickPayload
}

export interface GpuiElement<
  out Msg,
  out R = never,
  in out E = Handlers,
  in out Node = GNode,
  out Tag extends string = string
> extends Styles<GpuiElement<Msg, R, E, Node, Tag>> {}

export class GpuiElement<
  out Msg,
  out R = never,
  in out E = Handlers,
  in out Node = GNode,
  out Tag extends string = string
> extends View.ContainerBuilder<Msg, R, E, Node, Tag> {
  declare readonly "~With"?: GpuiElement<Msg, R | this["~Add"], E, Node, Tag>
}

const callsOf = (builder: View.ElementBuilder<any, any, any, any>): ReadonlyArray<Call> => {
  const calls = builder.elementProps[callsProp]
  return Array.isArray(calls) ? calls : []
}

const record = function(this: GpuiElement<unknown>, method: StyleKey, args: ReadonlyArray<unknown>) {
  return View.withFields(this, {
    elementProps: { ...this.elementProps, [callsProp]: [...callsOf(this), [method, args]] }
  })
}

for (const key of styleKeys) {
  Object.defineProperty(GpuiElement.prototype, key, {
    value: function(this: GpuiElement<unknown>, ...args: ReadonlyArray<unknown>) {
      return record.call(this, key, args)
    },
    writable: true,
    enumerable: false,
    configurable: true
  })
}

export const tagNames = ["col", "row", "div"] as const

export type TagName = typeof tagNames[number]

export type Tags<Msg> = {
  readonly [K in TagName]: View.Shorthand<GpuiElement<Msg, never, Handlers, GNode, K>>
}

export interface Elements extends View.Elements {
  readonly Tags: Tags<this["Msg"]>
  readonly Host: Host
}

export type H<Msg> = View.WithTags<Msg, unknown, Elements>

export const Elements: Elements | undefined = undefined

export const name = "gpui"

const makeTags = (): Readonly<Record<string, GpuiElement<any, any, any, any, any>>> => {
  const out: Record<string, GpuiElement<any, any, any, any, any>> = {}
  for (const tag of tagNames) out[tag] = View.shorthand(new GpuiElement(tag))
  return out
}

export const tags: Readonly<Record<string, GpuiElement<any, any, any, any, any>>> = makeTags()

export const vocabulary: View.Vocabulary<Elements> = { name, tags }

export const component: Component.Define<Elements> = Component.withElements(vocabulary)

export const callsOfProps = (props: Readonly<Record<string, unknown>>): ReadonlyArray<Call> => {
  const calls = props[callsProp]
  return Array.isArray(calls) ? calls : []
}
