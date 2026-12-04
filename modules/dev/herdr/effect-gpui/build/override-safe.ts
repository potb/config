const shadowsFrozen = (target: object, key: PropertyKey): boolean => {
  if (Object.prototype.hasOwnProperty.call(target, key)) return false
  for (let proto = Object.getPrototypeOf(target); proto !== null; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key)
    if (descriptor === undefined) continue
    return "value" in descriptor && descriptor.writable === false && Object.isExtensible(target)
  }
  return false
}

const define = (target: object, key: PropertyKey, value: unknown): void => {
  Object.defineProperty(target, key, { value, writable: true, enumerable: true, configurable: true })
}

export const safeSet = <V>(target: unknown, key: PropertyKey, value: V): V => {
  if ((typeof target === "object" && target !== null) || typeof target === "function") {
    if (shadowsFrozen(target, key)) {
      define(target, key, value)
      return value
    }
  }
  ;(target as Record<PropertyKey, unknown>)[key] = value
  return value
}

export const safeAssign = (target: object, ...sources: ReadonlyArray<unknown>): object => {
  if (target === null || target === undefined) throw new TypeError("Cannot convert undefined or null to object")
  const to = Object(target) as object
  for (const source of sources) {
    if (source === null || source === undefined) continue
    const from = Object(source) as Record<PropertyKey, unknown>
    for (const key of Reflect.ownKeys(from)) {
      const descriptor = Object.getOwnPropertyDescriptor(from, key)
      if (descriptor === undefined || !descriptor.enumerable) continue
      safeSet(to, key, from[key])
    }
  }
  return to
}
