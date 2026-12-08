import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { state } from "herdr"
import { mountView, settle, sleep, textOf } from "effect-gpui-test"
import Potb from "../main.js"

const blocks = []
const walk = (node) => {
  if (Array.isArray(node)) return node.forEach(walk)
  if (node === null || typeof node !== "object") return
  if (node.mod === "potb") blocks.push(node.props ?? {})
  Object.values(node).forEach(walk)
}
const layoutsDir = process.env.HERDR_LAYOUTS
assert.ok(layoutsDir, "set HERDR_LAYOUTS to the herdr-app layouts directory")
for (const name of readdirSync(layoutsDir).filter((file) => file.endsWith(".json"))) {
  walk(JSON.parse(readFileSync(join(layoutsDir, name), "utf8")))
}

const sideParts = blocks.filter((props) => props.view === "sheet-side").map((props) => props.part)
assert.ok(sideParts.includes("tree"), "the sidebar has the tree block")
assert.ok(!sideParts.includes("spaces") && !sideParts.includes("agents"), "the spaces and agents blocks are gone")

state.spaces = [
  { id: "s1", name: "one", named: true, machine: null, active: true, status: null, folder: "/tmp/one", tabs: [{ id: "t1", name: "main", named: true, active: true }] }
]
state.panes = [{ pane: "p1", tab: "t1", terminal: "term1", cwd: "/tmp/one", focused: true, zoomed: false, program: null }]
state.terminals = [{ id: "term1", selection: null }]
state.focused = { space: "s1", tab: "t1", pane: "p1" }
state.layout = { name: "main", children: [{ id: "sidebar", size: { px: 268 } }, { id: "sheet-left-margin", hidden: true }] }

const overlays = [
  { title: "Saved", body: "the file", level: "info", icon: null, action: null, overlay: "o1" },
  { tab: "pane", target: { pane: "p1", terminal: "term1" }, overlay: "o2" },
  { view: "menu", tab: "tab", target: { id: "t1", space: "s1" } },
  { view: "new-menu" },
  { view: "peek" },
  { view: "sheet-side", menu: "space", space: "s1" }
]

const failed = /Error|Defect|Interrupt|no view for these props/

for (const props of [...blocks, ...overlays]) {
  const what = JSON.stringify(props)
  const mounted = await mountView(Potb, props)
  await settle(mounted.view, mounted.cx)
  await sleep(20)
  await settle(mounted.view, mounted.cx)
  const text = textOf(mounted.view.render(mounted.cx))
  assert.doesNotMatch(text, failed, `${what} renders without a failure`)
  mounted.view.close(mounted.cx)
}
assert.ok(blocks.length >= 7, `every layout block was mounted, got ${blocks.length}`)

const unknown = await mountView(Potb, { view: "bogus" })
await settle(unknown.view, unknown.cx)
assert.match(textOf(unknown.view.render(unknown.cx)), failed, "the failure check sees rendered text")
unknown.view.close(unknown.cx)
