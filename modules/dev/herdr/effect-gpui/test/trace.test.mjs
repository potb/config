import assert from "node:assert/strict"
import { calls, results } from "herdr"
import { sleep, until } from "./support.mjs"

const { Gpui } = await (await import("./support.mjs")).loadBundle()

const path = "/home/test/.config/herdr-app/data/effect-gpui-trace.log"
const key = `file:${path}`

const writes = () => calls.filter(([name, args]) => name === "writeTextFile" && args[0] === path).map(([, args]) => args[1])

const persisted = async (count) => {
  await until(() => writes().length >= count, `write ${count}`)
  results.set(key, writes()[count - 1])
}

for (let index = 0; index < 400; index++) {
  Gpui.trace("Trace", "line", String(index))
  await persisted(index + 1)
}
const kept = writes().at(-1).trimEnd().split("\n")
assert.equal(kept.length, 300, "the log keeps the last 300 lines")
assert.match(kept[0], / Trace line 100$/)
assert.match(kept[299], / Trace line 399$/)

results.set(key, new Promise(() => {}))
const stuck = writes().length
Gpui.trace("Trace", "stuck", "a")
await sleep(100)
assert.equal(writes().length, stuck, "a read that never settles holds the line")
await sleep(2100)
results.set(key, writes().at(-1))
Gpui.trace("Trace", "after", "b")
await until(() => writes().length > stuck, "a later line to be written past the stuck read")
assert.match(writes().at(-1), / Trace stuck a\n.* Trace after b\n$/, "the held line is written before the new one")
assert.equal(writes().at(-1).trimEnd().split("\n").length, 300)

const text = writes().at(-1)
let rejected = 0
results.set(key, {
  then(_resolve, reject) {
    rejected++
    results.set(key, text)
    reject(new Error("stale snapshot"))
  }
})
const retried = writes().length
Gpui.trace("Trace", "retried", "c")
await until(() => writes().length > retried, "a rejected attempt to be retried")
assert.equal(rejected, 1)
assert.match(writes().at(-1), / Trace retried c\n$/, "a rejected batch is retried, not dropped")

let land
results.set(`write:${path}`, new Promise((resolve) => {
  land = resolve
}))
const slow = writes().length
Gpui.trace("Trace", "slow", "d")
await until(() => writes().length > slow, "the slow write to start")
const landed = writes().at(-1)
results.delete(`write:${path}`)
await sleep(2100)
results.set(key, landed)
land()
Gpui.trace("Trace", "late", "e")
await until(() => / Trace late e\n$/.test(writes().at(-1)), "the line after the late write")
assert.equal(
  writes().at(-1).split("\n").filter((line) => / Trace slow d$/.test(line)).length,
  1,
  "a write that lands after it was taken for stuck is not written twice"
)

const long = "x".repeat(5000)
Gpui.trace("Trace", "long", long)
await persisted(writes().length + 1)
assert.ok(writes().at(-1).trimEnd().split("\n").at(-1).length <= 2003, "a line is capped")

console.log("trace: the last 300 lines are kept, a stuck read does not silence the log, a late write is not repeated, and a rejected batch is retried")
