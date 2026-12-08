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

export const sleep = (ms) => new Promise((resolve) => realSetTimeout(resolve, ms))

const ownedBy = new Map()

const ownedTasks = (owner) => {
  let tasks = ownedBy.get(owner)
  if (tasks === undefined) {
    tasks = new Set()
    ownedBy.set(owner, tasks)
  }
  return tasks
}

export const fakeContext = () => {
  const alive = () => {
    if (cx.disposed) throw new Error("the view of this context is closed")
  }
  const ownerOf = (opts) => (opts !== undefined && "owner" in opts ? opts.owner : cx)
  const started = new Set()
  const intervals = new Set()
  const track = (cancel, owner = cx) => {
    const tasks = owner === null ? new Set() : ownedTasks(owner)
    let live = true
    const task = {
      cancel() {
        if (!live) return
        live = false
        tasks.delete(task)
        started.delete(task)
        cancel()
      },
      finish() {
        live = false
        tasks.delete(task)
        started.delete(task)
      },
      is_done: () => !live
    }
    tasks.add(task)
    started.add(task)
    return task
  }
  const cancelStarted = () => {
    for (const task of [...started]) task.cancel()
  }
  const dropOwned = () => {
    for (const task of [...ownedTasks(cx)]) task.cancel()
  }
  const cx = {
    notifications: 0,
    afters: 0,
    everys: 0,
    spawned: 0,
    settled: 0,
    stopped: 0,
    focusHandles: [],
    clipboard: [],
    opened: [],
    disposed: false,
    notify() {
      alive()
      cx.notifications++
    },
    stop_propagation() {
      cx.stopped++
    },
    propagate() {},
    write_to_clipboard(text) {
      alive()
      cx.clipboard.push(text)
    },
    open_url(url) {
      alive()
      cx.opened.push(url)
    },
    focus_handle() {
      alive()
      const handle = {
        focused: 0,
        released: false,
        focus() {
          handle.focused++
        },
        is_focused: () => handle.focused > 0,
        release() {
          handle.released = true
          return true
        }
      }
      cx.focusHandles.push(handle)
      return handle
    },
    timer: {
      after(ms, handler, opts) {
        alive()
        cx.afters++
        let task
        const handle = realSetTimeout(() => {
          if (task.is_done()) return
          task.finish()
          handler(cx)
        }, ms)
        task = track(() => realClearTimeout(handle), ownerOf(opts))
        return task
      },
      every(ms, handler, opts) {
        alive()
        cx.everys++
        let task
        const handle = realSetInterval(() => {
          if (!task.is_done()) handler(cx)
        }, ms)
        handle.unref?.()
        task = track(() => realClearInterval(handle), ownerOf(opts))
        intervals.add(task)
        return task
      }
    },
    liveIntervals: () => [...intervals].filter((task) => !task.is_done()).length,
    spawn(body) {
      alive()
      cx.spawned++
      Promise.resolve().then(() => body(cx)).finally(() => {
        cx.settled++
      })
      return { cancel() {}, is_done: () => false }
    },
    drop() {
      dropOwned()
    },
    reload() {
      cancelStarted()
    },
    dispose() {
      cx.disposed = true
      dropOwned()
      cancelStarted()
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

export const idOf = (element) => element.calls.find(([name]) => name === "id")?.[1][0]

export const byId = (root, id) => find(root, (element) => idOf(element) === id)

export const handlerOf = (element, method) => element.calls.find(([name]) => name === method)?.[1][0]

export const listenerOf = (element, method, button) => {
  const call = element.calls.find(([name, args]) => name === method && (button === undefined || args[0] === button))
  if (call === undefined) return undefined
  const args = call[1]
  return args[args.length - 1]
}

export const modifiers = { shift: false, control: false, alt: false, platform: false, function: false }

export const click = (element, cx = {}) => handlerOf(element, "on_click")({ click_count: 1, modifiers }, cx)

export const mountView = async (ViewClass, props = {}, cx = fakeContext()) => {
  const view = new ViewClass(props)
  view.init(props, cx)
  await until(() => cx.notifications > 0, "the first commit to notify")
  return { cx, view }
}

export const settle = async (view, cx, ms = 3000) => {
  let renders = 0
  let seen = cx.notifications
  view.render(cx)
  renders++
  const start = Date.now()
  for (;;) {
    await sleep(15)
    if (cx.notifications === seen) return renders
    seen = cx.notifications
    view.render(cx)
    renders++
    if (Date.now() - start > ms) throw new Error(`no convergence after ${renders} renders`)
  }
}
