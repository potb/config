export const TAB_HEIGHT = 35

const channels = (hex = "#000000") => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

export const inkOn = (hex = "#000000") => {
  const lin = (v = 0) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  const [r = 0, g = 0, b = 0] = channels(hex).map(lin)
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? "#000000" : "#ffffff"
}

export const mix = (background = "#000000", foreground = "#000000", weight = 0) => {
  const ink = channels(foreground)
  const digits = channels(background)
    .map((base, i) => Math.round(base + ((ink[i] ?? 0) - base) * weight).toString(16).padStart(2, "0"))
    .join("")
  return `#${digits}`
}

export const lightsPadding = ({
  macos = false,
  titlebarNone = false,
  fullscreen = false,
  trafficLight = Number.NaN,
  zoom = 1,
  sidebar = 0
}) =>
  macos && titlebarNone && !fullscreen && Number.isFinite(trafficLight)
    ? Math.max(0, (trafficLight + 64) / zoom - sidebar)
    : 0

export const breakpoints = ({
  rowWidth = Infinity,
  zoom = 1,
  lights = 0,
  buttons = false,
  windows = false,
  sidebarHidden = false,
  files = false,
  changes = false
}) => {
  const row = rowWidth / zoom
  const captions = buttons ? 3 * (windows ? 28 : 22) + 2 * 8 + 16 : 0
  const restore = sidebarHidden ? 28 : 0
  const compact = row - Math.max(11, lights) - 12 - captions - restore - 28 < 90
  const left = Math.max(compact ? 4 : 11, lights)
  const right = compact ? 4 : 12
  const captionWidth = buttons && compact ? 3 * 20 + 2 * 4 : captions
  const tabRoom = row - left - right - restore - captionWidth - 28
  const panelWidths = (files ? 64 : 0) + (changes ? 86 : 0)
  const iconWidths = ((files ? 1 : 0) + (changes ? 1 : 0)) * 32
  const panelLabels = tabRoom >= 110 + panelWidths
  const panelIcons = panelLabels || tabRoom >= 110 + iconWidths
  const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0)
  return {
    compact,
    left,
    right,
    panelLabels,
    panelIcons,
    tabWidth,
    narrowTab: tabWidth < 145,
    captionSize: compact ? 20 : windows ? 28 : 22,
    iconSize: windows && !compact ? 16 : 14
  }
}
