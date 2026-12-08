import { GpuiCommand, Schema } from "../lib/effect-gpui.js"

export const SIDEBAR = { id: "sidebar" }
export const MARGIN = { id: "sheet-left-margin" }
export const DEFAULT_SIDEBAR_WIDTH = 268

const opaque = Schema.decodeUnknownSync(Schema.Unknown)(null)

export const expanded = (width = opaque) => typeof width === "number" && width >= 160

export const railWidth = (platform = "") => platform === "macos" ? 76 : 44

export const sidebarMode = (option = opaque) => option === "hide" ? "hide" : "rail"

export const sidebarWidthKey = (name = opaque) => JSON.stringify(["sidebar.width", name])

export const findNode = (root = opaque, id = "") => {
  const stack = [root]
  while (stack.length > 0) {
    const node = stack.pop()
    if (typeof node !== "object" || node === null) continue
    if ("id" in node && node.id === id) return node
    if ("children" in node && Array.isArray(node.children)) stack.push(...[...node.children].reverse())
  }
  return null
}

export const nodeHidden = (node = opaque) =>
  typeof node === "object" && node !== null && "hidden" in node && Boolean(node.hidden)

export const nodePx = (node = opaque) => {
  if (typeof node !== "object" || node === null || !("size" in node)) return null
  const size = node.size
  return typeof size === "object" && size !== null && "px" in size && typeof size.px === "number" ? size.px : null
}

export const resizeSidebar = (px = 0) => [GpuiCommand.run("layout.resize", { ...SIDEBAR, px })]
export const hideSidebar = () => [GpuiCommand.run("layout.hide", SIDEBAR), GpuiCommand.run("layout.show", MARGIN)]
export const showSidebar = () => [GpuiCommand.run("layout.show", SIDEBAR), GpuiCommand.run("layout.hide", MARGIN)]
export const remember = (key = "", width = 0) => [GpuiCommand.setShared(key, width)]

export const inheritedWidth = ({ hidden = false, px = opaque, own = opaque, source = opaque, global = opaque }) => {
  if (!hidden && expanded(px)) return null
  if (expanded(own)) return null
  const found = [px, source, global].find((width) => expanded(width))
  return typeof found === "number" ? found : null
}

export const syncSidebar = ({
  present = false,
  previous = "",
  mode = "",
  hidden = false,
  px = opaque,
  own = opaque,
  key = "",
  platform = ""
}) => {
  if (!present) return { commands: [], own }
  const width = typeof px === "number" ? px : DEFAULT_SIDEBAR_WIDTH
  if (mode === "hide" && !expanded(width) && (previous === "rail" || hidden)) {
    const restore = expanded(own) && typeof own === "number" ? own : DEFAULT_SIDEBAR_WIDTH
    return {
      commands: [...(previous === "rail" && !hidden ? hideSidebar() : []), ...resizeSidebar(restore)],
      own
    }
  }
  if (mode === "rail" && previous === "hide" && hidden) {
    return {
      commands: [...(expanded(width) ? remember(key, width) : []), ...resizeSidebar(railWidth(platform)), ...showSidebar()],
      own: expanded(width) ? width : own
    }
  }
  return { commands: [], own }
}

export const toggleSidebar = ({
  present = false,
  hidden = false,
  px = opaque,
  own = opaque,
  source = opaque,
  global = opaque,
  key = "",
  mode = "",
  platform = ""
}) => {
  if (!present) return { commands: [], own }
  const width = typeof px === "number" ? px : DEFAULT_SIDEBAR_WIDTH
  if (hidden || !expanded(width)) {
    const inherited = inheritedWidth({ hidden, px, own, source, global })
    const remembered = inherited ?? own
    const target = expanded(width) ? width : expanded(remembered) && typeof remembered === "number" ? remembered : DEFAULT_SIDEBAR_WIDTH
    return {
      commands: [...(inherited === null ? [] : remember(key, inherited)), ...resizeSidebar(target), ...(hidden ? showSidebar() : [])],
      own: remembered
    }
  }
  return {
    commands: [...remember(key, width), ...(mode === "hide" ? hideSidebar() : resizeSidebar(railWidth(platform)))],
    own: width
  }
}
