import { Schema } from "../lib/effect-gpui.js"
import { isHome, placeKey, Repo, standingRepo } from "../repo/repo.js"
import { baseName, paneTitle, tabLabel } from "./common.js"

export const SHOW_AFTER = 1500

export const Program = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  tint: Schema.Boolean,
  shell: Schema.Boolean,
  agent: Schema.Boolean
})

export const Agent = Schema.Struct({
  address: Schema.String,
  pane: Schema.String,
  space: Schema.String,
  space_name: Schema.String,
  tab: Schema.String,
  tab_name: Schema.String,
  status: Schema.String,
  program: Schema.NullOr(Program),
  title: Schema.String,
  pinned: Schema.Boolean,
  focused: Schema.Boolean
})

export const Terminal = Schema.Struct({
  address: Schema.String,
  live: Schema.Boolean,
  pinned: Schema.Boolean,
  parent: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  name: Schema.String,
  program: Schema.NullOr(Program)
})

export const Pane = Schema.Struct({
  pane: Schema.String,
  terminal: Schema.NullOr(Schema.String),
  tab: Schema.String,
  title: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  program: Schema.NullOr(Program),
  focused: Schema.Boolean
})

export const Tab = Schema.Struct({ id: Schema.String, name: Schema.String, named: Schema.Boolean })

export const Space = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  named: Schema.Boolean,
  machine: Schema.NullOr(Schema.String),
  folder: Schema.String,
  active: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  tabs: Schema.Array(Tab)
})

export const Place = Schema.Struct({ repo: Repo, ahead: Schema.Number, behind: Schema.Number })

export const Places = Schema.Record(Schema.String, Schema.NullOr(Place))

export const Pin = Schema.Struct({ pinned: Schema.Boolean, accepted: Schema.Boolean, visible: Schema.Boolean, token: Schema.Number })

export const Entry = Schema.Struct({
  shell: Schema.Boolean,
  status: Schema.NullOr(Schema.String),
  address: Schema.String,
  pane: Schema.String,
  space: Schema.String,
  space_name: Schema.String,
  tab: Schema.String,
  tab_name: Schema.String,
  program: Schema.NullOr(Program),
  title: Schema.String,
  cwd: Schema.NullOr(Schema.String),
  pinned: Schema.Boolean,
  focused: Schema.Boolean
})

export const Input = Schema.Struct({
  spaces: Schema.Array(Space),
  panes: Schema.Array(Pane),
  agents: Schema.Array(Agent),
  terminals: Schema.Array(Terminal),
  places: Places,
  remote: Schema.Array(Schema.String),
  narrow: Schema.Boolean,
  seen: Schema.Record(Schema.String, Schema.Number),
  now: Schema.Number,
  pins: Schema.Record(Schema.String, Pin)
})

const NO_INPUT = Schema.decodeUnknownSync(Input)({
  spaces: [],
  panes: [],
  agents: [],
  terminals: [],
  places: {},
  remote: [],
  narrow: false,
  seen: {},
  now: 0,
  pins: {}
})
const NO_ENTRY = Schema.decodeUnknownSync(Entry)({
  shell: false,
  status: null,
  address: "",
  pane: "",
  space: "",
  space_name: "",
  tab: "",
  tab_name: "",
  program: null,
  title: "",
  cwd: null,
  pinned: false,
  focused: false
})
const NO_TERMINAL = Schema.decodeUnknownSync(Terminal)({ address: "", live: false, pinned: false, parent: null, status: null, name: "", program: null })
const NO_TEXT = Schema.decodeUnknownSync(Schema.NullOr(Schema.String))(null)
const NO_REPO = Schema.decodeUnknownSync(Schema.NullOr(Repo))(null)
const NO_PLACE = Schema.decodeUnknownSync(Schema.NullOr(Place))(null)
const NO_SPACES = NO_INPUT.spaces
const NO_PANES = NO_INPUT.panes
const NO_NAMES = Schema.decodeUnknownSync(Schema.Array(Schema.String))([])

const entry = (fields = NO_ENTRY) => fields

