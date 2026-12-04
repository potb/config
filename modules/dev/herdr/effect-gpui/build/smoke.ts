import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import * as Component from "effect/ui/Component"
import * as Renderer from "effect/ui/Renderer"
import * as UiSchema from "effect/ui/UiSchema"
import { styleKeys } from "../src/styleKeys.generated.ts"

interface SmokeNode {
  readonly tag: string
  text: string | undefined
  readonly props: Record<string, unknown>
  readonly attrs: Record<string, string>
  readonly children: Array<SmokeNode>
  parent: SmokeNode | undefined
}

export interface SmokeResult {
  readonly commits: number
  readonly before: string
  readonly after: string
  readonly decoded: { readonly count: number }
  readonly greeting: string
  readonly styleKeyCount: number
}

const node = (tag: string, text?: string): SmokeNode => ({
  tag,
  text,
  props: {},
  attrs: {},
  children: [],
  parent: undefined
})

const detach = (child: SmokeNode): void => {
  const parent = child.parent
  if (parent === undefined) return
  parent.children.splice(parent.children.indexOf(child), 1)
  child.parent = undefined
}

const textOf = (root: SmokeNode): string =>
  root.text ?? root.children.map(textOf).join("")

const makeHost = (onCommit: () => void): Renderer.Host<SmokeNode> => ({
  createElement: (tag) => node(tag),
  createText: (text) => node("#text", text),
  setText: (target, text) => {
    target.text = text
  },
  setAttr: (target, name, value) => {
    if (value === undefined) delete target.attrs[name]
    else target.attrs[name] = value
  },
  setProp: (target, name, value) => {
    target.props[name] = value
  },
  insertBefore: (parent, child, ref) => {
    detach(child)
    const at = ref === undefined ? -1 : parent.children.indexOf(ref)
    if (at < 0) parent.children.push(child)
    else parent.children.splice(at, 0, child)
    child.parent = parent
  },
  remove: detach,
  parentOf: (target) => target.parent,
  nextOf: (target) => {
    const parent = target.parent
    return parent === undefined ? undefined : parent.children[parent.children.indexOf(target) + 1]
  },
  setEvents: () => {},
  elements: "any",
  controlled: new Set(),
  runsMounts: false,
  commit: onCommit
})

const Greeting = Context.Reference<string>("effect-gpui/smoke/Greeting", { defaultValue: () => "hello" })

const Model = Schema.Struct({ count: Schema.Number })
const Message = UiSchema.TaggedEnum({ Bumped: {} })

const Counter = Component.define({ name: "Counter", model: Model, message: Message }).make({
  init: ($) => $.set({ count: 1 }),
  update: ($, message) => Message.match(message, { Bumped: () => $.set({ count: $.model.count + 1 }) }),
  view: (h, model) => h.el("col", `count ${model.count}`)
})

export const runSmoke = (): Promise<SmokeResult> => {
  let commits = 0
  const container = node("root")
  const host = makeHost(() => {
    commits++
  })
  const program = Effect.gen(function*() {
    const greeting = yield* Greeting
    const root = yield* Renderer.mount(Counter, {}, container)
    yield* Effect.sleep("5 millis")
    const before = textOf(container)
    root.send(Message.Bumped())
    yield* Effect.sleep("5 millis")
    const after = textOf(container)
    const decoded = Schema.decodeUnknownSync(Model)({ count: 3 })
    return { commits, before, after, decoded, greeting, styleKeyCount: styleKeys.length }
  }).pipe(Effect.scoped, Effect.provide(Renderer.layer(host)))
  return Effect.runPromiseExit(program).then((exit) => {
    if (Exit.isSuccess(exit)) return exit.value
    throw new Error(Cause.pretty(exit.cause))
  })
}
