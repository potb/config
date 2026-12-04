const augmentation = /^declare module "effect\/([^"]+)" \{\n([\s\S]*?)^\}\n/gm
const interfaceHead = /^ {2}interface (\w+)(?=[\s<{])/gm
const namespaceHead = /^declare namespace (\w+) \{\n {2}export \{ ([^}]*) \};\n\}/gm

const exportsOf = (code) => {
  const namespaces = []
  for (const [, name, list] of code.matchAll(namespaceHead)) {
    const names = new Map()
    for (const item of list.split(",")) {
      const [local, exported = local] = item.trim().replace(/^type /, "").split(/ as /)
      names.set(exported.trim(), local.trim())
    }
    namespaces.push({ name, names })
  }
  return namespaces
}

const localName = (namespaces, modulePath, name) => {
  const base = `${modulePath.split("/").at(-1)}_d_exports`
  const owners = namespaces.filter(
    (namespace) => (namespace.name === base || namespace.name.startsWith(`${base}$`)) && namespace.names.has(name)
  )
  if (owners.length !== 1) {
    throw new Error(
      `effect-gpui: cannot place the augmentation of ${name} from effect/${modulePath}: ${owners.length} bundled namespaces export it`
    )
  }
  return owners[0].names.get(name)
}

export const inlineDeclarations = (code) => {
  const namespaces = exportsOf(code)
  const out = code.replace(augmentation, (_, modulePath, body) =>
    body
      .replace(interfaceHead, (_, name) => `  interface ${localName(namespaces, modulePath, name)}`)
      .replace(/^ {2}/gm, ""))
  if (/^declare module "effect[/"]/m.test(out)) {
    throw new Error("effect-gpui: an augmentation of an inlined Effect module is left in the declarations")
  }
  return out
}

export const inlineAugmentations = () => ({
  name: "effect-gpui:inline-augmentations",
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type === "chunk" && file.fileName.endsWith(".d.ts")) file.code = inlineDeclarations(file.code)
    }
  }
})
