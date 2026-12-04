import { div, type ClickEvent, type NativeElement } from "gpui-kit"
import { h_flex, v_flex } from "gpui-base"
import type * as Renderer from "effect/ui/Renderer"
import { makeNode, type GNode } from "./Node.ts"
import { resolveArg, type Theme } from "./Theme.ts"
import { callsProp, type Call, type ClickPayload } from "./Vocabulary.ts"

export type { GNode }

const detach = (node: GNode): void => {
  const parent = node.parent
  if (parent === undefined) return
  parent.children.splice(parent.children.indexOf(node), 1)
  node.parent = undefined
}

export const makeHost = (onCommit: () => void): { readonly host: Renderer.Host<GNode>; readonly root: GNode } => {
  const root = makeNode("root")
  const host: Renderer.Host<GNode> = {
    createElement: (tag) => makeNode(tag),
    createText: (text) => makeNode("#text", text),
    setText: (node, text) => {
      node.text = text
    },
    setAttr: () => {},
    setProp: (node, name, value) => {
      if (value === undefined) node.props.delete(name)
      else node.props.set(name, value)
    },
    insertBefore: (parent, node, ref) => {
      detach(node)
      const at = ref === undefined ? -1 : parent.children.indexOf(ref)
      if (at < 0) parent.children.push(node)
      else parent.children.splice(at, 0, node)
      node.parent = parent
    },
    remove: detach,
    parentOf: (node) => node.parent,
    nextOf: (node) => {
      const parent = node.parent
      return parent === undefined ? undefined : parent.children[parent.children.indexOf(node) + 1]
    },
    setEvents: (node, handlers, dispatch) => {
      node.events = Object.keys(handlers).length === 0 ? undefined : { handlers, dispatch }
    },
    elements: ["gpui"],
    controlled: new Set(),
    runsMounts: false,
    commit: onCommit
  }
  return { host, root }
}

const create = (tag: string): NativeElement => tag === "col" ? v_flex() : tag === "row" ? h_flex() : div()

const callsOf = (node: GNode): ReadonlyArray<Call> => {
  const calls = node.props.get(callsProp)
  return Array.isArray(calls) ? calls : []
}

const clickPayload = (event: ClickEvent): ClickPayload => ({
  click_count: event.click_count,
  modifiers: {
    shift: event.modifiers.shift,
    control: event.modifiers.control,
    alt: event.modifiers.alt,
    platform: event.modifiers.platform,
    function: event.modifiers.function
  }
})

const apply = (element: NativeElement, call: Call, theme: Theme): NativeElement => {
  const [method, args] = call
  const target = element as unknown as Record<string, (...args: ReadonlyArray<unknown>) => NativeElement>
  const fn = target[method]
  if (typeof fn !== "function") throw new Error(`effect-gpui: gpui elements have no method ${method}`)
  return fn.apply(element, args.map((arg) => resolveArg(arg, theme)))
}

export const replay = (node: GNode, theme: Theme): NativeElement | string => {
  if (node.tag === "#text") return node.text
  let element = create(node.tag).id(`e${node.id}`)
  for (const call of callsOf(node)) element = apply(element, call, theme)
  if (node.events?.handlers["click"] !== undefined) {
    element = element.on_click((event) => {
      const events = node.events
      const handler = events?.handlers["click"]
      if (events === undefined || handler === undefined) return
      events.dispatch("click", handler, clickPayload(event))
    })
  }
  if (node.children.length === 0) return element
  return element.children(node.children.map((child) => replay(child, theme)))
}

export const replayRoot = (root: GNode, theme: Theme): NativeElement | string => {
  const children = root.children
  if (children.length === 1) return replay(children[0]!, theme)
  if (children.length === 0) return ""
  return v_flex().children(children.map((child) => replay(child, theme)))
}
