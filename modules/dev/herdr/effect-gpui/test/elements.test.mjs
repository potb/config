import assert from "node:assert/strict"
import { scrollHandles } from "gpui-base"
import { state } from "herdr"
import { byId, find, handlerOf, idOf, methods, mountView, textOf } from "./support.mjs"

const { Gpui, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

for (const key of ["spin", "frames", "tooltip", "accessibility_label", "viewport_from_layout", "overflow_y_scrollbar", "mode"]) {
  assert.ok(Gpui.styleKeys.includes(key), `${key} is a style key`)
  assert.equal(typeof Gpui.el.div[key], "function", `elements have ${key}`)
}
for (const key of ["id", "track_focus", "track_scroll"]) {
  assert.equal(typeof Gpui.el.div[key], "function", `elements have ${key}`)
}
assert.deepEqual([...Gpui.tagNames].sort(), ["button", "col", "div", "image", "row", "scrollbar", "svg"])

state.theme = { hover: "#00ff00", muted: "#999999" }

const Message = UiSchema.TaggedEnum({ Noop: {} })

const badge = Gpui.helper((h) => (label = "") => h.div.id(`badge-${label}`).children(label))
const action = Gpui.helper(Message, (h) => (label = "") =>
  h.div.id(`action-${label}`).on("click", Message.Noop()).children(label))

const Tags = Gpui.component({ name: "Tags", model: Schema.Struct({}), message: Message }).make({
  init: () => ({}),
  update: { Noop: ($) => $.model },
  view: (h) =>
    h.col.id("keep").children(
      h.svg.src("icons/close.svg").size(12),
      h.image.src("icons/app.png").id("logo"),
      h.button.key("restore-sidebar").children("restore"),
      h.scrollbar.horizontal("tab-scroll"),
      h.scrollbar.vertical("sheet-spaces"),
      h.div.id("themed").hover(Gpui.themed((t) => (s) => s.bg(t.hover))).text_color(Gpui.themed((t) => t.muted)),
      h.div.id("focus").track_focus(Gpui.focusRef("search")),
      h.div.id("scroll").overflow_y_scrollbar().track_scroll(Gpui.scrollRef("list")),
      badge("static"),
      Gpui.el.row.id("free").children("free"),
      action("go")
    )
})

const { cx, view } = await mountView(Gpui.view(Tags, { focus: ["search"], scroll: ["list"] }))
assert.equal(cx.focusHandles.length, 1, "focus handles are made once in init")
const handlesBefore = scrollHandles.length

const root = view.render(cx)
view.render(cx)
assert.equal(cx.focusHandles.length, 1, "render makes no focus handle")
assert.equal(scrollHandles.length, handlesBefore, "render makes no scroll handle")

assert.equal(idOf(root), "keep", "an explicit id replaces the default")

const svg = find(root, (element) => element.kind === "svg")
assert.deepEqual(svg.args, ["icons/close.svg"])
assert.match(idOf(svg), /^e\d+$/)
assert.deepEqual(methods(svg), ["id", "size"])

const image = find(root, (element) => element.kind === "image")
assert.deepEqual(image.args, ["icons/app.png"])
assert.equal(idOf(image), "logo")

const button = find(root, (element) => element.kind === "Button")
assert.deepEqual(button.args, ["restore-sidebar"])
assert.equal(idOf(button), undefined, "a button is identified by its constructor")
assert.equal(textOf(button), "restore")

const horizontal = find(root, (element) => element.kind === "Scrollbar.horizontal")
assert.deepEqual(horizontal.args, ["tab-scroll"])
const vertical = find(root, (element) => element.kind === "Scrollbar.vertical")
assert.deepEqual(vertical.args, ["sheet-spaces"])

const themed = byId(root, "themed")
const hover = handlerOf(themed, "hover")
assert.equal(typeof hover, "function", "a themed hover resolves to its callback")
const styled = { calls: [], bg(color) { styled.calls.push(color); return styled } }
hover(styled)
assert.deepEqual(styled.calls, ["#00ff00"], "the hover callback reads the theme of the replay")
assert.deepEqual(handlerOf(themed, "text_color"), "#999999")

const focus = byId(root, "focus")
assert.equal(handlerOf(focus, "track_focus"), cx.focusHandles[0], "a focus ref resolves to the view's handle")
const scroll = byId(root, "scroll")
assert.equal(handlerOf(scroll, "track_scroll"), scrollHandles.at(-1), "a scroll ref resolves to the view's handle")

assert.equal(textOf(byId(root, "badge-static")), "static")
assert.equal(textOf(byId(root, "free")), "free")
assert.ok(handlerOf(byId(root, "action-go"), "on_click"), "a helper bound to a message type adds events")

const Unknown = Gpui.component({ name: "Unknown", model: Schema.Struct({}), message: Message }).make({
  init: () => ({}),
  update: { Noop: ($) => $.model },
  view: (h) => h.div.track_focus(Gpui.focusRef("missing"))
})
const unknown = await mountView(Gpui.view(Unknown, { focus: ["search"] }))
assert.throws(() => unknown.view.render(unknown.cx), /no focus handle named missing/)
unknown.view.close(unknown.cx)

view.close(cx)
assert.equal(cx.focusHandles[0].released, true, "closing the view releases its focus handles")
console.log("elements: tags, ids, style keys, themed hover, handles and view helpers passed")
