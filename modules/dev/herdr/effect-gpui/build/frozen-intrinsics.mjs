import { fileURLToPath } from "node:url"
import { RolldownMagicString } from "rolldown"

const helperId = "virtual:effect-gpui/override-safe"
const helperFile = fileURLToPath(new URL("./override-safe.ts", import.meta.url))
const assignName = "__effectGpuiSafeAssign"
const setName = "__effectGpuiSafeSet"

export const frozenPrototypes = [Object.prototype, Function.prototype, Array.prototype, Number.prototype, String.prototype]

export const overrideNames = new Set(
  frozenPrototypes
    .flatMap((proto) =>
      Object.getOwnPropertyNames(proto).filter((key) => "value" in Object.getOwnPropertyDescriptor(proto, key))
    )
    .filter((key) => key !== "length")
)

const sourceFile = /\.[cm]?[jt]sx?$/
const declarationFile = /\.d\.[cm]?tsx?$/
const effectSource = /[\\/]packages[\\/]effect[\\/]src[\\/]/

const langOf = (id) => (/\.[cm]?tsx$/.test(id) ? "tsx" : /\.[cm]?ts$/.test(id) ? "ts" : /x$/.test(id) ? "jsx" : "js")

const children = (node) => {
  const out = []
  for (const key of Object.keys(node)) {
    if (key === "parent") continue
    const value = node[key]
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === "string") out.push(item)
    } else if (value && typeof value.type === "string") out.push(value)
  }
  return out
}

const staticName = (member) => {
  if (!member.computed && member.property.type === "Identifier") return member.property.name
  if (member.computed && member.property.type === "Literal" && typeof member.property.value === "string") {
    return member.property.value
  }
  return undefined
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export const frozenIntrinsics = () => ({
  name: "effect-gpui:frozen-intrinsics",
  resolveId(id) {
    return id === helperId ? helperFile : null
  },
  transform: {
    order: "pre",
    handler(code, id) {
      if (!sourceFile.test(id) || declarationFile.test(id) || id === helperFile || id.startsWith("\0")) return null
      const rewritesSets = effectSource.test(id)
      if (!code.includes("Object.assign") && !rewritesSets) return null

      const program = this.parse(code, { lang: langOf(id), preserveParens: true })
      const edits = []
      let usesAssign = false
      let usesSet = false

      const expect = (start, end, pattern, what) => {
        const text = code.slice(start, end)
        if (!pattern.test(text)) {
          throw new Error(`frozen-intrinsics: unexpected source for ${what} at ${id}:${start}: ${JSON.stringify(text)}`)
        }
      }

      const visit = (node) => {
        if (
          node.type === "MemberExpression" &&
          !node.computed &&
          !node.optional &&
          node.object.type === "Identifier" &&
          node.object.name === "Object" &&
          node.property.type === "Identifier" &&
          node.property.name === "assign"
        ) {
          expect(node.start, node.end, /^Object\s*\.\s*assign$/, "Object.assign")
          edits.push({ kind: "overwrite", start: node.start, end: node.end, text: assignName })
          usesAssign = true
          return
        }
        if (
          rewritesSets &&
          node.type === "AssignmentExpression" &&
          node.operator === "=" &&
          node.left.type === "MemberExpression" &&
          node.left.object.type !== "Super"
        ) {
          const name = staticName(node.left)
          if (name !== undefined && overrideNames.has(name)) {
            const key = escapeRegExp(name)
            const gap = node.left.computed
              ? new RegExp(`^\\s*\\[\\s*(["'])${key}\\1\\s*\\]\\s*=\\s*$`)
              : new RegExp(`^\\s*\\.\\s*${key}\\s*=\\s*$`)
            expect(node.left.object.end, node.right.start, gap, `assignment to .${name}`)
            edits.push({ kind: "insert", at: node.left.object.start, text: `${setName}(` })
            edits.push({
              kind: "overwrite",
              start: node.left.object.end,
              end: node.right.start,
              text: `, ${JSON.stringify(name)}, `
            })
            edits.push({ kind: "append", at: node.right.end, text: ")" })
            usesSet = true
          }
        }
        for (const child of children(node)) visit(child)
      }
      visit(program)

      if (edits.length === 0) return null
      const s = new RolldownMagicString(code)
      for (const edit of edits) {
        if (edit.kind === "overwrite") s.overwrite(edit.start, edit.end, edit.text)
        else if (edit.kind === "insert") s.prependRight(edit.at, edit.text)
        else s.appendLeft(edit.at, edit.text)
      }
      const imported = [
        usesAssign ? `safeAssign as ${assignName}` : undefined,
        usesSet ? `safeSet as ${setName}` : undefined
      ].filter(Boolean)
      s.prepend(`import { ${imported.join(", ")} } from ${JSON.stringify(helperId)};\n`)
      return { code: s }
    }
  }
})
