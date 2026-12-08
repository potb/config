import { AgentList } from "./agent-list.js"
import { Foot, Top } from "./chrome.js"
import { PopupMenu } from "./popup-menu.js"
import { SpaceList } from "./space-list.js"

export const sheetSide = (menu = false, part = "spaces") => {
  if (menu) return PopupMenu
  switch (part) {
    case "top": return Top
    case "foot": return Foot
    case "agents": return AgentList
    default: return SpaceList
  }
}
