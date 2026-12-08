import type * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"

export interface GNodeEvents {
  readonly handlers: Readonly<Record<string, View.Handler<unknown, any>>>
  readonly dispatch: Renderer.Dispatch
  readonly options: Readonly<Record<string, View.EventOptions>>
}

export interface GNode {
  readonly id: number
  readonly tag: string
  text: string
  readonly props: Map<string, unknown>
  readonly children: Array<GNode>
  parent: GNode | undefined
  events: GNodeEvents | undefined
}

let next = 0

export const makeNode = (tag: string, text = ""): GNode => ({
  id: ++next,
  tag,
  text,
  props: new Map(),
  children: [],
  parent: undefined,
  events: undefined
})
