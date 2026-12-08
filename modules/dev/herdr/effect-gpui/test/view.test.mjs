import assert from "node:assert/strict"
import { log } from "gpui-kit"
import { calls } from "herdr"
import { click, find, handlerOf, methods, mountView, textOf, until } from "./support.mjs"

const { Gpui, GpuiCommand, Layer, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

const seen = []
const accent = Gpui.themed((theme) => {
  seen.push(theme)
  return "#123456"
})

const Message = UiSchema.TaggedEnum({ Clicked: {}, Resized: {} })

const Counter = Gpui.component({
  name: "Counter",
  model: Schema.Struct({ count: Schema.Number }),
  message: Message
}).make({
  init: () => ({ count: 0 }),
  update: {
    Clicked: ($) => $.evolve({ count: $.model.count + 1 }),
    Resized: ($) => $.run(GpuiCommand.run("layout.resize", { id: "counter", px: 42 }))
  },
  view: (h, model) =>
    h.col.gap(6).bg(accent).px(4).gap(8).children(
      h.row.text_size(13).children(`count ${model.count}`),
      h.div.cursor_pointer().hover(Gpui.themed(() => (style) => style.bg("#abcdef"))).on("click", Message.Clicked())
        .children("+1"),
      h.div.id("resize").on("click", Message.Resized()).children("resize")
    )
})

const ran = []
const fakeHost = Layer.succeed(Gpui.Host, {
  run: (name, args) => {
    ran.push([name, args])
  },
  exec: () => Promise.reject(new Error("exec is not faked")),
  home: () => "/fake/home"
})

const { cx, view } = await mountView(Gpui.view(Counter, { layer: fakeHost }))

log.length = 0
const root = view.render(cx)
assert.equal(root.kind, "v_flex")
assert.deepEqual(methods(root), ["id", "gap", "bg", "px", "gap", "children"])
assert.deepEqual(root.calls[1][1], [6])
assert.deepEqual(root.calls[2][1], ["#123456"])
assert.deepEqual(root.calls[4][1], [8])
assert.match(root.calls[0][1][0], /^e\d+$/)
assert.equal(seen.length, 1, "a themed value resolves once per render")

const row = find(root, (element) => element.kind === "h_flex")
assert.deepEqual(methods(row), ["id", "text_size", "children"])
assert.equal(textOf(row), "count 0")

const button = find(root, (element) => element.kind === "div" && textOf(element) === "+1")
assert.deepEqual(methods(button), ["id", "cursor_pointer", "hover", "on_click", "children"])
const hover = handlerOf(button, "hover")
assert.equal(typeof hover, "function", "a themed callback style resolves to the callback")

const resize = find(root, (element) => element.kind === "div" && textOf(element) === "resize")
assert.deepEqual(methods(resize), ["id", "on_click", "children"], "a click adds no cursor style on its own")
assert.equal(resize.calls[0][1][0], "resize", "an explicit id replaces the default one")

view.render(cx)
assert.equal(seen.length, 2, "a themed value resolves again on the next render, so it follows theme switches")
const id = root.calls[0][1][0]

const before = cx.notifications
click(button)
await until(() => cx.notifications > before, "the click to re-commit")
const after = view.render(cx)
assert.equal(textOf(find(after, (element) => element.kind === "h_flex")), "count 1")
assert.equal(after.calls[0][1][0], id, "element ids are stable across commits")

click(find(after, (element) => element.kind === "div" && textOf(element) === "resize"))
await until(() => ran.length > 0, "GpuiCommand.run to reach the Gpui.Host")
assert.deepEqual(ran, [["layout.resize", { id: "counter", px: 42 }]])
assert.equal(calls.length, 0, "the faked host replaced the herdr one")

const live = await mountView(Gpui.view(Counter))
const liveRoot = live.view.render(live.cx)
click(find(liveRoot, (element) => element.kind === "div" && textOf(element) === "resize"))
await until(() => calls.length > 0, "GpuiCommand.run to reach herdr through the live host")
assert.deepEqual(calls, [["run", ["layout.resize", { id: "counter", px: 42 }]]])

assert.equal(Gpui.mix("#000000", "#ffffff", 0.5), "#808080")
assert.equal(Gpui.mix("#102030", "#ffffff", 0), "#102030")
assert.equal(Gpui.mix("#102030", "#a0b0c0", 1), "#a0b0c0")

view.close(cx)
live.view.close(live.cx)
console.log("view: replay order, themed values, Gpui.mix, click dispatch and GpuiCommand.run passed")
