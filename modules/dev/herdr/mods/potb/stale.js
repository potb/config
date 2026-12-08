export const ageOf = (ms = 0) => {
  const h = ms / 3600000
  return h >= 48 ? `${Math.round(h / 24)}d` : h >= 1 ? `${Math.round(h)}h` : `${Math.max(1, Math.round(h * 60))}m`
}

export const due = (at = 0, now = 0, everyMs = 0) => Math.abs(now - at) >= everyMs

export const isStale = (at = 0, now = 0, limitMs = 0) => at > 0 && now > 0 && Math.abs(now - at) > limitMs

export const staleLabel = (at = 0, now = 0, limitMs = 0) =>
  !isStale(at, now, limitMs) ? null : now > at ? `stale ${ageOf(now - at)}` : "stale"
