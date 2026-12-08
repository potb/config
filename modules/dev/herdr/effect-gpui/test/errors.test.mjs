import assert from "node:assert/strict"
import { byId, click, fakeContext, mountView, realSetTimeout, textOf, until } from "./support.mjs"

const { Cause, Data, Effect, Exit, Gpui, GpuiCommand, Herdr, Layer, Option, Schema, Storage, UiSchema } =
  await (await import("./support.mjs")).loadBundle()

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

const throwing = (name) => () => {
  throw new Error(`${name} is down`)
}
const downHost = Layer.succeed(Gpui.Host, {
  run: throwing("run"),
  notify: throwing("notify"),
  openOverlay: throwing("openOverlay"),
  closeOverlay: throwing("closeOverlay"),
  setShared: throwing("setShared"),
  setAgentOrder: throwing("setAgentOrder"),
  hc: () => Promise.reject(new Error("hc is down")),
  checking: () => false,
  storageGet: () => "{broken",
  storageSet: throwing("storageSet")
})

const hcExit = await Effect.runPromiseExit(Herdr.hc(["machine", "ls"]).pipe(Effect.provide(downHost)))
const hcError = Cause.squash(hcExit.cause)
assert.equal(hcError._tag, "HerdrError")
assert.equal(hcError.operation, "hc machine ls")
assert.equal(hcError.message, "hc is down")
const closeExit = Effect.runSyncExit(Herdr.closeOverlay("o1").pipe(Effect.provide(downHost)))
assert.equal(Cause.squash(closeExit.cause)._tag, "HerdrError")
assert.ok(Option.isNone(Effect.runSync(Storage.get("k", Schema.Number).pipe(Effect.provide(downHost)))))

const Survived = UiSchema.TaggedEnum({ Fire: {}, Ok: {} })
const Survivor = Gpui.component({
  name: "Survivor",
  model: Schema.Struct({ ok: Schema.Number }),
  message: Survived
}).make({
  init: () => ({ ok: 0 }),
  update: {
    Fire: ($) =>
      $.run(
        GpuiCommand.closeOverlay("o1"),
        GpuiCommand.run("x"),
        GpuiCommand.notify({ title: "t" }),
        GpuiCommand.openOverlay({ mod: "m" }),
        GpuiCommand.setShared("k", 1),
        GpuiCommand.setAgentOrder([]),
        GpuiCommand.after(0, Survived.Ok())
      ),
    Ok: ($) => $.evolve({ ok: $.model.ok + 1 })
  },
  view: (h, model) => h.div.id("fire").on("click", Survived.Fire()).children(`ok ${model.ok}`)
})
const survivor = await mountView(Gpui.view(Survivor, { layer: downHost }))
click(byId(survivor.view.render(survivor.cx), "fire"))
await until(() => textOf(survivor.view.render(survivor.cx)) === "ok 1", "the view to keep running after failed Commands")
survivor.view.close(survivor.cx)
console.log("errors: TaggedError, Cause.pretty, HerdrError, failed GpuiCommands and a crashed view passed under frozen intrinsics")
