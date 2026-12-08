import assert from "node:assert/strict"
import { byId, listenerOf, modifiers, mountView, until } from "./support.mjs"

const { Gpui, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

const Message = UiSchema.TaggedEnum({ Got: { event: Schema.String } })

const seen = []
const got = (event) => (payload) => {
  seen.push([event, payload])
  return Message.Got({ event })
}

const mouseEvents = [
  "mouse_down_left",
  "mouse_down_right",
  "mouse_down_middle",
  "mouse_up_left",
  "mouse_up_right",
  "mouse_up_middle"
]

const Events = Gpui.component({
  name: "Events",
  model: Schema.Struct({ log: Schema.Array(Schema.String) }),
  message: Message
}).make({
  init: () => ({ log: [] }),
  update: { Got: ($, message) => $.evolve({ log: [...$.model.log, message.event] }) },
  view: (h) =>
    h.col.children(
      h.div.id("click").on("click", got("click")),
      mouseEvents.reduce((element, event) => element.on(event, got(event)), h.div.id("mouse")),
      h.div.id("move").on("mouse_move", got("mouse_move")).on("window_mouse_move", got("window_mouse_move")).on(
        "window_mouse_up",
        got("window_mouse_up")
      ),
      h.div.id("hover").on("hover", got("hover")),
      h.div.id("keys")
        .on("key_down", (key) => {
          seen.push(["key_down", key])
          return key.key === "enter" ? Message.Got({ event: "key_down" }) : undefined
        }, { preventDefault: true })
        .on("key_up", (key) => {
          seen.push(["key_up", key])
          return undefined
        }, { preventDefault: "always" }),
      h.div.id("plain-key").on("key_down", got("plain_key_down")),
      h.div.id("wheel").on("scroll_wheel", got("scroll_wheel")),
      h.div.id("size").on("size_change", got("size_change")),
      h.div.id("drop").on("drop", got("drop"))
    )
})

const { cx, view } = await mountView(Gpui.view(Events))
const root = view.render(cx)

const fire = (id, method, event, button) => {
  const element = byId(root, id)
  assert.ok(element, `an element with id ${id}`)
  const listener = listenerOf(element, method, button)
  assert.equal(typeof listener, "function", `${id} listens with ${method}${button ? ` ${button}` : ""}`)
  const eventCx = { stopped: 0, stop_propagation() { eventCx.stopped++ } }
  listener(event, eventCx)
  return eventCx
}

const last = () => seen.at(-1)

const click = { click_count: 2, modifiers: { ...modifiers, shift: true }, extra: "dropped" }
fire("click", "on_click", click)
assert.deepEqual(last(), ["click", { click_count: 2, modifiers: { ...modifiers, shift: true } }])
assert.notEqual(last()[1].modifiers, click.modifiers, "payloads are copies")

const press = (button) => ({
  button,
  click_count: 1,
  position: { x: 3, y: 4 },
  local_position: { x: 1, y: 2 },
  bounds: { x: 0, y: 0, width: 10, height: 10 },
  modifiers
})
for (const button of ["left", "right", "middle"]) {
  fire("mouse", "on_mouse_down", press(button), button)
  assert.deepEqual(last(), [`mouse_down_${button}`, {
    button,
    click_count: 1,
    position: { x: 3, y: 4 },
    local_position: { x: 1, y: 2 },
    modifiers
  }])
  fire("mouse", "on_mouse_up", press(button), button)
  assert.equal(last()[0], `mouse_up_${button}`)
}

const move = { position: { x: 5, y: 6 }, local_position: { x: 1, y: 1 }, modifiers, pressed_button: "left" }
fire("move", "on_mouse_move", move)
assert.deepEqual(last(), ["mouse_move", {
  position: { x: 5, y: 6 },
  local_position: { x: 1, y: 1 },
  modifiers,
  pressed_button: "left"
}])
fire("move", "on_window_mouse_move", { position: { x: 7, y: 8 }, local_position: { x: 0, y: 0 }, modifiers })
assert.deepEqual(last(), ["window_mouse_move", {
  position: { x: 7, y: 8 },
  local_position: { x: 0, y: 0 },
  modifiers,
  pressed_button: undefined
}])
fire("move", "on_window_mouse_up", press("left"), "left")
assert.equal(last()[0], "window_mouse_up")

fire("hover", "on_hover", true)
assert.deepEqual(last(), ["hover", true])
fire("hover", "on_hover", false)
assert.deepEqual(last(), ["hover", false])

const key = (name, extra = {}) => ({ key: name, keystroke: name, modifiers, ...extra })
const ignored = fire("keys", "on_key_down", key("a", { key_char: "a", is_held: false }))
assert.deepEqual(last(), ["key_down", { key: "a", keystroke: "a", key_char: "a", is_held: false, modifiers }])
assert.equal(ignored.stopped, 0, "preventDefault true leaves a key the handler ignores alone")
const taken = fire("keys", "on_key_down", key("enter"))
assert.deepEqual(last(), ["key_down", { key: "enter", keystroke: "enter", key_char: undefined, is_held: undefined, modifiers }])
assert.equal(taken.stopped, 1, "preventDefault true stops a key the handler turns into a message")
const always = fire("keys", "on_key_up", key("a"))
assert.equal(last()[0], "key_up")
assert.equal(always.stopped, 1, "preventDefault always stops the event whatever the handler returns")
const plain = fire("plain-key", "on_key_down", key("x"))
assert.equal(plain.stopped, 0, "without preventDefault the event propagates")

fire("wheel", "on_scroll_wheel", {
  delta: { x: 0, y: -3 },
  delta_lines: { x: 0, y: -1 },
  touch_phase: "moved",
  position: { x: 1, y: 1 },
  modifiers
})
assert.deepEqual(last(), ["scroll_wheel", {
  delta: { x: 0, y: -3 },
  delta_lines: { x: 0, y: -1 },
  touch_phase: "moved",
  position: { x: 1, y: 1 },
  modifiers
}])

fire("size", "on_size_change", { width: 120, height: 40 })
assert.deepEqual(last(), ["size_change", { width: 120, height: 40 }])

const paths = ["/a", "/b"]
fire("drop", "on_drop", { paths })
assert.deepEqual(last(), ["drop", { paths: ["/a", "/b"] }])
assert.notEqual(last()[1].paths, paths)

const before = cx.notifications
await until(() => cx.notifications > before, "the dispatched messages to commit")

view.close(cx)
console.log("events: every gpui-kit listener, plain payload copies and preventDefault passed")