const rank = new Map([["blocked", 4], ["done", 3], ["working", 2], ["idle", 1]])
const urgency = (status = NO_TEXT) => (status === null ? 0 : rank.get(status) ?? 0)
export const topStatus = (statuses = [NO_TEXT]) => statuses.reduce((top, next) => (urgency(next) > urgency(top) ? next : top), NO_TEXT)
export const settled = (status = NO_TEXT) => (status === "done" ? "idle" : status)

export const leadPanes = (panes = NO_PANES) => {
  const leads = new Map(panes.slice(0, 0).map((pane) => [pane.tab, pane]))
  for (const pane of panes) {
    if (!pane.terminal) continue
    const lead = leads.get(pane.tab)
    if (!lead || (!lead.program?.agent && (pane.program?.agent || (!lead.focused && pane.focused)))) leads.set(pane.tab, pane)
  }
  return leads
}

export const knownOf = (places = NO_INPUT.places) =>
  Object.fromEntries(Object.entries(places).map(([key, place]) => [key, place?.repo ?? null]))

export const placeOfSpace = (space = NO_SPACES[0], panes = NO_PANES) => {
  const tabs = new Set(space?.tabs.map((tab) => tab.id) ?? [])
  const cwd = panes.find((pane) => tabs.has(pane.tab) && pane.cwd)?.cwd
  return placeKey(space?.machine ?? null, cwd || space?.folder || "")
}

export const arrange = (m = NO_INPUT) => {
  const list = m.agents.map((agent) => {
    const request = m.pins[agent.address]
    return request?.visible && !(request.accepted && agent.pinned === request.pinned) ? { ...agent, pinned: request.pinned } : agent
  })
  const listed = new Map(list.map((a) => [a.address, a.status]))
  const families = new Map(m.terminals.slice(0, 0).map((k) => [k.address, [k]]))
  for (const k of m.terminals) {
    if (!k.parent || !k.live) continue
    families.set(k.parent, [...(families.get(k.parent) ?? []), k])
  }
  const lines = NO_NAMES
  const tree = (root = "") => {
    const rows = [{ terminal: NO_TERMINAL, status: NO_TEXT, lines }].slice(0, 0)
    const seen = new Set([root])
    const pending = [...(families.get(root) ?? [])].map((k, i, all) => ({ k, lead: lines, last: i === all.length - 1 })).reverse()
    for (let next = pending.pop(); next; next = pending.pop()) {
      const { k, lead, last } = next
      if (seen.has(k.address)) continue
      seen.add(k.address)
      const status = listed.get(k.address) ?? (k.status === "error" ? "blocked" : settled(k.status))
      rows.push({ terminal: k, status, lines: [...lead, last ? "└" : "├"] })
      const deeper = [...lead, last ? "" : "│"]
      const kids = families.get(k.address) ?? []
      for (let i = kids.length - 1; i >= 0; i--) {
        const kid = kids[i]
        if (kid) pending.push({ k: kid, lead: deeper, last: i === kids.length - 1 })
      }
    }
    return rows
  }
  const helpers = new Map(list.map((a) => [a.address, tree(a.address)]))
  const nested = new Set([...helpers.values()].flatMap((ks) => ks.map((k) => k.terminal.address)))
  const statusOf = (a = NO_ENTRY) => topStatus([a.status, ...(helpers.get(a.address) ?? []).map((k) => settled(k.status))])
  const leads = leadPanes(m.panes)
  const cwdOf = new Map(m.panes.map((p) => [p.pane, p.cwd]))
  const at = m.panes.find((p) => p.focused)?.pane ?? null
  const agentTabs = new Set(list.map((a) => a.tab))
  const agents = list.map((a) => entry({ ...a, shell: false, cwd: cwdOf.get(a.pane) ?? null }))
  const shells = m.spaces.flatMap((s) =>
    s.tabs.flatMap((tab) => {
      const p = leads.get(tab.id)
      if (agentTabs.has(tab.id) || !p) return []
      return [entry({
        shell: true,
        status: NO_TEXT,
        address: p.terminal ?? "",
        pane: p.pane,
        space: s.id,
        space_name: s.name,
        tab: tab.id,
        tab_name: tab.name,
        program: p.program,
        title: p.title,
        cwd: p.cwd,
        pinned: false,
        focused: p.pane === at
      })]
    })
  )
  const order = new Map(m.spaces.flatMap((s) => s.tabs).map((tab, i) => [tab.id, i]))
  const position = (a = NO_ENTRY) => order.get(a.tab) ?? 1e9
  const top = [
    ...agents.filter((a) => m.narrow || a.pinned || !nested.has(a.address)).map((a) => ({ agent: a, state: statusOf(a) })),
    ...shells.map((a) => ({ agent: a, state: NO_TEXT }))
  ].map((item, i) => ({ item, i }))
    .sort((x, y) => position(x.item.agent) - position(y.item.agent) || x.i - y.i)
    .map(({ item }) => item)
  return { list, listed, helpers, leads, top }
}

