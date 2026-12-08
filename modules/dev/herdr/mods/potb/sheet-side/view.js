import { Foot, Top } from "./chrome.js"
import { PopupMenu } from "./popup-menu.js"
import { Tree } from "./tree.js"

export const sheetSide = (menu = false, part = "tree") => {
  if (menu) return PopupMenu
  switch (part) {
    case "top": return Top
    case "foot": return Foot
    default: return Tree
  }
}
