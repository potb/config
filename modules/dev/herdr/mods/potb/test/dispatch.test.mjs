import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import "effect-gpui-test"
import { pick, Unknown } from "../main.js"
import { AiSpend } from "../ai-spend/view.js"
import { ClaudeUsage } from "../claude-usage/view.js"
import { Menu } from "../menu/view.js"
import { NewMenu } from "../new-menu/view.js"
import { Peek } from "../peek/view.js"
import { sheetSide } from "../sheet-side/view.js"
import { SheetTabs } from "../sheet-tabs/view.js"
import { ShipSide } from "../ship-side/view.js"
import { Toast } from "../toast/view.js"

const mod = join(dirname(fileURLToPath(import.meta.url)), "..")

const views = {
  "sheet-tabs": SheetTabs,
  menu: Menu,
  "new-menu": NewMenu,
  peek: Peek,
  toast: Toast,
  "ship-side": ShipSide,
  "claude-usage": ClaudeUsage,
  "ai-spend": AiSpend
}
for (const [view, component] of Object.entries(views)) {
  assert.equal(pick({ view }), component, `view ${view}`)
}

for (const part of ["top", "foot", "agents", "spaces"]) {
  assert.equal(pick({ view: "sheet-side", part }), sheetSide(false, part), `sheet-side part ${part}`)
}
assert.equal(pick({ view: "sheet-side" }), sheetSide(false, "spaces"), "sheet-side without a part shows the spaces")
assert.equal(pick({ view: "sheet-side", menu: "space" }), sheetSide(true, "spaces"), "sheet-side menu")
assert.notEqual(sheetSide(true, "spaces"), sheetSide(false, "spaces"))

const toastProps = { title: "t", body: "b", level: "info", icon: null, action: null, overlay: "o1" }
assert.equal(pick(toastProps), Toast, "the root toast key's props pick the toast")
assert.equal(pick({ ...toastProps, timeout: 5 }), Toast, "a toast with a timeout")

const menuProps = { tab: "pane", target: { pane: "p1", terminal: "t1" }, overlay: "o2" }
assert.equal(pick(menuProps), Menu, "the root terminal_menu key's props pick the menu")

assert.equal(pick({}), Unknown, "empty props")
assert.equal(pick({ view: "bogus" }), Unknown, "an unknown view")
assert.equal(pick({ view: "bogus", level: "info" }), Unknown, "a named view never falls back to the toast")
assert.equal(pick({ tab: "tab", target: {} }), Unknown, "only a pane target is the terminal menu")

const layoutsDir = process.env.HERDR_LAYOUTS
assert.ok(layoutsDir, "set HERDR_LAYOUTS to the herdr-app layouts directory")

const blocks = []
const walk = (node) => {
  if (Array.isArray(node)) return node.forEach(walk)
  if (node === null || typeof node !== "object") return
  if (node.mod === "potb") blocks.push(node.props ?? {})
  Object.values(node).forEach(walk)
}
let rooted = 0
for (const name of readdirSync(layoutsDir).filter((file) => file.endsWith(".json"))) {
  const layout = JSON.parse(readFileSync(join(layoutsDir, name), "utf8"))
  walk(layout)
  if (layout.toast === "potb") {
    rooted++
    assert.equal(pick(toastProps), Toast, `${name} hands its toasts to potb`)
  }
  if (layout.terminal_menu === "potb") {
    rooted++
    assert.equal(pick(menuProps), Menu, `${name} hands its terminal menu to potb`)
  }
}
assert.ok(blocks.length > 0, "the layouts place potb blocks")
assert.ok(rooted > 0, "a layout routes the toast or terminal menu to potb")
for (const props of blocks) {
  assert.notEqual(pick(props), Unknown, `layout block ${JSON.stringify(props)}`)
}

const sources = []
const collect = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "lib" || entry.name === "test") continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) collect(path)
    else if (entry.name.endsWith(".js")) sources.push(readFileSync(path, "utf8"))
  }
}
collect(mod)
const opened = sources.flatMap((text) => [...text.matchAll(/openOverlay\(\{[^\n]*?mod: (?:"potb"|MOD_NAME)[^\n]*?props: \{ view: "([^"]+)"(?:, menu: "([^"]+)")?/g)])
assert.ok(opened.length >= 4, `found the potb overlays, got ${opened.length}`)
for (const [, view, menu] of opened) {
  const props = menu === undefined ? { view } : { view, menu }
  assert.notEqual(pick(props), Unknown, `overlay ${JSON.stringify(props)}`)
}

const keyFiles = [process.env.HERDR_KEYS, process.env.HERDR_KEYS_DARWIN]
assert.ok(keyFiles.every(Boolean), "set HERDR_KEYS and HERDR_KEYS_DARWIN to the herdr-app key files")
const showsTabs = (name) => {
  const found = []
  const seek = (node) => {
    if (Array.isArray(node)) return node.forEach(seek)
    if (node === null || typeof node !== "object") return
    if (node.mod === "potb" && node.props?.view === "sheet-tabs") found.push(node)
    Object.values(node).forEach(seek)
  }
  seek(JSON.parse(readFileSync(join(layoutsDir, `${name}.json`), "utf8")))
  return found.length > 0
}
for (const file of keyFiles) {
  const keys = JSON.parse(readFileSync(file ?? "", "utf8"))
  const own = Object.entries(keys).flatMap(([section, bindings]) =>
    Object.entries(bindings).filter(([, action]) => typeof action === "string" && action.startsWith("potb.")).map(([key]) => ({ section, key }))
  )
  assert.ok(own.length > 0, `${file} binds a potb command`)
  for (const { key, section } of own) {
    const layout = /^layout:(.+)$/.exec(section)?.[1]
    assert.ok(layout && showsTabs(layout), `${file}: ${key} reaches potb only in a layout that shows the potb tab bar, not in ${section}`)
    assert.ok(
      typeof keys.global?.[key] === "string" && !keys.global[key].startsWith("potb."),
      `${file}: ${key} keeps a plain command in other layouts`
    )
  }
}
