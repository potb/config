import assert from "node:assert/strict"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

export const realSetTimeout = globalThis.setTimeout
export const realClearTimeout = globalThis.clearTimeout
export const realSetInterval = globalThis.setInterval
export const realClearInterval = globalThis.clearInterval

export const distDir = process.argv[2]
assert.ok(distDir, "usage: <test>.test.mjs <distDir>")
assert.ok(Object.isFrozen(Object.prototype), "run with --import build/lockdown.mjs")

export const loadBundle = () => import(pathToFileURL(join(distDir, "effect-gpui.js")).href)

export const fakeContext = () => {
  const cx = {
    notifications: 0,
    afters: 0,
    everys: 0,
    spawned: 0,
    notify() {
      cx.notifications++
    },
    timer: {
      after(ms, handler) {
        cx.afters++
        let live = true
        const handle = realSetTimeout(() => {
          if (!live) return
          live = false
          handler(cx)
        }, ms)
        return {
          cancel() {
            live = false
            realClearTimeout(handle)
          },
          is_done: () => !live
        }
      },
      every(ms, handler) {
        cx.everys++
        let live = true
        const handle = realSetInterval(() => {
          if (live) handler(cx)
        }, ms)
        return {
          cancel() {
            live = false
            realClearInterval(handle)
          },
          is_done: () => !live
        }
      }
    },
    spawn(body) {
      cx.spawned++
      Promise.resolve().then(() => body(cx))
      return { cancel() {}, is_done: () => false }
    }
  }
  return cx
}

export const until = async (predicate, what, ms = 3000) => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => realSetTimeout(resolve, 2))
  }
}

export const methods = (element) => element.calls.map(([method]) => method)

export const childrenOf = (element) =>
  element.calls.flatMap(([method, args]) =>
    method === "children" ? [...args[0]] : method === "child" ? [args[0]] : []
  )

export const textOf = (element) =>
  typeof element === "string" ? element : childrenOf(element).map(textOf).join("")

export const find = (element, predicate) => {
  if (typeof element === "string") return undefined
  if (predicate(element)) return element
  for (const child of childrenOf(element)) {
    const found = find(child, predicate)
    if (found !== undefined) return found
  }
  return undefined
}

export const handlerOf = (element, method) => element.calls.find(([name]) => name === method)?.[1][0]

export const click = (element) =>
  handlerOf(element, "on_click")(
    { click_count: 1, modifiers: { shift: false, control: false, alt: false, platform: false, function: false } },
    {}
  )

export const mountView = async (ViewClass, props = {}) => {
  const cx = fakeContext()
  const view = new ViewClass(props)
  view.init(props, cx)
  await until(() => cx.notifications > 0, "the first commit to notify")
  return { cx, view }
}
