for (const proto of [Object.prototype, Function.prototype, Array.prototype, Number.prototype, String.prototype]) {
  Object.freeze(proto)
}
