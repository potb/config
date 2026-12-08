import {
  div,
  image,
  svg,
  type ClickEvent,
  type Context,
  type KeyEvent,
  type Modifiers,
  type MouseButtonEvent,
  type MouseMoveEvent,
  type NativeElement,
  type ScrollWheelEvent
} from "gpui-kit"
import { Button, h_flex, Scrollbar, v_flex } from "gpui-base"
import type * as Renderer from "effect/ui/Renderer"
import type * as View from "effect/ui/View"
import { makeNode, type GNode } from "./Node.ts"
import { resolveArg, type ReplayEnv } from "./Theme.ts"
import {
  callsProp,
  type Call,
  type ClickPayload,
  type Ctor,
  ctorProp,
  type EventName,
  idProp,
  type KeyPayload,
  type MouseButton,
  type MouseMovePayload,
  type MousePayload,
  type Point,
  type ScrollWheelPayload
} from "./Vocabulary.ts"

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
    setEvents: (node, handlers, dispatch, options) => {
      node.events = Object.keys(handlers).length === 0 ? undefined : { handlers, dispatch, options }
    },
    elements: ["gpui"],
    controlled: new Set(),
    runsMounts: false,
    commit: onCommit
  }
  return { host, root }
}

const ctorOf = (node: GNode): Ctor | undefined => {
  const ctor = node.props.get(ctorProp)
  return Array.isArray(ctor) ? (ctor as unknown as Ctor) : undefined
}

const defaultId = (node: GNode): string => `e${node.id}`

const create = (node: GNode): NativeElement => {
  const ctor = ctorOf(node)
  const explicit = node.props.get(idProp)
  const id = typeof explicit === "string" ? explicit : defaultId(node)
  switch (node.tag) {
    case "col":
      return v_flex().id(id)
    case "row":
      return h_flex().id(id)
    case "svg":
      return svg(ctor?.[0] === "src" ? ctor[1] : "").id(id)
    case "image":
      return image(ctor?.[0] === "src" ? ctor[1] : "").id(id)
    case "button":
      return Button.new(ctor?.[0] === "key" ? ctor[1] : id)
    case "scrollbar":
      return ctor?.[0] === "horizontal"
        ? Scrollbar.horizontal(ctor[1])
        : ctor?.[0] === "vertical"
        ? Scrollbar.vertical(ctor[1])
        : Scrollbar.new(id)
    default:
      return div().id(id)
  }
}

const callsOf = (node: GNode): ReadonlyArray<Call> => {
  const calls = node.props.get(callsProp)
  return Array.isArray(calls) ? calls : []
}

const modifiersOf = (modifiers: Modifiers): Modifiers => ({
  shift: modifiers.shift,
  control: modifiers.control,
  alt: modifiers.alt,
  platform: modifiers.platform,
  function: modifiers.function
})

const pointOf = (point: Point): Point => ({ x: point.x, y: point.y })

const optionalPoint = (point: Point | undefined): Point | undefined => point === undefined ? undefined : pointOf(point)

const clickPayload = (event: ClickEvent): ClickPayload => ({
  click_count: event.click_count,
  modifiers: modifiersOf(event.modifiers)
})

const mousePayload = (event: MouseButtonEvent): MousePayload => ({
  button: event.button,
  click_count: event.click_count,
  position: pointOf(event.position),
  local_position: optionalPoint(event.local_position),
  modifiers: modifiersOf(event.modifiers)
})

interface MoveEvent extends MouseMoveEvent {
  readonly pressed_button?: MouseButton
}

const movePayload = (event: MoveEvent): MouseMovePayload => ({
  position: pointOf(event.position),
  local_position: pointOf(event.local_position),
  modifiers: modifiersOf(event.modifiers),
  pressed_button: event.pressed_button
})

const keyPayload = (event: KeyEvent): KeyPayload => ({
  key: event.key,
  keystroke: event.keystroke,
  key_char: event.key_char,
  is_held: event.is_held,
  modifiers: modifiersOf(event.modifiers)
})

const wheelPayload = (event: ScrollWheelEvent): ScrollWheelPayload => ({
  delta: pointOf(event.delta),
  delta_lines: optionalPoint(event.delta_lines),
  touch_phase: event.touch_phase,
  position: pointOf(event.position),
  modifiers: modifiersOf(event.modifiers)
})