const NO_ITEMS = arrange().top
const NO_ITEM = { agent: NO_ENTRY, state: NO_TEXT }

const worktreeOf = (top = "", branch = NO_TEXT) => ({ key: top, top, branch: branch ?? baseName(top), rows: NO_ITEMS, ahead: 0, behind: 0 })

const groupOf = (key = "", machine = NO_TEXT, repo = NO_REPO, space = "", alone = "") => ({
  key,
  machine,
  name: repo?.name ?? alone,
  home: repo === null && !alone,
  alone: repo === null && !!alone,
  repo,
  owner: NO_TEXT,
  space,
  spaces: NO_NAMES,
  rows: NO_ITEMS,
  worktrees: [worktreeOf()].slice(0, 0),
  ahead: 0,
  behind: 0,
  counted: false
})

export const NO_GROUP = groupOf()

export const NO_WORKTREE = worktreeOf()

export const homeKey = (machine = NO_TEXT) => JSON.stringify(["home", machine])

export const aloneKey = (space = "") => JSON.stringify(["space", space])

export const headerFolder = (group = NO_GROUP) =>
  group.repo?.main || group.rows[0]?.agent.cwd || group.worktrees[0]?.rows[0]?.agent.cwd || ""

export const folderKey = (space = NO_SPACES[0]) => placeKey(space?.machine ?? null, space?.folder ?? "")

export const repoOfSpace = (space = NO_SPACES[0], panes = NO_PANES, places = NO_INPUT.places) =>
  space ? standingRepo(space, panes, knownOf(places)) : NO_REPO

