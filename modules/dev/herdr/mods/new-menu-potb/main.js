import { View, div, svg, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, spaces, knownAgents, run, closeOverlay, props, window, keys, shared, setShared, hc } from "herdr";

const KNOWN = "new-menu.agents";
const MACHINES = "new-menu.machines";

function shortcut(name) {
  const k = keys().find(b => b.section === "global" && b.action === name);
  if (!k?.keys.trim()) return "";
  const mac = window()?.platform === "macos";
  const names = mac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", cmd: "⌘", fn: "fn" } : { ctrl: "Ctrl", alt: "Alt", shift: "Shift", cmd: "Super", fn: "Fn" };
  const alias = { secondary: mac ? "cmd" : "ctrl", super: "cmd", win: "cmd" };
  return k.keys.trim().split(/\s+/).map(stroke => {
    const parts = stroke.split("-");
    let key = parts.pop();
    if (key === "") { key = "-"; parts.pop(); }
    const held = new Set(parts.map(m => alias[m.toLowerCase()] ?? m.toLowerCase()));
    if (/^[A-Z]$/.test(key)) held.add("shift");
    const label = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1).toLowerCase();
    return [...Object.keys(names).filter(m => held.has(m)).map(m => names[m]), label].join(mac ? "" : "+");
  }).join(" ");
}

function start(machine, { argv, name } = {}) {
  const target = machine || null;
  const active = spaces().find(s => s.active);
  const space = (active?.machine ?? null) === target ? active : spaces().find(s => (s.machine ?? null) === target);
  if (space) run("tab.new", { space: space.id, name, argv });
  else run("space.new", { machine: target ?? "", tab: name, argv });
}

export default class NewMenu extends View {
  init(_props, cx) {
    const given = props()?.machine;
    this.machine = given === undefined ? spaces().find(s => s.active)?.machine ?? null : given || null;
    this.machines = shared(MACHINES) ?? [];
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.load(cx);
    cx.spawn(async cx => {
      try {
        const r = await hc(["machine", "ls", "--json"]);
        if (r.code !== 0) return;
        this.machines = (JSON.parse(r.stdout).machines ?? []).filter(m => !m.temporary && m.state === "connected").map(m => m.name);
        setShared(MACHINES, this.machines);
        cx.notify();
      } catch {}
    });
  }

  load(cx) {
    const machine = this.machine;
    const where = machine ?? "";
    this.agents = shared(KNOWN)?.[where] ?? [];
    this.failed = false;
    cx.spawn(async cx => {
      try {
        const found = await knownAgents({ on: machine });
        setShared(KNOWN, { ...shared(KNOWN), [where]: found });
        if (this.machine === machine) this.agents = found;
      }
      catch { if (this.machine === machine) this.failed = true; }
      cx.notify();
    });
  }

  pick(machine, cx) {
    if (this.machine === machine) return;
    this.machine = machine;
    this.load(cx);
    cx.notify();
  }

  launch(spec) {
    closeOverlay(props().overlay);
    start(this.machine, spec);
  }

  row(id, icon, name, action, hint = "", enabled = true) {
    const t = theme();
    return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
      .text_color(enabled ? t.foreground : t.dim).when(enabled, el => el.hover(s => s.bg(t.selected)))
      .on_click(() => { if (enabled) action(); })
      .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
  }

  chooser(t) {
    const all = [null, ...this.machines.filter(Boolean)];
    if (all.length < 2) return null;
    return h_flex().px(5).pt(2).pb(6).gap(4).flex_none().children(all.map(m => {
      const on = (this.machine ?? null) === m;
      return h_flex().id(`on-${m ?? "local"}`).h(24).px(8).gap(6).rounded(6).items_center().cursor_pointer()
        .text_size(11.5).bg(on ? t.selected : t.popover).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => this.pick(m, cx))
        .child(svg(`mods/workspace-chrome/${m ? "server" : "monitor"}.svg`).size(12).flex_none())
        .child(m ?? "This Mac");
    }));
  }

  render(cx) {
    const t = theme();
    const installed = this.agents.filter(a => a.installed);
    const chooser = this.chooser(t);
    const all = [null, ...this.machines.filter(Boolean)];
    return v_flex().min_h(0).w_full().h(Math.min(527, 76 + (chooser ? 32 : 0) + Math.max(1, installed.length) * 31)).bg(t.popover).p(5).text_size(12.8)
      .id("new-menu").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.modifiers.control || e.modifiers.platform || e.modifiers.alt) return;
        if (e.key === "tab" && all.length > 1) {
          const i = all.indexOf(this.machine ?? null);
          this.pick(all[(i + (e.modifiers.shift ? all.length - 1 : 1)) % all.length], cx);
          return;
        }
        const agent = /^[1-9]$/.test(e.key) ? installed[Number(e.key) - 1] : null;
        if (agent) this.launch({ name: agent.name, argv: agent.run });
      })
      .when(Boolean(chooser), el => el.child(chooser))
      .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", () => this.launch({}), shortcut("tab.new")))
      .child(div().px(9).pt(8).pb(4).text_size(11).text_color(t.dim).child(this.machine ? `Start an agent on ${this.machine}` : "Start an agent"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(installed.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.name,
          () => this.launch({ name: a.name, argv: a.run }), i < 9 ? String(i + 1) : "")))
        .when(installed.length === 0, el => el.child(div().px(9).py(6).text_color(t.dim).child(this.failed ? "Could not load agents" : this.agents.length ? "No agent installed there" : "Checking installed agents…"))));
  }
}
