export const calls = []

export const results = new Map()

const record = (name, args) => {
  calls.push([name, args])
}

export const theme = () => ({})
export const themes = () => []
export const home = () => "/home/test"
export const appHome = () => "/home/test/.config/herdr-app"
export const checking = () => false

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

export const readTextFile = async (path) => {
  record("readTextFile", [path])
  return null
}

export const writeTextFile = async (path, text, expected) => {
  record("writeTextFile", [path, text, expected])
  return null
}
