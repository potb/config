import { element } from "gpui-kit"

export const h_flex = () => element("h_flex")
export const v_flex = () => element("v_flex")

export const Button = { new: (id) => element("Button", [id]) }

export const Scrollbar = {
  new: (id) => element("Scrollbar", [id]),
  horizontal: (id) => element("Scrollbar.horizontal", [id]),
  vertical: (id) => element("Scrollbar.vertical", [id])
}

export const scrollHandles = []

export const ScrollHandle = {
  new: () => {
    const handle = {
      scrolled: [],
      released: false,
      scroll_to_item(...args) {
        handle.scrolled.push(args)
      },
      release() {
        handle.released = true
        return true
      }
    }
    scrollHandles.push(handle)
    return handle
  }
}
