import type { Modifiers, NativeElement } from "gpui-kit"
import * as Component from "effect/ui/Component"
import * as View from "effect/ui/View"
import type { Host } from "./GpuiHost.ts"
import type { GNode } from "./Node.ts"
import { styleKeys, type StyleKey } from "./styleKeys.generated.ts"
import type { FocusName, FocusRef, ScrollName, ScrollRef, Themed } from "./Theme.ts"

export type { StyleKey }

export { styleKeys }

export const callsProp = "~gpui"

export const idProp = "~gpui.id"

export const ctorProp = "~gpui.ctor"

export type Ctor = readonly [kind: "src" | "key" | "horizontal" | "vertical", arg: string]

export type Call = readonly [method: StyleKey, args: ReadonlyArray<unknown>]

type RawArgs<K extends StyleKey> = NativeElement[K] extends (this: any, ...args: infer A) => any ? A : never

export type Args<K extends StyleKey> = RawArgs<K> extends infer A extends ReadonlyArray<unknown>
  ? { [I in keyof A]: A[I] | Themed<A[I]> }
  : never

export type Styles<Self> = { readonly [K in StyleKey]: (...args: Args<K>) => Self }

export type MouseButton = "left" | "right" | "middle" | "back" | "forward"

export interface Point {
  readonly x: number
  readonly y: number
}

export interface ClickPayload {
  readonly click_count: number
  readonly modifiers: Readonly<Modifiers>
}

export interface MousePayload {
  readonly button: MouseButton
  readonly click_count: number
  readonly position: Point
  readonly local_position: Point | undefined
  readonly modifiers: Readonly<Modifiers>
}

export interface MouseMovePayload {
  readonly position: Point
  readonly local_position: Point
  readonly modifiers: Readonly<Modifiers>
  readonly pressed_button: MouseButton | undefined
}

export interface KeyPayload {
  readonly key: string
  readonly keystroke: string
  readonly key_char: string | undefined
  readonly is_held: boolean | undefined
  readonly modifiers: Readonly<Modifiers>
}

export interface ScrollWheelPayload {
  readonly delta: Point
  readonly delta_lines: Point | undefined
  readonly touch_phase: "started" | "moved" | "ended" | "cancelled"
  readonly position: Point
  readonly modifiers: Readonly<Modifiers>
}

export interface SizePayload {
  readonly width: number
  readonly height: number
}

export interface DropPayload {
  readonly paths: ReadonlyArray<string>
}

export interface Handlers {
  readonly click: ClickPayload
  readonly mouse_down_left: MousePayload
  readonly mouse_down_right: MousePayload
  readonly mouse_down_middle: MousePayload
  readonly mouse_up_left: MousePayload
  readonly mouse_up_right: MousePayload
  readonly mouse_up_middle: MousePayload
  readonly mouse_move: MouseMovePayload
  readonly window_mouse_move: MouseMovePayload
  readonly window_mouse_up: MousePayload
  readonly hover: boolean
  readonly key_down: KeyPayload
  readonly key_up: KeyPayload
  readonly scroll_wheel: ScrollWheelPayload
  readonly size_change: SizePayload
  readonly drop: DropPayload
}

export type EventName = keyof Handlers

type TagIs<T extends string> = { readonly "~Tag"?: T }

type Chain<This, Add = never> = View.WithRequirements<This, Add>

export interface GpuiElement<
  out Msg,
  out R = never,
  in out E = Handlers,
  in out Node = GNode,
  out Tag extends string = string
> extends Omit<Styles<GpuiElement<Msg, R, E, Node, Tag>>, "track_focus" | "track_scroll"> {
  id<This>(this: This, id: string): Chain<This>
  track_focus<This, const N extends string>(this: This, ref: FocusRef<N>): Chain<This, FocusName<N>>
  track_scroll<This, const N extends string>(this: This, ref: ScrollRef<N>): Chain<This, ScrollName<N>>
  src<This extends TagIs<"svg" | "image">>(this: This, path: string): Chain<This>
  horizontal<This extends TagIs<"scrollbar">>(this: This, id: string): Chain<This>
  vertical<This extends TagIs<"scrollbar">>(this: This, id: string): Chain<This>
}

const withProp = <B extends View.ElementBuilder<any, any, any, any>>(builder: B, name: string, value: unknown): B =>
  View.withFields(builder, { elementProps: { ...builder.elementProps, [name]: value } })

export class GpuiElement<
  out Msg,
  out R = never,
  in out E = Handlers,
  in out Node = GNode,
  out Tag extends string = string
> extends View.ContainerBuilder<Msg, R, E, Node, Tag> {
  declare readonly "~With"?: GpuiElement<Msg, R | this["~Add"], E, Node, Tag>

  override key(key: string): this {
    const keyed = super.key(key)
    return this.tag === "button" ? withProp(keyed, ctorProp, ["key", key] satisfies Ctor) : keyed
  }
}

const callsOf = (builder: View.ElementBuilder<any, any, any, any>): ReadonlyArray<Call> => {
  const calls = builder.elementProps[callsProp]
  return Array.isArray(calls) ? calls : []
}

const record = function(this: GpuiElement<unknown>, method: StyleKey, args: ReadonlyArray<unknown>) {
  return withProp(this, callsProp, [...callsOf(this), [method, args]])
}

const define = (key: string, value: (this: GpuiElement<unknown>, ...args: Array<any>) => unknown): void => {
  Object.defineProperty(GpuiElement.prototype, key, {
    value,
    writable: true,
    enumerable: false,
    configurable: true
  })
}

for (const key of styleKeys) {
  define(key, function(...args: ReadonlyArray<unknown>) {
    return record.call(this, key, args)
  })
}

define("id", function(id: string) {
  return withProp(this, idProp, id)
})

for (const kind of ["src", "horizontal", "vertical"] as const) {
  define(kind, function(arg: string) {
    return withProp(this, ctorProp, [kind, arg] satisfies Ctor)
  })
}

export const tagNames = ["col", "row", "div", "svg", "image", "button", "scrollbar"] as const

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

export const el: Tags<never> = tags as unknown as Tags<never>

export function helper<Out>(build: (h: Tags<never>) => Out): Out
export function helper<S extends { readonly Type: unknown }, Out>(message: S, build: (h: Tags<S["Type"]>) => Out): Out
export function helper(first: unknown, second?: (h: any) => unknown): unknown {
  const build = second ?? (first as (h: unknown) => unknown)
  return build(el)
}

export const vocabulary: View.Vocabulary<Elements> = { name, tags }

export const component: Component.Define<Elements> = Component.withElements(vocabulary)

export const callsOfProps = (props: Readonly<Record<string, unknown>>): ReadonlyArray<Call> => {
  const calls = props[callsProp]
  return Array.isArray(calls) ? calls : []
}
