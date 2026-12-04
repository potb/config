import assert from "node:assert/strict"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const [distDir, controlDir] = process.argv.slice(2)
assert.ok(distDir, "usage: smoke.test.mjs <distDir> [controlDir]")
assert.ok(Object.isFrozen(Object.prototype), "run with --import build/lockdown.mjs")

const load = (dir) => import(pathToFileURL(join(dir, "effect-gpui.js")).href)

const { runSmoke } = await load(distDir)
const result = await runSmoke()
assert.ok(result.commits > 0, `expected a commit, got ${result.commits}`)
assert.equal(result.before, "count 1")
assert.equal(result.after, "count 2")
assert.deepEqual(result.decoded, { count: 3 })
assert.equal(result.greeting, "hello")
assert.ok(result.styleKeyCount > 0, "the generated style keys are empty")
console.log(`smoke: ${result.commits} commits, ${result.styleKeyCount} style keys`)

if (controlDir) {
  const failure = await load(controlDir).then(
    ({ runSmoke: runControl }) => runControl().then(() => undefined, (error) => error),
    (error) => error
  )
  assert.ok(failure, "the bundle built without the frozen-intrinsics plugin ran under lockdown: the test does not bite")
  assert.match(String(failure?.message ?? failure), /read[ -]only/)
  console.log(`control: ${String(failure?.message ?? failure).split("\n")[0]}`)
}
