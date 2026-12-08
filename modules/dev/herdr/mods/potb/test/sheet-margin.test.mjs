import assert from "node:assert/strict"
import { calls, state } from "herdr"
import { mountView, settle, sleep } from "effect-gpui-test"
import Potb from "../main.js"

const layoutWith = (panelPx) => ({
  name: "main",
  children: [
    { id: "sidebar", size: { px: 268 } },
    { id: "sheet-left-margin", hidden: false, size: { px: 8 } },
    { id: "panel", size: { px: panelPx } }
  ]
})

const marginSends = () =>
  calls.filter(([name, args]) => name === "run" && args[0] === "layout.hide" && args[1]?.id === "sheet-left-margin").length

const converge = async (mounted) => {
  await settle(mounted.view, mounted.cx)
  await sleep(30)
  await settle(mounted.view, mounted.cx)
}

state.layout = layoutWith(300)
const mounted = await mountView(Potb, { view: "sheet-tabs" })
await converge(mounted)
assert.equal(marginSends(), 1, "a wrong margin is fixed once")

await converge(mounted)
assert.equal(marginSends(), 1, "an unchanged layout does not resend the fix")

state.layout = layoutWith(320)
await converge(mounted)
assert.equal(marginSends(), 2, "a new layout sample with the margin still wrong retries the fix")

state.layout = { ...layoutWith(320), children: layoutWith(320).children.map((node) => node.id === "sheet-left-margin" ? { ...node, hidden: true } : node) }
await converge(mounted)
assert.equal(marginSends(), 2, "a right margin sends nothing")
mounted.view.close(mounted.cx)
