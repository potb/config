import { homedir } from "node:os"
import { isAbsolute, resolve } from "node:path"
import { Plugin } from "@opencode/plugin"

const searches = new Set(["grep", "glob"])
const writes = new Set(["edit", "write", "patch", "multiedit", "apply_patch"])
const shells = new Set(["bash", "shell"])
const contextAgent = "meeting-notes-context"
const contextFile = /(^|\/)work\/[^/]+\/context\.md$/
const chaining = /[;&|<>`$\n]/

const target = (base: string, value: unknown) => {
  const path = typeof value === "string" && value !== "" ? value : "."
  if (path === "~") return homedir()
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2))
  return isAbsolute(path) ? resolve(path) : resolve(base, path)
}

const fields = (input: unknown) => (input && typeof input === "object" ? (input as Record<string, unknown>) : {})

const indexCommand = () => (process.env.MEETING_NOTES_CONTEXT_COMMAND ?? "").trim()

const allowedCommand = (value: unknown) => {
  const command = typeof value === "string" ? value.trim() : ""
  const index = indexCommand()
  if (index === "" || chaining.test(command)) return false
  return command === index || command.startsWith(`${index} `)
}

export default Plugin.define({
  id: "meeting-notes-guard",
  async setup(ctx) {
    await ctx.tool.hook("execute.before", async (event) => {
      const input = fields(event.input)
      if (event.agent === contextAgent && writes.has(event.tool)) {
        const path = target(ctx.location.directory, input.filePath ?? input.path)
        if (!contextFile.test(path)) throw new Error(`context run may only write work/<id>/context.md, not ${path}`)
      }
      if (event.agent === contextAgent && shells.has(event.tool) && !allowedCommand(input.command)) {
        throw new Error("context run may only run the configured index command")
      }
      if (!searches.has(event.tool)) return
      await ctx.permission.assert({
        sessionID: event.sessionID,
        agent: event.agent,
        source: { type: "tool", messageID: event.messageID, id: event.id },
        action: "read",
        resources: [target(ctx.location.directory, input.path)],
      })
    })
  },
})