export const treeOf = (m = NO_INPUT) => {
  const arranged = arrange(m)
  const spaceById = new Map(m.spaces.map((s) => [s.id, s]))
  const repoById = new Map(m.spaces.map((s) => [s.id, repoOfSpace(s, m.panes, m.places)]))
  const placeOf = (a = NO_ENTRY) => {
    const space = spaceById.get(a.space)
    return placeKey(space?.machine ?? null, a.cwd || space?.folder || "")
  }
  const waiting = (key = "") => m.places[key] === undefined && m.now - (m.seen[key] ?? m.now) < SHOW_AFTER
  const pinned = arranged.top.filter((item) => item.agent.pinned)
  const groups = new Map([groupOf()].slice(0, 0).map((group) => [group.key, group]))
  const add = (key = "", machine = NO_TEXT, repo = NO_REPO, item = NO_ITEM, place = NO_PLACE, alone = "") => {
    const group = groups.get(key) ?? groupOf(key, machine, repo, item.agent.space, alone)
    groups.set(key, group)
    if (!group.spaces.includes(item.agent.space)) group.spaces = [...group.spaces, item.agent.space]
    const own = repo !== null && place?.repo.key === repo.key ? place : NO_PLACE
    if (!own || !own.repo.worktree) {
      group.rows = [...group.rows, item]
      if (own && !group.counted) {
        group.ahead = own.ahead
        group.behind = own.behind
        group.counted = true
      }
      return
    }
    const known = group.worktrees.find((wt) => wt.key === own.repo.top)
    const wt = known ?? { ...worktreeOf(own.repo.top, own.repo.branch), ahead: own.ahead, behind: own.behind }
    wt.rows = [...wt.rows, item]
    if (!known) group.worktrees = [...group.worktrees, wt]
  }
  for (const item of arranged.top) {
    if (item.agent.pinned) continue
    const key = placeOf(item.agent)
    const space = spaceById.get(item.agent.space)
    const machine = space?.machine ?? null
    const spaceKeys = space ? [placeOfSpace(space, m.panes), ...(space.folder ? [folderKey(space)] : [])] : []
    if ([key, ...spaceKeys].some(waiting)) continue
    const repo = repoById.get(item.agent.space) ?? NO_REPO
    if (repo) add(repo.key, machine, repo, item, m.places[key])
    else if (space && space.machine === null && !isHome(space)) add(aloneKey(space.id), machine, null, item, NO_PLACE, space.name || space.id)
    else add(homeKey(machine), machine, null, item)
  }
  for (const group of groups.values()) {
    const main = group.repo && !group.counted ? m.places[placeKey(group.machine, group.repo.main)] : NO_PLACE
    if (main && main.repo.key === group.repo?.key) {
      group.ahead = main.ahead
      group.behind = main.behind
    }
    const owner = m.spaces.find((space) => {
      if (group.alone) return aloneKey(space.id) === group.key
      if (space.machine !== group.machine) return false
      if (group.home) return isHome(space)
      return group.repo !== null && repoById.get(space.id)?.key === group.repo.key
    })
    group.owner = owner?.id ?? null
    if (owner) group.space = owner.id
  }
  const all = [...groups.values()]
  const ordered = [...all.filter((g) => !g.home), ...all.filter((g) => g.home)]
  const owners = new Set(all.map((g) => g.owner))
  const machines = m.remote.length ? [null, ...m.remote] : [null]
  const sections = machines.map((machine) => ({
    machine,
    groups: ordered.filter((g) => g.machine === machine),
    loose: m.spaces.filter((s) => s.machine === machine && !isHome(s) && !owners.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, machine: s.machine, active: s.active }))
  }))
  return { pinned, sections, helpers: arranged.helpers, listed: arranged.listed, leads: arranged.leads, entries: arranged.top.map((item) => item.agent) }
}

const NO_SESSIONS = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.String))({})

export const labelsFor = (list = [NO_ENTRY], leads = leadPanes(), spaces = NO_SPACES, sessions = NO_SESSIONS) => {
  const tabs = new Map(spaces.flatMap((s) => s.tabs).map((tab) => [tab.id, tab]))
  const counts = new Map(NO_NAMES.map((tab) => [tab, 0]))
  for (const a of list) counts.set(a.tab, (counts.get(a.tab) ?? 0) + 1)
  const labels = new Map(NO_NAMES.map((address) => [address, { label: "", detail: NO_TEXT, key: "" }]))
  const seen = new Map(NO_NAMES.map((key) => [key, 0]))
  for (const a of list) {
    const tab = tabs.get(a.tab)
    const many = (counts.get(a.tab) ?? 0) > 1
    const pane = leads.get(a.tab)
    const lead = many || !pane
      ? { program: a.program, title: a.title, id: a.address }
      : { program: pane.program, title: pane.title, id: pane.terminal ?? "" }
    const facts = {
      name: tab?.name ?? "",
      named: Boolean(tab?.named),
      title: lead.title,
      terminal: lead.id,
      program: lead.program?.name ?? "",
      key: lead.program?.key ?? "",
      session: sessions[lead.id] ?? ""
    }
    const own = many ? paneTitle(facts) : ""
    const label = own || tabLabel(facts)
    const detail = /^\d+$/.test(label) ? null : label
    const key = JSON.stringify([a.space_name, detail])
    seen.set(key, (seen.get(key) ?? 0) + 1)
    labels.set(a.address, { label, detail, key })
  }
  for (const [address, value] of labels) {
    if (value.detail === null && (seen.get(value.key) ?? 0) > 1) labels.set(address, { ...value, detail: value.label })
  }
  return labels
}
