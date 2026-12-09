export const calls = []

export const results = new Map()

export const state = {
  props: undefined,
  theme: {},
  shared: new Map(),
  spaces: [],
  panes: [],
  terminals: [],
  agents: [],
  focused: null,
  machines: [{ name: null, layout: "ready" }],
  layout: { name: "main" },
  layoutOptions: {},
  window: { platform: "linux", titlebar: "system", buttons: false, maximized: false, fullscreen: false, active: true },
  settings: {},
  keys: [],
  updates: {
    app: { version: "0.0.0", ready: null, updates: false },
    notes: [],
    core: { version: null, managed: null, ready: null, updating: false, error: null },
    checked: null,
    checks: false,
    checking: false
  },
  knownAgents: [],
  overlays: 0,
  notifications: 0
}

const record = (name, args) => {
  calls.push([name, args])
}

export const theme = () => state.theme
export const themes = () => []
export const home = () => "/home/test"
export const appHome = () => "/home/test/.config/herdr-app"
export const checking = () => false
export const props = () => state.props

export const run = (name, args) => {
  record("run", [name, args])
  return null
}

export const exec = async (command, args = [], options = {}) => {
  record("exec", [command, args, options])
  return results.get(command) ?? { code: 0, stdout: "", stderr: "" }
}

export const hc = async (args) => {
  record("hc", [args])
  return results.get("hc") ?? { code: 0, stdout: "", stderr: "" }
}

export const readTextFile = async (path, options) => {
  record("readTextFile", options === undefined ? [path] : [path, options])
  return results.get(`file:${path}`) ?? null
}

export const writeTextFile = async (path, text, expected) => {
  record("writeTextFile", [path, text, expected])
  const hold = results.get(`write:${path}`)
  if (hold !== undefined) await hold
  return null
}

export const notify = (notification) => {
  record("notify", [notification])
  return `n${++state.notifications}`
}

export const openOverlay = (spec) => {
  record("openOverlay", [spec])
  return `o${++state.overlays}`
}

export const closeOverlay = (id) => {
  record("closeOverlay", [id])
  return null
}

export const shared = (key) => state.shared.get(key)

export const setShared = (key, value) => {
  record("setShared", [key, value])
  state.shared.set(key, value)
  return null
}

export const setAgentOrder = (addresses) => {
  record("setAgentOrder", [addresses])
  return null
}

export const knownAgents = async (options) => {
  record("knownAgents", options === undefined ? [] : [options])
  return state.knownAgents
}

export const watchFolder = (path) => {
  record("watchFolder", [path])
  let release
  const watch = new Promise((resolve) => {
    release = resolve
  })
  watch.cancel = () => release([])
  return watch
}

export const spaces = () => state.spaces
export const panes = () => state.panes
export const terminals = () => state.terminals
export const agents = () => state.agents
export const focused = () => state.focused
export const machines = () => state.machines
export const layout = () => state.layout
export const layoutOptions = () => state.layoutOptions
export const window = () => state.window
export const settings = () => state.settings
export const keys = () => state.keys
export const updates = () => state.updates

const queuedCommands = []
const commandWaiters = []

export const nextCommand = () =>
  new Promise((resolve) => {
    if (queuedCommands.length > 0) resolve(queuedCommands.shift())
    else commandWaiters.push(resolve)
  })

export const sendCommand = (command) => {
  const waiter = commandWaiters.shift()
  if (waiter) waiter(command)
  else queuedCommands.push(command)
}
