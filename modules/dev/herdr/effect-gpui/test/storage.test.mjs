import assert from "node:assert/strict"

const { Effect, Gpui, Layer, Option, Schema, Storage } = await (await import("./support.mjs")).loadBundle()

const store = new Map()
const writes = []
let checking = false
const layer = Layer.succeed(Gpui.Host, {
  checking: () => checking,
  storageGet: (key) => store.get(key) ?? null,
  storageSet: (key, value) => {
    writes.push([key, value])
    if (value === null) store.delete(key)
    else store.set(key, value)
  }
})
const run = (effect) => Effect.runSync(effect.pipe(Effect.provide(layer)))

const Names = Schema.Array(Schema.String)
const shapes = [
  ["machines.reconnecting", Schema.Record(Schema.String, Schema.Number), "{\"m1\":1700000000000,\"m2\":5}"],
  ["machines.folded", Names, "[\"m1\",\"m2\"]"],
  [
    "agents.changed",
    Schema.Record(Schema.String, Schema.Struct({ s: Schema.String, at: Schema.Number })),
    "{\"a1\":{\"s\":\"idle\",\"at\":5},\"a2\":{\"s\":\"working\",\"at\":7}}"
  ],
  ["agents.machines.folded", Names, "[\"m1\"]"],
  ["helpers.folded", Names, "[]"],
  ["agents.pendingPins", Names, "[\"a1\",\"a2\"]"],
  [
    "panels",
    Schema.Record(Schema.String, Schema.Struct({ open: Schema.Boolean, size: Schema.Number })),
    "{\"left\":{\"open\":true,\"size\":240}}"
  ]
]

for (const [key, schema, raw] of shapes) {
  store.set(key, raw)
  const read = run(Storage.get(key, schema))
  assert.ok(Option.isSome(read), `${key} decodes`)
  assert.deepEqual(read.value, JSON.parse(raw))
  store.delete(key)
  run(Storage.set(key, schema, read.value))
  assert.equal(store.get(key), raw, `${key} is written byte for byte as before`)
}

assert.ok(Option.isNone(run(Storage.get("absent", Names))), "a missing key is none")
store.set("broken", "{not json")
assert.ok(Option.isNone(run(Storage.get("broken", Names))), "malformed JSON is none")
store.set("wrong", "{\"a\":1}")
assert.ok(Option.isNone(run(Storage.get("wrong", Names))), "JSON of the wrong shape is none")

run(Storage.remove("wrong"))
assert.equal(store.has("wrong"), false)

checking = true
const before = writes.length
run(Storage.set("machines.folded", Names, ["x"]))
run(Storage.remove("machines.folded"))
assert.equal(writes.length, before, "check mode skips every write")
assert.equal(store.get("machines.folded"), "[\"m1\",\"m2\"]")
checking = false

const changed = { a1: { s: "idle", at: 1 }, a2: { s: "idle", at: 100 }, a3: { s: "done", at: 2 } }
const pruned = Storage.prune(changed, (entry, key) => key === "a3" || entry.at > 50)
assert.deepEqual(pruned, { a2: { s: "idle", at: 100 }, a3: { s: "done", at: 2 } })
assert.deepEqual(Object.keys(changed), ["a1", "a2", "a3"], "prune leaves its input alone")
assert.equal(Storage.prune(changed, () => true) === changed, false)
console.log("storage: byte-compatible keys, malformed JSON as none, check-mode writes skipped and prune passed")
