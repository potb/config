import assert from "node:assert/strict"
import { calls, state } from "herdr"
import { mountView, settle, sleep } from "effect-gpui-test"
import Potb from "../main.js"
import { initial, paint } from "../sheet-side/space-list.js"

const space = (id, name) => ({ id, name, machine: null, active: id === "s1", status: null, folder: "/tmp", tabs: [] })
const spaces = [space("s1", "one"), space("s2", "two")]
const stored = { s1: "ansi5", s2: "ansi2" }

const unread = { ...initial, live: true, spaces }
assert.equal(paint(unread), null, "no colors are assigned before the stored colors are read")

const read = { ...unread, colors: stored, colorsLoaded: true }
assert.equal(paint(read), null, "stored colors are kept")

const fresh = paint({ ...unread, colorsLoaded: true, spaces: [...spaces, space("s3", "three")], colors: stored })
assert.ok(fresh !== null && fresh.s1 === "ansi5" && fresh.s2 === "ansi2" && typeof fresh.s3 === "string", "a new space gets a color")

state.spaces = spaces
state.shared.set("space.colors", stored)
const mounted = await mountView(Potb, { view: "sheet-side", part: "spaces" })
await settle(mounted.view, mounted.cx)
await sleep(50)
await settle(mounted.view, mounted.cx)
const writes = calls.filter(([name, args]) => name === "setShared" && args[0] === "space.colors")
assert.deepEqual(writes, [], "mounting never overwrites the stored colors")
assert.deepEqual(state.shared.get("space.colors"), stored)
mounted.view.close(mounted.cx)

state.shared.delete("space.colors")
const before = calls.length
const blank = await mountView(Potb, { view: "sheet-side", part: "spaces" })
await settle(blank.view, blank.cx)
await sleep(50)
await settle(blank.view, blank.cx)
const assigned = state.shared.get("space.colors")
assert.ok(calls.slice(before).some(([name, args]) => name === "setShared" && args[0] === "space.colors"), "spaces without stored colors get some")
assert.ok(assigned && typeof assigned.s1 === "string" && typeof assigned.s2 === "string")
blank.view.close(blank.cx)
