export const log = []

const passive = new Set(["then", "toJSON", "constructor"])

export const element = (kind, args = []) => {
  const record = { kind, args, calls: [] }
  const proxy = new Proxy(record, {
    get(target, key) {
      if (typeof key === "symbol" || passive.has(key)) return undefined
      if (key === "kind" || key === "args" || key === "calls") return target[key]
      if (key === "map") return (transform) => transform(proxy)
      return (...callArgs) => {
        target.calls.push([key, callArgs])
        return proxy
      }
    }
  })
  log.push(record)
  return proxy
}

export const div = () => element("div")
export const svg = (path) => element("svg", [path])
export const image = (path) => element("image", [path])
export const list = (...args) => element("list", args)
export const uniform_list = (...args) => element("uniform_list", args)

export class View {
  constructor(props) {
    this.props = props
  }
}

export const testContext = () => {
  const tasks = new Set()
  const cx = {
    notifications: 0,
    notify() {
      cx.notifications++
    },
    theme: () => ({}),
    timer: {
      after(ms, handler) {
        const handle = setTimeout(() => {
          tasks.delete(task)
          handler(cx)
        }, ms)
        const task = { cancel: () => (clearTimeout(handle), tasks.delete(task)) }
        tasks.add(task)
        return task
      },
      every(ms, handler) {
        const handle = setInterval(() => handler(cx), ms)
        const task = { cancel: () => (clearInterval(handle), tasks.delete(task)) }
        tasks.add(task)
        return task
      }
    },
    sleep: (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms)),
    dispose() {
      for (const task of [...tasks]) task.cancel()
    }
  }
  return cx
}
