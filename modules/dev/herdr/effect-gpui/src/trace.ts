import * as herdr from "herdr"
import { monotonicNow } from "./rescue.ts"

export const keptLines = 300

export const lineLimit = 2000

export const stuckAfter = 2000

const attempts = 3

const fileName = "data/effect-gpui-trace.log"

interface Writer {
  queued: Array<string>
  inflight: Array<string>
  generation: number
  busy: boolean
  progressAt: number
}

const registryKey = Symbol.for("effect-gpui/trace/v1")

const writer = (): Writer => {
  const registry = globalThis as unknown as { [registryKey]?: Writer }
  const existing = registry[registryKey]
  if (existing !== undefined) return existing
  const made: Writer = { queued: [], inflight: [], generation: 0, busy: false, progressAt: 0 }
  registry[registryKey] = made
  return made
}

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

const bounded = (lines: Array<string>): void => {
  if (lines.length > keptLines) lines.splice(0, lines.length - keptLines)
}

const flush = async (w: Writer, path: string, generation: number): Promise<void> => {
  let failures = 0
  while (w.generation === generation && w.queued.length > 0) {
    const lines = w.queued.splice(0)
    w.inflight = lines
    let written = false
    try {
      const before = await herdr.readTextFile(path)
      if (w.generation !== generation) return
      w.progressAt = monotonicNow()
      const kept = (before ?? "").split("\n").filter((line) => line !== "")
      const present = new Set(kept)
      const text = [...kept, ...lines.filter((line) => !present.has(line))].slice(-keptLines).join("\n") + "\n"
      await herdr.writeTextFile(path, text, before)
      written = true
    } catch {
      written = false
    }
    if (w.generation !== generation) return
    w.progressAt = monotonicNow()
    w.inflight = []
    if (written) {
      failures = 0
      continue
    }
    failures++
    if (failures < attempts) {
      w.queued.unshift(...lines)
      bounded(w.queued)
    }
  }
  if (w.generation === generation) w.busy = false
}

const start = (w: Writer, path: string): void => {
  if (w.busy) {
    if (monotonicNow() - w.progressAt <= stuckAfter) return
    w.queued.unshift(...w.inflight)
    w.inflight = []
    bounded(w.queued)
  }
  const generation = ++w.generation
  w.busy = true
  w.progressAt = monotonicNow()
  flush(w, path, generation).catch(() => {
    if (w.generation === generation) w.busy = false
  })
}

export const trace = (view: string, kind: string, detail = ""): void => {
  if (checking()) return
  const path = pathOf()
  if (path === undefined) return
  const line = `${new Date().toISOString()} ${view} ${kind}${detail === "" ? "" : ` ${detail.replace(/\s+/g, " ")}`}`
  const w = writer()
  w.queued.push(line.length <= lineLimit ? line : `${line.slice(0, lineLimit)}...`)
  bounded(w.queued)
  start(w, path)
}
