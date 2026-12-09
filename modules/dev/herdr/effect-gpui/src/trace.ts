import * as herdr from "herdr"

const keptLines = 300

const fileName = "data/effect-gpui-trace.log"

let queued: Array<string> = []
let writing = false

const pathOf = (): string | undefined => {
  try {
    return `${herdr.appHome()}/${fileName}`
  } catch {
    return undefined
  }
}

const checking = (): boolean => {
  try {
    return herdr.checking()
  } catch {
    return true
  }
}

const flush = async (path: string): Promise<void> => {
  while (queued.length > 0) {
    const lines = queued
    queued = []
    try {
      const before = await herdr.readTextFile(path)
      const kept = (before ?? "").split("\n").filter((line) => line !== "")
      const text = [...kept, ...lines].slice(-keptLines).join("\n") + "\n"
      await herdr.writeTextFile(path, text, before)
    } catch {
      continue
    }
  }
}

export const trace = (view: string, kind: string, detail = ""): void => {
  if (checking()) return
  const path = pathOf()
  if (path === undefined) return
  queued.push(`${new Date().toISOString()} ${view} ${kind}${detail === "" ? "" : ` ${detail.replace(/\s+/g, " ")}`}`)
  if (writing) return
  writing = true
  flush(path).finally(() => {
    writing = false
  })
}
