export const rescueAfter = 1000

export const monotonicNow = (): number => {
  const performance = (globalThis as { readonly performance?: { readonly now?: () => number } }).performance
  return typeof performance?.now === "function" ? performance.now() : Date.now()
}

export interface Guarded {
  readonly fire: () => void
  readonly cancel: () => void
}

interface Entry {
  readonly due: number
  readonly kind: string
  readonly run: () => void
}

export interface Rescue {
  readonly guard: (kind: string, ms: number, run: () => void) => Guarded
  readonly rescue: () => ReadonlyArray<string>
  readonly size: () => number
}

export const makeRescue = (): Rescue => {
  const entries = new Set<Entry>()
  return {
    guard: (kind, ms, run) => {
      const entry: Entry = { due: monotonicNow() + ms, kind, run }
      entries.add(entry)
      return {
        fire: () => {
          if (entries.delete(entry)) entry.run()
        },
        cancel: () => {
          entries.delete(entry)
        }
      }
    },
    rescue: () => {
      const now = monotonicNow()
      const late = [...entries].filter((entry) => now - entry.due > rescueAfter)
      for (const entry of late) entries.delete(entry)
      for (const entry of late) entry.run()
      return late.map((entry) => `${entry.kind} ${Math.round(now - entry.due)}ms late`)
    },
    size: () => entries.size
  }
}
