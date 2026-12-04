const globals = globalThis as unknown as Record<string, unknown>

const define = (name: string, value: unknown): void => {
  if (globals[name] !== undefined) return
  Object.defineProperty(globalThis, name, { value, writable: true, enumerable: false, configurable: true })
}

const encodeUtf8 = (input: string): Uint8Array => {
  const bytes: Array<number> = []
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const low = input.charCodeAt(i + 1)
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00)
        i++
      } else {
        code = 0xfffd
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      code = 0xfffd
    }
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f))
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f))
    else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      )
    }
  }
  return Uint8Array.from(bytes)
}

const continuation = (bytes: Uint8Array, at: number): number => {
  const byte = bytes[at]
  return byte !== undefined && (byte & 0xc0) === 0x80 ? byte & 0x3f : -1
}

const decodeUtf8 = (bytes: Uint8Array): string => {
  let out = ""
  let i = 0
  while (i < bytes.length) {
    const first = bytes[i]!
    let code = 0xfffd
    let size = 1
    if (first < 0x80) {
      code = first
    } else if (first >= 0xc2 && first < 0xe0) {
      const b1 = continuation(bytes, i + 1)
      if (b1 >= 0) {
        code = ((first & 0x1f) << 6) | b1
        size = 2
      }
    } else if (first >= 0xe0 && first < 0xf0) {
      const b1 = continuation(bytes, i + 1)
      const b2 = continuation(bytes, i + 2)
      if (b1 >= 0 && b2 >= 0) {
        const value = ((first & 0x0f) << 12) | (b1 << 6) | b2
        if (value >= 0x800 && (value < 0xd800 || value > 0xdfff)) code = value
        size = 3
      }
    } else if (first >= 0xf0 && first < 0xf5) {
      const b1 = continuation(bytes, i + 1)
      const b2 = continuation(bytes, i + 2)
      const b3 = continuation(bytes, i + 3)
      if (b1 >= 0 && b2 >= 0 && b3 >= 0) {
        const value = ((first & 0x07) << 18) | (b1 << 12) | (b2 << 6) | b3
        if (value >= 0x10000 && value <= 0x10ffff) code = value
        size = 4
      }
    }
    out += String.fromCodePoint(code)
    i += size
  }
  return out
}

const toBytes = (input: unknown): Uint8Array => {
  if (input === undefined) return new Uint8Array(0)
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  if (input instanceof ArrayBuffer) return new Uint8Array(input)
  throw new TypeError("TextDecoder.decode: expected an ArrayBuffer or a view of one")
}

class TextEncoderPolyfill {
  get encoding(): string {
    return "utf-8"
  }
  encode(input = ""): Uint8Array {
    return encodeUtf8(String(input))
  }
  encodeInto(input: string, destination: Uint8Array): { read: number; written: number } {
    const bytes = encodeUtf8(input)
    const written = Math.min(bytes.length, destination.length)
    destination.set(bytes.subarray(0, written))
    return { read: written === bytes.length ? input.length : decodeUtf8(bytes.subarray(0, written)).length, written }
  }
}

class TextDecoderPolyfill {
  readonly #fatal: boolean
  constructor(label = "utf-8", options?: { readonly fatal?: boolean }) {
    const normalized = String(label).toLowerCase()
    if (normalized !== "utf-8" && normalized !== "utf8") {
      throw new RangeError(`TextDecoder: only utf-8 is supported, not ${label}`)
    }
    this.#fatal = options?.fatal === true
  }
  get encoding(): string {
    return "utf-8"
  }
  get fatal(): boolean {
    return this.#fatal
  }
  decode(input?: unknown): string {
    const text = decodeUtf8(toBytes(input))
    if (this.#fatal && text.includes("�")) throw new TypeError("TextDecoder: the input is not valid utf-8")
    return text
  }
}

type Listener = (event: { readonly type: "abort" }) => void

class AbortSignalPolyfill {
  #aborted = false
  #reason: unknown = undefined
  readonly #listeners = new Set<Listener>()
  onabort: Listener | null = null
  get aborted(): boolean {
    return this.#aborted
  }
  get reason(): unknown {
    return this.#reason
  }
  addEventListener(type: string, listener: Listener): void {
    if (type === "abort") this.#listeners.add(listener)
  }
  removeEventListener(type: string, listener: Listener): void {
    if (type === "abort") this.#listeners.delete(listener)
  }
  throwIfAborted(): void {
    if (this.#aborted) throw this.#reason
  }
  fire(reason: unknown): void {
    if (this.#aborted) return
    this.#aborted = true
    this.#reason = reason
    const event = { type: "abort" } as const
    this.onabort?.(event)
    for (const listener of [...this.#listeners]) listener(event)
  }
  static abort(reason?: unknown): AbortSignalPolyfill {
    const signal = new AbortSignalPolyfill()
    signal.fire(reason ?? abortError())
    return signal
  }
}

const abortError = (): Error => {
  const error = new Error("This operation was aborted")
  Object.defineProperty(error, "name", { value: "AbortError", writable: true, enumerable: false, configurable: true })
  return error
}

class AbortControllerPolyfill {
  readonly signal = new AbortSignalPolyfill()
  abort(reason?: unknown): void {
    this.signal.fire(reason ?? abortError())
  }
}

define("TextEncoder", TextEncoderPolyfill)
define("TextDecoder", TextDecoderPolyfill)
if (globals["AbortController"] === undefined) {
  define("AbortSignal", AbortSignalPolyfill)
  define("AbortController", AbortControllerPolyfill)
}
