import assert from "node:assert/strict"
import "effect-gpui-test"
import { breakpoints, inkOn, lightsPadding, mix } from "../sheet-tabs/layout.js"
import { assignColors, colorsCollectable, findNode } from "../sheet-side/common.js"
import { findNode as findSidebarNode, inheritedWidth, nodeHidden as sidebarHidden } from "../sheet-tabs/sidebar.js"
import { ageOf, staleLabel } from "../stale.js"

const minute = 60000
assert.equal(staleLabel(0, 100 * minute, 16 * minute), null, "a panel with no result yet is loading, not stale")
assert.equal(staleLabel(10 * minute, 26 * minute, 16 * minute), null, "a result as old as the limit is not stale")
assert.equal(staleLabel(10 * minute, 27 * minute, 16 * minute), "stale 17m")
assert.equal(staleLabel(10 * minute, 85 * minute, 16 * minute), "stale 1h")
assert.equal(ageOf(3 * 24 * 60 * minute), "3d")

assert.equal(inkOn("#ffffff"), "#000000")
assert.equal(inkOn("#000000"), "#ffffff")
assert.equal(mix("#000000", "#ffffff", 0.5), "#808080")
assert.equal(mix("#102030", "#ffffff", 0), "#102030")

assert.equal(lightsPadding({ macos: false, titlebarNone: true, trafficLight: 10 }), 0)
assert.equal(lightsPadding({ macos: true, titlebarNone: true, trafficLight: 10, zoom: 2, sidebar: 5 }), 32)
assert.equal(lightsPadding({ macos: true, titlebarNone: true, fullscreen: true, trafficLight: 10 }), 0)

const wide = breakpoints({ rowWidth: 1200, files: true, changes: true })
assert.equal(wide.compact, false)
assert.equal(wide.panelLabels, true)
assert.equal(wide.narrowTab, false)
const narrow = breakpoints({ rowWidth: 120, files: true, changes: true })
assert.equal(narrow.compact, true)
assert.equal(narrow.panelLabels, false)
assert.equal(narrow.narrowTab, true)
assert.ok(breakpoints({ rowWidth: 600, zoom: 2 }).tabWidth < breakpoints({ rowWidth: 600 }).tabWidth, "zoom shrinks the room")

const root = { id: "root", children: [{ id: "a", hidden: true }, { id: "b", children: [{ id: "c", size: { px: 10 } }] }] }
assert.equal(findSidebarNode(root, "c")?.id, "c")
assert.equal(findSidebarNode(root, "missing"), null)
assert.equal(sidebarHidden(findSidebarNode(root, "a")), true)
assert.equal(inheritedWidth({ hidden: false, px: 268 }), null, "a shown wide sidebar keeps its width")
assert.equal(inheritedWidth({ hidden: true, px: 44, source: 300 }), 300, "a hidden rail inherits the source width")

assert.equal(findNode(root, "b")?.id, "b")

const spaces = [{ id: "s1", name: "one" }, { id: "s2", name: "~" }, { id: "s3", name: "three" }]
const kept = assignColors(spaces, { s1: "ansi5", gone: "ansi1" }, false)
assert.equal(kept.colors.s1, "ansi5", "a stored color is kept")
assert.equal(kept.colors.s2, undefined, "the home space gets no color")
assert.equal(typeof kept.colors.s3, "string")
assert.equal(kept.colors.gone, "ansi1", "colors of unknown spaces stay until collection is safe")
assert.equal(assignColors(spaces, { s1: "ansi5", gone: "ansi1" }, true).colors.gone, undefined, "collection drops them")
assert.equal(colorsCollectable(spaces, [{ name: null, layout: "ready" }], [], true), true)
assert.equal(colorsCollectable(spaces, [{ name: null, layout: "loading" }], [], true), false)
assert.equal(colorsCollectable(spaces, [{ name: null, layout: "ready" }], [], false), false)
