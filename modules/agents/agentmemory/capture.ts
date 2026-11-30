import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, resolve } from "node:path"
import { Plugin } from "@opencode/plugin"

const MAX_OUTPUT = 8000
const DEBUG = process.env.OPENCODE_AGENTMEMORY_DEBUG === "1"

let cachedSecret: string | null = null

function readEnvFile(name: string): string {
  const clean = (value: string) => value.trim().replace(/^["']|["']$/g, "")
  try {
    for (const line of readFileSync(`${homedir()}/.agentmemory/.env`, "utf8").split("\n")) {
      const match = line.match(new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.+)$`))
      if (!match) continue
      const value = clean(match[1])
      if (value) return value
    }
  } catch {}
  return ""
}

const API = (process.env.AGENTMEMORY_URL || readEnvFile("AGENTMEMORY_URL") || "http://127.0.0.1:3111").replace(/\/+$/, "")

function readSecret(): string {
  if (cachedSecret !== null) return cachedSecret
  const clean = (value: string) => value.trim().replace(/^["']|["']$/g, "")
  const explicit = readEnvFile("AGENTMEMORY_SECRET")
  if (explicit) return (cachedSecret = explicit)
  let loopback = false
  try {
    const host = new URL(API).hostname.replace(/^\[|\]$/g, "")
    loopback = host === "localhost" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host)
  } catch {}
  if (!loopback) return (cachedSecret = "")
  try {
    const value = clean(readFileSync(`${homedir()}/.agentmemory/secret`, "utf8"))
    if (value) return (cachedSecret = value)
  } catch {}
  return (cachedSecret = "")
}

function headers(): Record<string, string> {
  const result: Record<string, string> = { "Content-Type": "application/json" }
  const secret = readSecret()
  if (secret) result.Authorization = `Bearer ${secret}`
  return result
}

async function post(path: string, body: Record<string, unknown>, timeout = 5000): Promise<any> {
  try {
    const response = await fetch(`${API}/agentmemory${path}`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    if (!response.ok) return null
    return await response.json().catch(() => null)
  } catch (error) {
    if (DEBUG) console.error(`[agentmemory] POST ${path} failed`, (error as Error).message)
    return null
  }
}

function slice(value: unknown, max: number): string {
  if (typeof value === "string") return value.slice(0, max)
  if (value == null) return ""
  try {
    return JSON.stringify(value).slice(0, max)
  } catch {
    return ""
  }
}

function projectName(directory: string): string {
  const explicit = process.env.AGENTMEMORY_PROJECT_NAME?.trim()
  if (explicit) return explicit
  try {
    const [top, gitDir, commonDir] = execFileSync(
      "git",
      ["rev-parse", "--show-toplevel", "--git-dir", "--git-common-dir"],
      { cwd: directory, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" },
    )
      .trim()
      .split(/\r?\n/)
    if (top) {
      if (gitDir && commonDir) {
        const physical = resolve(directory)
        const common = resolve(physical, commonDir)
        if (resolve(physical, gitDir) !== common && basename(common) === ".git") return basename(dirname(common))
      }
      return basename(top)
    }
  } catch {}
  return basename(directory) || directory
}

export default Plugin.define({
  id: "agentmemory-capture",
  async setup(ctx) {
    const cwd = ctx.location.directory
    const project = projectName(cwd)
    const started = new Set<string>()
    const injected = new Set<string>()
    const contexts = new Map<string, string>()

    const sessionOf = (event: any): string | undefined =>
      event?.sessionID ?? event?.session?.id ?? event?.message?.sessionID ?? event?.info?.id

    const observe = (sessionID: string, hookType: string, data: Record<string, unknown>) =>
      post("/observe", {
        hookType,
        sessionId: sessionID,
        project,
        cwd,
        timestamp: new Date().toISOString(),
        data,
      })

    const start = (sessionID: string) => {
      if (started.has(sessionID)) return
      started.add(sessionID)
      void post("/session/start", { sessionId: sessionID, project, cwd }).then((result) => {
        const context = result?.context
        if (typeof context === "string" && context) contexts.set(sessionID, context)
      })
    }

    try {
      await ctx.session.hook("prompt", (event: any) => {
        const sessionID = sessionOf(event)
        if (!sessionID) return
        start(sessionID)
        const text = slice(event?.prompt?.text, MAX_OUTPUT)
        if (text) void observe(sessionID, "UserPromptSubmit", { prompt: text })
      })
    } catch (error) {
      if (DEBUG) console.error("[agentmemory] prompt hook failed", (error as Error).message)
    }

    try {
      await ctx.session.hook("context", (event: any) => {
        const sessionID = sessionOf(event)
        if (!sessionID || injected.has(sessionID)) return
        const context = contexts.get(sessionID)
        if (!context) return
        injected.add(sessionID)
        event.system?.push({ type: "text", text: context })
      })
    } catch (error) {
      if (DEBUG) console.error("[agentmemory] context hook failed", (error as Error).message)
    }

    try {
      await ctx.tool.hook("execute.after", (event: any) => {
        const sessionID = sessionOf(event)
        if (!sessionID) return
        const failed = event?.status === "error" || event?.status === "failed"
        const data = {
          tool: event?.tool ?? null,
          input: slice(event?.input, MAX_OUTPUT),
          output: failed ? slice(event?.error, MAX_OUTPUT) : slice(event?.result, MAX_OUTPUT),
        }
        void observe(sessionID, failed ? "PostToolUseFailure" : "PostToolUse", data)
      })
    } catch (error) {
      if (DEBUG) console.error("[agentmemory] tool hook failed", (error as Error).message)
    }

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: ["session.idle"], signal: controller.signal })) {
          const sessionID = sessionOf((event as any).properties ?? event)
          if (sessionID) void post("/summarize", { sessionId: sessionID }, 190000)
        }
      } catch (error) {
        if (DEBUG) console.error("[agentmemory] event subscription failed", (error as Error).message)
      }
    })()

    return () => controller.abort()
  },
})
