import { readFileSync } from "node:fs"
import ts from "typescript"

const excluded = (name) =>
  name === "map" ||
  name === "child" ||
  name === "children" ||
  name === "when" ||
  name === "id" ||
  name === "content" ||
  name.startsWith("on_") ||
  name.endsWith("_slot")

const fail = (message) => {
  process.stderr.write(`style-keys: ${message}\n`)
  process.exit(1)
}

const file = process.argv[2]
if (!file) fail("usage: style-keys.mjs <gpui-kit.d.ts>")

const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)

const gpuiKit = source.statements.find(
  (statement) => ts.isModuleDeclaration(statement) && ts.isStringLiteral(statement.name) && statement.name.text === "gpui-kit"
)
if (!gpuiKit || !gpuiKit.body || !ts.isModuleBlock(gpuiKit.body)) fail(`no declare module "gpui-kit" in ${file}`)

const nativeElement = gpuiKit.body.statements.find(
  (statement) => ts.isInterfaceDeclaration(statement) && statement.name.text === "NativeElement"
)
if (!nativeElement) fail(`no interface NativeElement in module "gpui-kit" of ${file}`)

const isMethod = (member) =>
  ts.isMethodSignature(member) ||
  (ts.isPropertySignature(member) && member.type !== undefined && ts.isFunctionTypeNode(member.type))

const keys = new Set()
for (const member of nativeElement.members) {
  if (!isMethod(member) || !member.name || !ts.isIdentifier(member.name)) continue
  const name = member.name.text
  if (!excluded(name)) keys.add(name)
}

if (keys.size === 0) fail(`NativeElement in ${file} has no style methods`)

const sorted = [...keys].sort()
process.stdout.write(
  `export const styleKeys = [\n${sorted.map((key) => `  ${JSON.stringify(key)}`).join(",\n")}\n] as const\n\nexport type StyleKey = typeof styleKeys[number]\n`
)
