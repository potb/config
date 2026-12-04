import assert from "node:assert/strict"
import { fakeContext, realSetTimeout, textOf } from "./support.mjs"

const { Cause, Data, Effect, Exit, Gpui, Herdr, Layer, Schema, UiSchema } = await (await import("./support.mjs")).loadBundle()

class Broken extends Data.TaggedError("Broken") {}

const tagged = new Broken({ reason: "on purpose" })
assert.equal(tagged._tag, "Broken")
assert.equal(tagged.reason, "on purpose")
assert.ok(tagged instanceof Error)

const failed = Effect.runSyncExit(Effect.fail(tagged))
assert.ok(Exit.isFailure(failed))
const pretty = Cause.pretty(failed.cause)
assert.match(pretty, /Broken/)

const died = Effect.runSyncExit(Effect.die(new TypeError("a defect")))
assert.match(Cause.pretty(died.cause), /TypeError: a defect/)

const fakeHost = Layer.succeed(Gpui.Host, {
  run: () => {
    throw new Error("no such command")
  },
  exec: () => Promise.reject(new Error("python3 is not installed")),
  home: () => "/fake/home"
})

const execExit = await Effect.runPromiseExit(Herdr.exec("python3", ["-I", "scan.py"]).pipe(Effect.provide(fakeHost)))
assert.ok(Exit.isFailure(execExit))
const execError = Cause.squash(execExit.cause)
assert.equal(execError._tag, "HerdrError")
assert.equal(execError.message, "python3 is not installed")
assert.match(Cause.pretty(execExit.cause), /HerdrError/)

const runExit = Effect.runSyncExit(Herdr.run("nope").pipe(Effect.provide(fakeHost)))
assert.ok(Exit.isFailure(runExit))
assert.equal(Effect.runSync(Herdr.home.pipe(Effect.provide(fakeHost))), "/fake/home")

const decoded = Schema.decodeUnknownExit(Schema.Struct({ count: Schema.Number }))({ count: "x" })
assert.ok(Exit.isFailure(decoded))
assert.ok(Cause.pretty(decoded.cause).length > 0)

const Crashing = Gpui.component({
  name: "Crashing",
  model: Schema.Struct({ n: Schema.Number }),
  message: UiSchema.TaggedEnum({ Poked: {} })
}).make({
  init: () => ({ n: 0 }),
  update: { Poked: ($) => $.evolve({ n: $.model.n + 1 }) },
  view: () => {
    throw new Error("the view broke")
  }
})

const cx = fakeContext()
const ViewClass = Gpui.view(Crashing)
const view = new ViewClass({})
view.init({}, cx)
const deadline = Date.now() + 3000
let text = ""
while (!text.includes("the view broke")) {
  if (Date.now() > deadline) throw new Error(`the crash never showed, last render: ${text}`)
  await new Promise((resolve) => realSetTimeout(resolve, 5))
  const rendered = view.render(cx)
  text = typeof rendered === "string" ? rendered : textOf(rendered)
}
view.close(cx)
console.log("errors: TaggedError, Cause.pretty, HerdrError and a crashed view passed under frozen intrinsics")