type Fire = (payload: unknown, cx: Context) => void

type Listen = (element: NativeElement, fire: Fire) => NativeElement

type Listener = (...args: ReadonlyArray<unknown>) => NativeElement

const listen = (element: NativeElement, method: string, ...args: ReadonlyArray<unknown>): NativeElement => {
  const fn = (element as unknown as Record<string, Listener | undefined>)[method]
  if (typeof fn !== "function") throw new Error(`effect-gpui: this herdr-app has no ${method}`)
  return fn.apply(element, [...args])
}

const mouseDown = (button: MouseButton): Listen => (element, fire) =>
  element.on_mouse_down(button, (event, cx) => fire(mousePayload(event), cx))

const mouseUp = (button: MouseButton): Listen => (element, fire) =>
  element.on_mouse_up(button, (event, cx) => fire(mousePayload(event), cx))

const listeners: { readonly [K in EventName]: Listen } = {
  click: (element, fire) => element.on_click((event, cx) => fire(clickPayload(event), cx)),
  mouse_down_left: mouseDown("left"),
  mouse_down_right: mouseDown("right"),
  mouse_down_middle: mouseDown("middle"),
  mouse_up_left: mouseUp("left"),
  mouse_up_right: mouseUp("right"),
  mouse_up_middle: mouseUp("middle"),
  mouse_move: (element, fire) => element.on_mouse_move((event, cx) => fire(movePayload(event), cx)),
  window_mouse_move: (element, fire) =>
    listen(element, "on_window_mouse_move", (event: MoveEvent, cx: Context) => fire(movePayload(event), cx)),
  window_mouse_up: (element, fire) =>
    listen(element, "on_window_mouse_up", "left", (event: MouseButtonEvent, cx: Context) => fire(mousePayload(event), cx)),
  hover: (element, fire) => element.on_hover((hovered, cx) => fire(hovered === true, cx)),
  key_down: (element, fire) => element.on_key_down((event, cx) => fire(keyPayload(event), cx)),
  key_up: (element, fire) => element.on_key_up((event, cx) => fire(keyPayload(event), cx)),
  scroll_wheel: (element, fire) => element.on_scroll_wheel((event, cx) => fire(wheelPayload(event), cx)),
  size_change: (element, fire) =>
    element.on_size_change((size, cx) => fire({ width: size.width, height: size.height }, cx)),
  drop: (element, fire) => element.on_drop((event, cx) => fire({ paths: [...event.paths] }, cx))
}

const isEventName = (name: string): name is EventName => Object.hasOwn(listeners, name)

const stop = (cx: Context): void => {
  cx.stop_propagation()
}

const wire = (node: GNode, element: NativeElement, name: EventName): NativeElement =>
  listeners[name](element, (payload, cx) => {
    const events = node.events
    const handler = events?.handlers[name]
    if (events === undefined || handler === undefined) return
    const options: View.EventOptions | undefined = events.options[name]
    if (options?.preventDefault === "always") stop(cx)
    events.dispatch(name, handler, payload, (applied) => {
      if (applied.preventDefault === true) stop(cx)
    })
  })

const apply = (element: NativeElement, call: Call, env: ReplayEnv): NativeElement => {
  const [method, args] = call
  const target = element as unknown as Record<string, (...args: ReadonlyArray<unknown>) => NativeElement>
  const fn = target[method]
  if (typeof fn !== "function") throw new Error(`effect-gpui: gpui elements have no method ${method}`)
  return fn.apply(element, args.map((arg) => resolveArg(arg, env)))
}

export const replay = (node: GNode, env: ReplayEnv): NativeElement | string => {
  if (node.tag === "#text") return node.text
  let element = create(node)
  for (const call of callsOf(node)) element = apply(element, call, env)
  const handlers = node.events?.handlers
  if (handlers !== undefined) {
    for (const name of Object.keys(handlers)) {
      if (isEventName(name)) element = wire(node, element, name)
    }
  }
  if (node.children.length === 0) return element
  return element.children(node.children.map((child) => replay(child, env)))
}

export const replayRoot = (root: GNode, env: ReplayEnv): NativeElement | string => {
  const children = root.children
  if (children.length === 1) return replay(children[0]!, env)
  if (children.length === 0) return ""
  return v_flex().children(children.map((child) => replay(child, env)))
}
