# herdr

herdr is the agent multiplexer, configured in `modules/dev/herdr.nix` through
Home Manager's `programs.herdr`. `settings` is written as TOML to
`~/.config/herdr/config.toml`. The `dev` set puts it, with herdr-app and its
mods, on every host used for work: charon and kerberos.

## Theme

Stylix has no herdr target, so nothing themes it automatically. The module sets
`theme.name = "catppuccin-latte"`, herdr's built-in theme matching the
`catppuccin-latte` base16 scheme that Stylix uses (see `modules/gui/theme.nix`).

The two are not linked. If the Stylix scheme changes, change herdr's theme name
to match. The `terminal` theme, which follows the host terminal's ANSI palette,
was tried and rejected because it did not look right.

If Stylix gains a herdr target, drop the theme setting and let the target own it.
Per-token overrides are available under `theme.custom.*` if a closer match to
the base16 scheme is ever wanted.

## Images (Kitty graphics)

herdr renders Kitty graphics from pane output into the outer terminal (Ghostty).
`terminal.kitty_graphics = true` is the default on 0.9.x and is pinned here so a
changed default cannot silently turn images off. The older
`experimental.kitty_graphics` key is still accepted, and `terminal.*` wins.

## Updates

herdr is updated through nix only, by bumping nixpkgs (`nix flake update nixpkgs`).

herdr cannot replace its own binary here: it detects a `/nix/store` install and
`herdr update` answers "self-update is disabled for Nix installs". What remains
is the background check, which only logs and shows a notice that a newer
version exists. The module turns it off:

- `update.version_check = false` stops the check against herdr.dev for new
  versions.
- `update.manifest_check = false` stops the download of remote agent-detection
  manifests. Bundled manifests and local overrides still apply.

Checked on 0.9.1 with two isolated servers started from a config with the keys
off and a config without them. Only the second logged `update.available`
within seconds of starting. The manifest check was not observed in either, it
runs on a slower cadence, so that key is validated by `herdr config check` and
the documentation only.

## Onboarding

`onboarding = false` skips herdr's first-run setup, since the config is owned by
nix.

## Validating a change

`herdr config check` validates a config file. Point it at the generated one with
`HERDR_CONFIG_PATH`, for example the store path of `herdr-config.toml` built
from `home-manager.users.potb.xdg.configFile."herdr/config.toml".source`.

## Skill

The herdr package ships its agent skill at
`share/skills/herdr/herdr/SKILL.md`. `modules/dev/herdr.nix` links that
directory into both `~/.claude/skills/herdr` and
`~/.config/opencode/skills/herdr`, so Claude Code and OpenCode can load it
without an integration install step. The same package owns the skill text, so
it moves with the herdr version.

## Desktop app (herdr-app)

herdr-app, the Herdr desktop window, comes from `numtide/llm-agents.nix` and is
installed by `modules/dev/herdr.nix` through the `herdr-app` overlay in
`overlays/custom-packages.nix`. On Linux upstream already installs a `.desktop`
file and an icon; `pkgs/herdr-app` keeps its `share` and replaces only
`bin/herdr-app` with a launcher, described next.

### Launch on Linux (herdr-app.service)

herdr-app was found running inside the cgroup of a herdr-core terminal holder
(`app.slice/hc-hold-<id>.service`), because it had been started from a shell in
a herdr pane. That unit holds every agent and its subprocesses: thousands of
tasks, about 20 GB of RAM with peaks at 56 GB, kernel OOM kills, and
`OOMScoreAdjust=200`. The window then competed with the agents for CPU, I/O and
memory, and was among the first OOM candidates. It now runs in a unit of its
own, whatever started it.

- `bin/herdr-app` is `pkgs/herdr-app/linux-launcher.sh`. With any argument
  (`status`, `check`, `shot`, `do`, `ls`, `commands`), it execs upstream's
  wrapped binary in the caller's context, as before. With no argument it runs
  `systemctl --user start herdr-app.service`. If the unit is already active it
  starts nothing and asks Hyprland to focus the window (class `herdr-app`),
  through `hyprctl --instance 0`, because a shell in a pane can carry a stale
  `HYPRLAND_INSTANCE_SIGNATURE`. The Lua dispatcher (Hyprland 0.57 with a Lua
  config) is tried first, then the old `focuswindow`. systemd itself keeps a
  single instance: two launches at the same time join the same start job.
- The launcher falls back to running the binary directly when there is no
  `systemctl`, the user manager does not answer, or `herdr-app.service` is not
  loaded (the package used without this module). The unit's `ExecStart` calls
  upstream's wrapper (`pkgs.herdr-app.unwrapped`), so the launcher never runs
  inside the unit and needs no guard against recursion. An earlier version set
  `HERDR_APP_UNIT=1` in the unit and exec'd the binary when it saw it. When the
  window started first, its `herdr-core connect` started the server and the
  holder, which keep the environment of whatever started them (see Claude
  sessions inside herdr-core), so every pane inherited the variable and a bare
  `herdr-app` in a pane started a second window in the holder's cgroup.
- When the unit is active, the launcher reads the unit's `cgroup.procs` and
  looks for a process whose executable is named like `herdr-app` (upstream's
  `.herdr-app-wrapped`). If there is none, the window has gone while another
  process keeps the cgroup alive (see `ExitType=cgroup` below), and it runs
  `systemctl --user restart herdr-app.service` instead of focusing. If the
  cgroup cannot be read it assumes the window is there.
- `pkgs/herdr-app/linux-launcher-test.sh`, run by the
  `.#checks.x86_64-linux.herdr-app-launcher` flake check, runs the launcher
  with stub `systemctl`, `hyprctl`, binary, `/proc` and cgroup tree, and checks
  each branch: an argument, an unloaded unit, an inactive unit (also with an
  inherited `HERDR_APP_UNIT`), an active unit with its window, and an active
  unit whose window is gone.
- rofi drun uses upstream's `.desktop` file, whose `Exec=herdr-app` resolves to
  the launcher on `PATH`, so rofi, a terminal and a herdr pane all go through
  the unit.
- `herdr-app.service` (`modules/dev/herdr.nix`) runs in `herdr.slice`, a slice
  of its own beside `app.slice`, with `CPUWeight=1000` and `IOWeight=1000`
  (ten times the default of `app.slice`, where the agents run) and
  `MemoryLow=512M` on both the slice and the service. herdr-app used about
  150 MB of RSS when measured.
- `MemoryLow` is capped by every ancestor cgroup: `user.slice`,
  `user-1000.slice` and `user@1000.service` have none by default, which makes
  any `MemoryLow` in a user unit worth nothing. The module's `nixos` part adds
  `MemoryLow=512M` drop-ins to `user.slice`, `user-.slice` and
  `user@.service`. With `memory_recursiveprot` (systemd's default mount option)
  the protection flows down to the slice that claims it, `herdr.slice`.
  `user@.service` has `X-RestartIfChanged=false`, so the switch only reloads
  the unit files and applies the new value to the running cgroups.
- `OOMScoreAdjust=100`, not negative: systemd runs the user manager with
  `oom_score_adj` 100, and an unprivileged process cannot go below the lowest
  value root gave it. A negative value is silently replaced by 100 (checked
  with `systemd-run --user -p OOMScoreAdjust=-100`). 100 is still below the
  200 that herdr-core gives its holders, so the kernel OOM killer picks agents
  first.
- `Restart=on-failure` with `RestartSec=2`. Quitting the window (`window.close`
  quits on Linux) exits 0 and leaves the unit stopped. The unit has no
  `[Install]` section, so nothing starts it at login: the window stays manual,
  as before. `After` and `PartOf` `graphical-session.target` order it inside the
  session and stop it with the session.
- `ExitType=cgroup`: for `app.restart` and `app.update`, gpui's Linux platform
  spawns `/usr/bin/env bash -c` with a script that waits for the old process to
  exit and then starts the binary again (the binary logs "Restarting process,
  using app path"). With the default exit type systemd would stop the unit, and kill that
  restarter, as soon as the main process exits. With `cgroup` the unit stays
  active until the last process of its cgroup exits. The other side: a program
  a mod leaves running in the background keeps the unit active after the window
  quits or crashes, and `Restart=on-failure` does not fire until it exits. The
  launcher sees no window process in the cgroup and restarts the unit, as
  described above.
- `X-SwitchMethod=keep-old`: a Home Manager switch that changes the unit does
  not restart the window. The new binary is used the next time it starts.
- Environment: the unit inherits the user manager's environment, where
  Hyprland imports `WAYLAND_DISPLAY`, `XDG_CURRENT_DESKTOP` and
  `HYPRLAND_INSTANCE_SIGNATURE` at start (`modules/gui/linux/hyprland.nix`);
  `XDG_RUNTIME_DIR` and `DISPLAY` are already there. The launcher does not
  import the caller's environment: a pane's can be stale. `PATH` is set
  explicitly, in the order a login shell has it: `~/.local/bin`,
  `~/.cargo/bin`, `/run/wrappers/bin`, `~/.nix-profile/bin`,
  `/etc/profiles/per-user/<user>/bin`, the default profile and
  `/run/current-system/sw/bin`. Upstream's wrapper appends the packaged
  herdr-core last. The mods' `exec` calls (`git`, `python3`, `xdg-open`) and
  the herdr-core the app connects with come from this `PATH`.
- herdr-core runs its server and its holders in transient units of their own
  (`hc-serve-*`, `hc-hold-*` in `app.slice`, through `systemd-run`), so
  stopping `herdr-app.service` ends only the window and its `herdr-core
  connect` client. Terminals and agents keep running. Programs a mod starts
  run in `herdr-app.service`, with the window's priority.
- stderr and stdout go to the journal: `journalctl --user -u herdr-app`.

Moving a window started before this change into the unit: quit herdr-app
(terminals stay alive in the holder), then start it again from rofi or with
`herdr-app`. `systemctl --user status herdr-app` then lists the window's
process under `herdr.slice/herdr-app.service`, and `ps -o pid,cgroup -C .herdr-app-wrap`
shows no window left in an `hc-hold-*` unit.

### herdr-core on PATH (~/.local/bin shadow)

`~/.local/bin/herdr-core` is a manual symlink, outside this repo, to a
herdr-core 0.1.21 store path. `~/.local/bin` comes first on `PATH`, in shells
and in `herdr-app.service`, so it shadows the 0.1.23 that the Nix profile and
upstream's herdr-app wrapper provide. The running herdr-core server and holders
are 0.1.21, and the window connects with the 0.1.21 client that matches them.

Do not remove that link on its own. Remove it only together with a herdr-core
server restart chosen by the owner (`herdr-core server restart` from a plain
shell, which ends every terminal), because a newer `connect` client against the
older running server has not been tested.

On macOS upstream installs only `bin/herdr-app`, which Spotlight and the Dock
never see. `pkgs/herdr-app` adds `Applications/Herdr.app`, laid out like the
bundle upstream's `scripts/package` builds: the same `Info.plist` keys
(`dev.herdr.app`), `Herdr.icns` from the upstream source, LICENSE and
THIRD-PARTY-NOTICES. Home Manager's `copyApps` copies it to
`~/Applications/Home Manager Apps`, where Spotlight indexes it.

- The real binary (upstream's `.herdr-app-wrapped`) lives in
  `Contents/MacOS/herdr-app`, not upstream's `wrapProgram` script. macOS finds
  the bundle, and with it the name and icon, from the executable's own path.
  If upstream stops using `wrapProgram`, the `cp` fails the build.
- `Contents/MacOS/Herdr` (`pkgs/herdr-app/launcher.sh`) is the bundle
  executable. LaunchServices starts apps with launchd's minimal PATH, so it puts
  the Nix profiles first for the terminals and agents the app spawns. herdr-core
  goes last, as in upstream's wrapper, so a core the user installed wins.
  Without any core on PATH the app would `curl | sh` one.
- The launcher runs the binary next to itself, so the copy in `~/Applications`
  runs its own binary rather than the store one.
- `bin/herdr-app` execs the same launcher, so the CLI (`herdr-app ls`,
  `herdr-app status`) uses the bundled binary too.

The bundle is ad hoc signed only through the binary's own linker signature,
which is enough to run it locally.

## Mods and tools (herdr-app)

The herdr-app mods and helper scripts that are owned here live in
`modules/dev/herdr/mods/<name>/` and `modules/dev/herdr/tools/`. Each mod
folder and the `tools` folder are linked into `~/.config/herdr-app` with
`mkOutOfStoreSymlink`, so the links point at this checkout rather than at a
store copy. Edit the files in the repo and herdr-app picks them up without a
rebuild. Commit when the change is good.

herdr-app reloads a mod when a file in `~/.config/herdr-app/mods` changes, but
its watcher does not follow a linked folder: an edit behind the link is not
seen. Touching the link itself (`touch -h`) does trigger the reload. On Linux
the `herdr-mods-reload` user service watches the checkout with inotify and
touches the matching link after each write, so an edit reloads within about a
second. macOS has no such service yet: touch the link by hand there.

Retargeting a mod link to a different folder (changing where `mods/<name>`
points) did not make herdr-app 0.1.16 reload the mod on darwin. That is only
what was observed: the mod kept running its old files.

- A new mod folder needs a Home Manager switch to get its link. Edits to an
  existing mod do not.
- herdr-app writes `gpui-kit.d.ts`, `herdr.d.ts` and `jsconfig.json` into each
  mod folder on start, and Python writes `__pycache__` into `tools`. They land
  in the checkout and are ignored by `modules/dev/herdr/.gitignore`.
- herdr-app keeps the resolved path of a running mod. After a mod folder moves
  in the repo, the old path errors in `herdr-app status` until the layout block
  is given another mod and then its own again, which starts a fresh copy.
- `~/.config/herdr-app/CLAUDE.md` comes from
  `modules/dev/herdr/herdr-app-agents.md`. It tells agents working in
  herdr-app's folder which parts are links into this repo and to commit here,
  under this repo's [AGENTS.md](../AGENTS.md). herdr-app's own `AGENTS.md` next
  to it is rewritten on every start and cannot carry that.
- Mods that come with herdr-app and were never changed stay under herdr-app's
  own management in `~/.config/herdr-app/mods` and are not in this repo. A
  changed copy of one becomes a view of the `potb` mod (below), never a folder
  under the shipped name. herdr-app treats a folder under a shipped name as an
  edited copy: each start moves it to `<name>-edited` and restores its own,
  and the next Home Manager switch then fails because the link's place holds
  a plain folder.
- Every mod owned here is one mod, `mods/potb`, and it is an Effect UI mod
  (see "Effect UI mods" below, "One mod for every view" for why). Each former
  mod is a view in a subfolder: `sheet-side`, `sheet-tabs`, `menu`,
  `new-menu`, `peek`, `toast`, `ship-side`, `claude-usage` and `ai-spend`.
  The layout names the mod and the view: `"toast": "potb"` and
  `"terminal_menu": "potb"` at the layout root, and
  `"mod": "potb", "props": { "view": "sheet-tabs" }` in a block.
- The `potb` layout follows herdr-app 0.1.20's default layout (`main.json`,
  the "sheet" design) and swaps in the `potb` views.
  The `sheet-side` view is the sidebar, split over `view.js`, `chrome.js`
  (top and foot), `tree.js` with `tree-model.js` (the repo tree) and
  `popup-menu.js`: `view.js` picks the component from the block's `part`
  prop. The repo tree is described in "The repo tree" below.
  The sidebar has no search box, no "Spaces" title with its `+`, and no
  fold button: new tabs come from the tab bar, the repo headers and the
  new tab key, and the palette from its key. The `top` part draws nothing
  and only remembers the sidebar width. Its block (`sidebar-top`) stays
  only on macOS with the system titlebar off, where it keeps room for the
  traffic lights; elsewhere the tree hides it with `layout.hide` and shows
  it again when the window needs it (`topWanted` in `common.js`).
  The `sheet-tabs` view is the tab bar. It never shows the Changes panel
  button, whatever `workspace.panels` holds; Files follows that setting.
  Right-click opens the `menu` view,
  `+` opens the `new-menu` view, and unnamed tabs take the Claude session
  title from `tools/tab-titles.py` when the terminal title says nothing.
  Tab names come from one function, `tabLabel` in `sheet-side/common.js`:
  a named tab keeps its name; an unnamed one takes the terminal title when
  it tells something, else the session title, else the program name
  (`zsh`). The tab bar shares the session titles under the
  `potb.tab-titles` key, and the sidebar names its rows with the same
  function. A tab with several panes gets one sidebar row per pane, each
  named from its own title before falling back to the tab's name. Pane
  headers use the shipped `sheet-pane`, and the shipped `tabs` and `pane`
  assets stay with herdr-app. The `ship-side`, `claude-usage` and `ai-spend`
  views sit under the repo tree. Each of them says "stale" with an age in
  its header, and fades its rows, when its data is older than it should
  be: `ship-side` when the scan time in `prs.json` is over 10 minutes old,
  `claude-usage` and `ai-spend` when their last scan or fetch, failed or
  not, came back over 16 minutes ago (three missed 5-minute polls). The
  age counts from when the view got the result, so it also shows a view
  that stopped running its Commands while its clock still ticks
  (`stale.js` holds the label). `tools/scan-usage.py` reuses its cached
  answer for 4 minutes, and `tools/scan-ship.py` its rulesets for a day,
  each only when the cache time is not in the future:
  after the system clock steps back (NTP correcting a fast clock on
  resume), a cache written before the step would otherwise count as fresh
  until the clock caught up, and the view would show old numbers with no
  stale label. For the same reason the helpers of `stale.js` measure the
  distance between the two times, not the age: `due`, which `ship-side`
  uses to schedule its scans, and `isStale` and `staleLabel` count a time
  further in the future than the limit as due or stale, where comparing
  the age alone stopped the scans and hid the label until the clock passed
  the old time again. A stale time in the future gets the label without
  an age, since its age is unknown. `claude-usage` shows every Claude
  account on the machine: the default one (`~/.claude.json`) and each
  `~/.claude-*` folder holding a `.claude.json`, which `scan-usage.py` asks
  in parallel with `CLAUDE_CONFIG_DIR` set to that folder. Each account is
  named by its e-mail address, read at run time so no
  address lands in the repo, and keeps its own cache in
  `data/usage/usage-<folder>.json`. A limit takes one line (label, bar,
  percent, time to reset) to keep the block short with three accounts.
  `toast` is the toast, `peek` the bar over
  a peeked sub-agent or terminal address, `menu` the terminal right-click
  menu and `new-menu` the new tab and space picker.
- State that herdr-app writes (`data/`, `shared.json` apart from its `layout`
  key, `view.json`,
  `window.json`, `windows.json`, `seen.json`, `installed.json`, `telemetry/`,
  `frame/`, `update-notes*`, the `layouts/.state` folder) stays out of the
  repo, and so does `programs.json`. The settings, keys, layout and theme
  that are owned here are covered in "Settings, keys, layouts and themes"
  below.
- After `herdr-app check ~/.config/herdr-app/mods/<name>`, also look at the
  mod in the app. `herdr-app status` lists reload errors.

### The repo tree (sheet-side)

The sidebar works on one model: one space per git repo that runs an agent.

- A repo is identified by its git common dir on its machine
  (`git rev-parse --git-common-dir`), so a main checkout and all of its
  worktrees are the same repo. Its name is `owner/repo` from the `origin`
  remote, or the base name of the main worktree when there is no usable
  origin. A repo with no usable origin whose folder is called `home` is named
  after the full path of its main worktree instead, so it never takes the
  name of the `home` space below, which is found by name.
  `potb/repo/repo.js` resolves a folder to a repo (`resolve`) and
  keeps nothing itself: callers hold the cache, keyed by machine and folder.
- Worktrees of a repo are tabs inside that repo's space, not spaces of their
  own.
- A space called `home` always exists on this machine, for anything outside
  a repo. The tree shows it without a name.
- A repo space exists for agents. `standingRepo` in `repo.js` gives the
  repo a space stands for, and `owns` says a space owns a repo when that is
  the one. A space other than `home` stands for the repo of its own folder
  when that folder is in a repo; only when it is not (or is not resolved
  yet) does the repo of its first terminal count. The space stands for that
  repo when it is named after the repo (a name someone gave it, as `route`
  does) or holds an agent whose folder is in the repo, and for none
  otherwise. A `cd` of its first terminal never changes the repo of a space
  opened in a repo, and an agent launched in another repo from one of its
  shells does not make it stand for that other repo. A space opened
  elsewhere, such as one in `~/Downloads`, whose shell later goes into a
  repo, does not own that repo.
- `route` in `repo.js` turns a folder into the tab or space to open. A
  folder in a repo with an owner gets `tab.new` in that space. A folder in a
  repo with no owner gets `space.new` named after the repo only when an
  agent is launched (the target has an `argv`). A plain shell there is
  treated like a folder outside any repo: on this machine it gets a tab in
  `home` (or a new `home`); on a remote machine it gets a tab in a space of
  that machine that owns no repo, the active one first, and an unnamed
  `space.new` only when there is none.
- A tab that already exists moves only when an agent is launched in it
  ("Moving a new agent's tab" below). A shell's `cd` never moves anything,
  so a shell can sit in a space of another repo, and two herdr spaces can
  still hold the same repo.

The rules, in the owner's words: a shell opened in the config space shows
under config; after a `cd` into another repo it still shows under config;
once an agent is launched in it, its tab moves to that other repo's space.

The tree follows spaces, never the live folder of a terminal. The `tree`
part of `sheet-side` (`tree.js`, with the pure grouping in `tree-model.js`)
is one list:

- Every tab gives one row, its lead: each agent in it with its status, how
  long it has been in that status, its pin and its helpers, or its shell
  when it has no agent. Clicking a row runs `space.select` for its space and
  `pane.focus` for its pane.
- Each row goes under the group of the space that holds its tab, whatever
  folder its terminals `cd` into, and an agent that changes folder after
  its launch stays there too. `repoOfSpace` in `tree-model.js` gives the
  repo a space stands for (`standingRepo`, above), so a repo space keeps
  its header when its first or only terminal leaves the repo. Each space
  folder is resolved for this, next to the folders of the panes.
- A space with a repo puts its rows under that repo's header. Two spaces
  that stand for the same repo merge under one header. Within a header, a
  row whose own folder is in a worktree of that same repo sits under a
  sub-header with the worktree's branch; any other row (main checkout,
  another repo, no repo, not resolved yet) sits directly under the header.
  Headers come in the order of their first tab. A repo that no space
  stands for has no header, even when a terminal went into it.
- A space with no repo, other than `home`, gets a header named after it,
  such as one opened in `~/Downloads` or a space opened in a worktree of a
  repo it does not own. That header is owned by its space. Only the rows of
  `home` have no header and come last. On a remote machine the same rules
  hold, except that rows of a space with no repo stay with that machine's
  unnamed rows.
- A click on a header folds or unfolds it and selects nothing: a row
  click selects its space. On an owned header the click is a press and
  release without a drag (`DragEnd` with the header's `fold` key).
- A header is owned by its space (the first one when two merge). That
  space gives the header its colour or letter mark, its drag to reorder
  (`space.move`, within one machine), and its right-click space menu.
- Every herdr space that owns no header, other than `home`, gets a slim
  line of its own at the end of its machine section, after the home rows:
  the second space of a merged repo header, a space on a remote machine
  with no repo, and a space with no terminal at all. The
  line carries what the old Spaces list offered: its mark and name, a click
  that selects it, a drag to reorder it and the right-click space menu
  (rename, close).
- A header shows the ahead and behind counts of its main checkout, a
  worktree sub-header those of the worktree. `+` on a header opens a tab
  in the header's space: at the repo's main checkout on a repo header,
  whatever folder its first row happens to be in, and at the folder of its
  first row on the header of a space with no repo. It never creates a
  space. Every header has a space, and `routeStepsOf` opens nothing for a
  key with none, such as the home rows, which have no header. Folding a
  header is kept in `localStorage` (`tree.folded`), next to the folded
  machines, the folded helpers, pins waiting to be written and the status
  times.
- Pinned agents leave their repo for a "Pinned" group at the top.
- The tree is always split into machine sections, "This computer" first,
  then every machine `hc machine ls` knows, even one with no space. Each
  section header has its `+` (the `new-menu` view on that machine), folds
  on click, opens the machines settings on right-click, and carries the
  reconnect and login hints of the former Spaces list. Headers and rows of
  a section sit one indent step in. Every line of the tree (machine,
  pinned, repo and space headers, worktrees, agents, shells, helpers,
  status lines) is built on `lineBox` in `tree.js`: 30 px high, left padding from its depth
  (`indentOf`, 14 px a step), a 15 px `lead`
  slot for its icon or mark so labels line up, and 20 px `action` buttons
  for `+`, folds and pins. Text sizes are those of the lines before the
  unification: rows and repo headers inherit 13 px, the machine header is
  an 11 px dim label, worktree, Pinned and "Add machine" lines 11.5 px. Helpers sit one step under their agent.
  Outside rail mode, tree guides join each line to its parent: `guided`
  computes, for every depth level of a line, a `├`, `└`, `│` or nothing
  from the lines below it, and `guideMarks` draws them as absolute 1.5 px
  borders in the line's own box. A vertical starts 10 px above the box so
  it reaches the parent's icon across the 4 px header margins, which keeps
  the lines continuous. An "Add machine" line ends the list
  and opens the `machine-add` dialog. This replaces the machine picker that
  sat in the sidebar foot, which now only holds the settings button.
- In rail mode each header is a mark and each row an icon.

Resolving folders. Each place (machine and folder of a tab's lead pane, of
each space's first terminal and of each space's own folder) is resolved
once with `resolve` plus
`git rev-list --left-right --count HEAD...@{upstream}`, six at a time. A
place is resolved again only when something says it changed: a write under
a local repo's common dir (`watchFolder`), a pane in that repo that stops
working, or its machine's layout coming back. There is no periodic recheck.
A failed resolve (a machine that does not answer) is not cached, and is
retried when that machine comes back. A row whose folder, or whose space's
first terminal or own folder, is not resolved yet stays hidden for up to
1.5 s and then shows under its space's header, so new
tabs do not flash under the wrong header; the 250 ms reveal tick runs only
while such a row exists.

The space `home` is kept by a 1 s tick: when this machine's layout is ready
and it has no `home` space (other spaces do not count), the tree runs
`space.new { name: "home", folder, focus: false }`, at most every 5 s. The
folder is `Herdr.home`, read at start: without it herdr opens the new space
in the focused pane's folder, and the home shell then lands under whatever
repo that pane is in. Until the folder is known the tick waits.

#### Moving a new agent's tab

herdr has no command that moves a tab to another space, but a terminal can
be parked (`terminal.park`: its pane goes, it keeps running) and kept again
(`terminal.keep {place: "tab"}`: it gets a new tab in the shown space). A
probe on this machine showed that park, `space.select` and keep move a live
terminal into a new tab of the selected space, and that parking the last
tab of a space closes that space. The tree uses this to move the tab of a
newly launched agent into the space of its repo. The pure part is
`potb/repo/gather.js`; the tree (`tree.js`, `gatherStep`) runs it, in the
live copy only. It works the same on every machine: a move never leaves
the machine of the agent. A probe on a simulated remote machine (a
container added with `hc machine add --via 'docker exec -i <name> sh -c'`)
showed park and keep behave there as they do here, and a fake agent there
(a program that writes the OSC 7501 report `app=claude-code:state=idle`)
launched in a space of another repo was moved into a new repo space on
that machine, and a second one joined it.

- The trigger. The tree compares the current state with a snapshot of the
  agents it has seen, taken at the last quiet moment: this machine's layout
  ready, every local place resolved, no resolve running and no move in
  flight. An agent whose folder is not resolved yet (a slow or
  disconnected machine) is left out of the snapshot and looked at again
  later, so it never holds back the moves of other agents. The first snapshot after a mount only records, so a reload moves
  nothing. It waits until the agents, panes and terminals have all arrived
  once: taken before the agent list loaded, it recorded no agent, and every
  agent already running then looked new and had its tab moved (a long
  running session moved out of its space after a reload is how this
  showed). A new agent (an address absent from the snapshot) is the only
  trigger. Its repo is the repo of its pane's folder at that moment. Its
  tab stays where it is when it is outside any repo, when its own space
  owns that repo (`owns`, so an agent launched in the repo of its space or
  in a worktree of it stays), or when the tab has more than one pane.
  Otherwise the tab moves to the space of the same machine that owns the
  repo (`ownerOf`). When none owns it, the tree first runs `space.new
  {name: repo name, folder: main checkout, machine, focus: false}` (no
  `machine` on this one) and waits for a new space of that name on that
  machine. Typing `claude`
  in a `home` shell inside a repo, or in a shell of the config space that
  went into another repo, are the usual cases.
- Nothing else moves. A shell's `cd` never moves anything, an agent that
  changes folder after its launch stays, a repo that gains a space pulls no
  other tab into it, and other tabs in the same repo stay where they are.
- Only single-pane tabs move: tabs with several panes or with a mod pane
  stay where they are, since park and keep would lose their layout.
- The move, one at a time (`move` in the tree model):
  1. Snapshot the focus, journal the terminals in `localStorage`
     (`tree.moves`) and run `terminal.park` for each. When parking would
     empty `home`, `tab.new {space: home, focus: false}` runs first, so
     `home` never closes.
  2. Once no pane holds them, `space.select` the target and
     `terminal.keep {terminal, place: "tab"}` each one. keep goes to the
     shown space, which is why only one move is in flight.
  3. Once each lands in the target, rename the tabs that had a name
     (`tab.rename`), close the first shell of a space the move created
     when it is idle and holds no agent (`tab.close`), and restore the
     focus: follow the terminal when it was focused, else go back to the
     space and pane that were focused. Pins and session titles follow the
     terminal address, so they need nothing.
- Failures. Each phase waits 3 s (`GpuiCommand.after`, `MoveExpired`). A
  seed space that never shows, or a park that never shows, ends the move
  with nothing moved. A keep that does not land in the target is parked and
  kept again once; after that, or when the target is gone, the terminals
  still without a pane are kept in their own space, or in `home` (on
  another machine, in the first space of that machine). At start
  and on every 15 s poll, each journaled terminal that is still running
  without a pane is kept again (in its target, its first space, or `home`
  or the first space of its machine),
  and the journal is emptied. A move that ends on a timeout skips the
  recovery a poll asked for during the move: the fallback's own keeps are
  still in flight, and recovering now would keep the same terminals twice.
  The next poll retries them. A move adds and clears only its own
  terminals in the journal, so an entry an earlier fallback left stays
  there until a recovery runs, even when a new move starts first.
- Limits. `plan` and the header `+` do not read the move in flight. They
  read the spaces, though, and the repo space exists as soon as herdr has
  run the move's `space.new`, seed shell included, so an agent launched
  from the menu after that joins it. Only the few milliseconds between the
  tree deciding a move and herdr running its `space.new` could still yield
  a second space. `gather-race.test.mjs` starts a second agent while the
  first one moves and checks that both land in one space, and
  `entry.test.mjs` checks that `plan` joins a space a move has just made. herdr has no `terminal.keep {space}` or `tab.move
  {space}`, which forces the `space.select` flash during a move.

### New tabs (entry points)

Every way to open a tab goes through `plan` in `potb/new-menu/entry.js`,
which turns a wish (a machine, a folder, a space, a tab, an agent's name and
argv) into the `tab.new` or `space.new` that `route` picks:

- `ctrl-shift-t` on Linux and `cmd-t` on macOS are bound to
  `potb.new-tab` in the `layout:potb` section of `keys.json` and
  `keys.darwin.json`, and to plain `tab.new` in `global`. A
  `<mod>.<command>` reaches only shown copies of the mod, so in a shipped
  layout (Herdr, Herdr 98, Terminals), which has no `potb` block, the key
  would do nothing; there it opens a plain tab. Change both files together.
- `potb.new-tab` arrives through `nextCommand()`: `sheet-tabs/commands.js`
  turns it into a stream (`newTabStream`), and the `sheet-tabs` view, as a
  Subscription, sends itself `NewTab`. It plans from the focused pane's
  folder, or the first terminal of the focused space when that pane has no
  folder (a mod pane). While one plan runs, another press is ignored:
  both would read the spaces before the first `space.new` lands and open
  two spaces for one repo.
- The `new-menu` view (`+` in the tab bar and on a machine section) plans
  with the chosen machine, agent and, when opened for one, folder or space.
- "New tab" in a tab's right-click menu plans from that tab's folder, so a
  tab of another repo that sits in the space opens in its own repo's space.
  "New space" in the default menu stays a bare `space.new`: it has no
  folder to route.

`plan` reads spaces, panes and focus, then resolves the target folder, the
first terminal of every non-home space on the target's machine and the
folder of every agent in those spaces (for `owns`), four at a time. Spaces
of other machines cannot own the target, so they are not resolved and a
slow remote never delays a local tab. It resolves fresh each time and does
not use the tree's cache. When the target itself fails to resolve, it opens
a plain tab (`fallbackSteps`). When an agent's target resolves to a repo
with no owner while a space that might own it failed to resolve, it also
opens a plain tab, in the target folder, rather than a new space: a second
space for the repo is not wanted. A shell never creates a repo space, so
this check applies only when the wish has an `argv`. A failed space might own
the repo when it is named after the repo, as `route` names repo spaces, or
when its folder is inside the repo's main checkout or the target's worktree.
Any other failed space, such as one left on a deleted folder, is ignored, so
it cannot turn off repo routing while it stays open. The plain tab of the
tab bar and the tab menu keeps the space the menu was opened on.
In the tab bar and the tab menu, a plan that fails as a whole opens a
plain tab as well, so the in-flight guard is always released.

The tree replaced the Spaces and Agents blocks. Its block has new props
(`part: "tree"`), so its `localStorage` (folds, pins, status times) started
fresh once. `sheet-side/space-list.js` now only re-exports `initial` and
`paint` from `tree.js` for `space-colors.test.mjs`.

### Settings, keys, layouts and themes (herdr-app)

The herdr-app configuration in `~/.config/herdr-app` is declared in
`modules/dev/herdr.nix` and applied on charon and kerberos. Each file gets the
mechanism that survives the way herdr-app treats it, read from herdr-app's
source (`src/settings.rs`, `src/keys.rs`, `src/mods.rs`, `src/persist.rs`).

| File | How | Why |
|------|-----|-----|
| `settings.json` | `jq` merge at activation (`home.activation.herdrAppSettings`) | herdr-app rewrites it (zoom keys, Settings window, welcome screen) |
| `shared.json`, `layout` key only | `jq` merge at activation, same script | herdr-app keeps its runtime state there; the active layout (`potb`) is the one key declared |
| `keys.json` | link to `modules/dev/herdr/app/keys.json`, or `keys.darwin.json` on macOS | only read, rewritten only when missing or byte-identical to a shipped default |
| `layouts/potb.json` | link to `modules/dev/herdr/app/layouts/potb.json` | personal layout, herdr-app never writes it |
| `themes/catppuccin-latte.json` | link to `modules/dev/herdr/app/themes/catppuccin-latte.json` | personal theme, herdr-app never writes it |

The links use `mkOutOfStoreSymlink` into this checkout, like the mods, so an
edit through `~/.config/herdr-app` lands in the repo and herdr-app reloads it
live. A store link would be read-only: herdr-app writes through links
(`persist::write_atomic` resolves them first), so any write would fail.

**settings.json.** herdr-app writes this file itself, so it is never a link.
The module declares the keys in `appSettings` (`font`, `font_size`,
`font_ligatures`, `ui_font`, `theme`) and activation deep-merges them over the
existing file with `jq '. * $declared'`. Keys not declared, `zoom` included,
stay herdr-app's: the zoom keys change `zoom`, and pinning it would reset the
zoom on every switch. The file is rewritten only when the merge changes it.
On kerberos `appSettings` also carries `option_as_alt = "left"` (see the
keyboard section of [kerberos.md](kerberos.md#keyboard)). This is the only
merge of `settings.json`: the keyboard module no longer has its own.

The fonts are installed by the repo on both hosts: FiraCode Nerd Font
(`nerd-fonts.fira-code`) and Inter (`inter`) come from `shared/fonts.nix`
through Stylix (`modules/gui/theme.nix`), which puts them in `fonts.packages`.

**keys.json.** The charon file is herdr-app's Linux default without the
space bindings (`space.*`, `alt-<digit>`, `shift-f2`), the sidebar toggle
(`ctrl-shift-b`) and the mod picker (`ctrl-shift-k`). On macOS herdr-app ships
another default, `defaults/keys.macos.json`, built on `cmd` (copy is `cmd-c`,
new tab `cmd-t`). Linking the charon file there would replace those with
`ctrl-shift-*` keys, so kerberos gets `keys.darwin.json`: the macOS default
with the same actions removed (`space.*`, `layout.toggle:sidebar`,
`mod.open:picker`). A change to one platform's keys does not follow to the
other: edit both files when it should. Both files also add a
`layout:potb` section that binds the new tab key (`ctrl-shift-t`, `cmd-t`)
to `potb.new-tab` while the `potb` layout shows, and keep `tab.new` on it in
`global` for the other layouts (see "New tabs" above).
`dispatch.test.mjs` checks that every `potb.*` binding sits in such a
layout section and has a plain command under `global`.

**Shipped layouts and themes are not declared.** `layouts/main.json`,
`terminals.json`, `win98.json`, `win98.svg` and `themes/atom-one-dark.json`,
`win98.json` were byte-identical to the copies herdr-app ships. herdr-app
writes its shipped layouts on every start, and when one differs from what it
last installed it renames the file to `<name>-edited.json`. A link there would
be renamed away and the next switch would fail on the plain file in its place.
Customise one by cloning it under another name, as `potb.json` is.

**Bringing a change made in the app back to the repo.** For a linked file
nothing is needed: the edit is already in the working tree, so review it and
commit. For `settings.json`, a value changed in the Settings window lasts only
until the next switch if its key is declared: copy it into `appSettings` in
`modules/dev/herdr.nix`. A new key worth keeping goes there too. Compare with
`jq -S . ~/.config/herdr-app/settings.json`. A new layout or theme goes in
`modules/dev/herdr/app/` with a `home.file` link next to the others, then a
switch. On that switch Home Manager moves the plain file it replaces to
`<name>.backup` (`backupFileExtension`); the first switch with this module did
the same for `keys.json`, `potb.json` and `catppuccin-latte.json` on charon.

### Credentials

Mods and tools never hold credentials in the repo. Fixed keys are encrypted
with sops in `secrets/*.yaml` for the age keys of charon and kerberos (both
listed in `.sops.yaml`). `modules/dev/herdr-secrets.nix`, part of the `dev` set
that both hosts select, declares them as Home Manager sops-nix secrets. At
login (a systemd user service on charon, a launchd agent on the Mac) and at
each switch, sops-nix decrypts them with `~/.config/sops/age/keys.txt` into its
runtime directory and links each one to the path the tool already reads:

| Secret | sops file and key | Path under `~/.config/herdr-app/data/` | Read by |
|---|---|---|---|
| `linear-key` | `secrets/herdr.yaml`, `linear-key` | `linear/key` | `tools/scan-ship.py` |
| `herdr-ship-repo` | `secrets/private.yaml`, `ship-repo` | `ship-repo.json` | `tools/scan-ship.py` |
| `ai-spend-openrouter-key` | `secrets/herdr.yaml`, `openrouter-key` | `ai-spend/openrouter.key` | `tools/ai-spend.mjs` |
| `ai-spend-vercel-key` | `secrets/herdr.yaml`, `vercel-ai-key` | `ai-spend/vercel.key` | `tools/ai-spend.mjs`, OpenCode |

The links and the decrypted files belong to `potb`, since the Home Manager
module runs as the user. The two ai-spend keys have mode `0600`, which is what
`ai-spend.mjs` sets on them anyway.

The `claude` and `opencode` commands are wrappers that read the Vercel key into
`AI_GATEWAY_API_KEY` when it is not already set, then start the agent. The
agents, and the hooks and tools they run, reach the AI Gateway without a key
file of their own, and the key stays out of the shell environment. The wrappers
also set, as defaults the caller can override, the variables of
`modules/agents/agent-env.json`, a JSON object of names and values kept under
git-crypt because the names point at private work.

Mods and tools do not name the owner's work either. The repository the ship
board watches comes from `ship-repo.json`
(`{"repo": "<owner>/<name>", "dir": "<local clone>"}`). Without it
`scan-ship.py` prints `{"ok": false, ...}`. See the Private data section of
[meeting-notes.md](meeting-notes.md) to edit it.

**Files placed by hand.** Before this module, `openrouter.key` and `vercel.key`
were plain files on charon. sops-nix replaces a regular file at a secret's path
with its link (`createSymlink` in `sops-install-secrets` removes whatever is
there), so the first switch needs no manual step. The values in sops are byte
for byte the ones those files held, so nothing is lost. To keep a copy anyway,
move the files aside before the switch.

To add a secret, run `sops set secrets/herdr.yaml '["<key>"]' "$(jq -Rs . < <file>)"`
so the value never reaches the terminal, then add a matching entry in
`modules/dev/herdr-secrets.nix`. Check it with
`sops -d --extract '["<key>"]' secrets/herdr.yaml | cmp -s - <file>`.

**vercel CLI.** `ai-spend.mjs` takes the newest `vercel` from fnm's Node
versions, then the first one on `PATH`. nixpkgs has no Vercel CLI, so
`modules/dev/vercel.nix` builds the `vercel` npm package with `buildNpmPackage`
from the lockfile in `modules/dev/vercel/`, and both hosts get it in
`/etc/profiles/per-user/potb/bin`, which is on herdr-app's `PATH`. Its `bin`
entries link straight to `dist/vc.js`, because `ai-spend.mjs` resolves the path
with `realpathSync` and runs it with its own `node`: a shell wrapper would not
load. Install scripts are skipped (`--ignore-scripts`): the only binary that
runs comes prebuilt in the platform's `@vercel/vc-native-*` package. To update, change the version in
`modules/dev/vercel/package.json` and in `vercel.nix`, run
`npm install --package-lock-only --ignore-scripts` there, and replace
`npmDepsHash` with the hash the build reports. Without any `vercel`, the mod
shows "vercel CLI missing".

Since 68, `dist/vc.js` is a launcher that runs the prebuilt binary of the
platform's `@vercel/vc-native-*` package. On NixOS that binary loads through
`programs.nix-ld`. The JavaScript CLI, `@vercel/cli-support`, and its whole
dependency tree are only installed on platforms without a native binary, so
they are absent from both hosts, but they stay in the lockfile and Dependabot
reports them. The `overrides` in `package.json` lift those dependencies to the
newest release of the major each parent declares, for `tar`, `path-to-regexp`,
`minimatch`, `zod`, `smol-toml`, `js-yaml` and `ajv`. `tar` stays on 7: tar 8
breaks the stream `extract` that `@vercel/fun` uses. Keying an override by
major (`tar@7`) keeps a parent on another major out of its reach. `undici` is
the one override that crosses a major, from 5 to 6, and only under
`@vercel/cli-support` and `@vercel/node`, which pin 5.x copies:
`@vercel/node` uses only `request` and `Headers`, which undici 6 still
exports, `@vercel/cli-support` bundles its own copy and never loads it, and
the change drops the `@fastify/busboy` that only undici 5 pulls in. `npm
audit` still reports the advisories that only tar 8, minimatch 11 and glob 14
fix, since moving to those majors would break their parents. On a version bump, check each
override against the new lockfile and drop the ones the release has caught up
with.

**Sign-ins that stay interactive.** Session tokens that a tool gets by signing
in are state, not configuration, and stay out of Nix. On a new machine, and on
the Mac today, run once:

- `gh auth login`, for the pull requests that `scan-ship.py` lists.
- `claude auth login`, for the `claude-usage` view (credentials go to the
  keychain on macOS).
- `vercel login`, for the spend figures of ai-spend: `vercel metrics` uses the
  CLI session, while the key above only reads the balance.

## Effect UI mods (effect-gpui)

### What it is

`modules/dev/herdr/effect-gpui` is a `Renderer.Host` plus a `Gpui` vocabulary
that lets a herdr-app mod be written as an Effect UI component on top of
herdr-app's gpui-kit runtime. Mods stay plain JavaScript. They are fully typed
by inference against `lib/effect-gpui.d.ts`, with no JSDoc, and they keep live
reload. Every mod owned here is written this way, and they are all views of
the one mod `potb`.

### One mod for every view

`modules/dev/herdr/mods/potb` holds every view owned here, one subfolder per
view (`sheet-side`, `sheet-tabs`, `menu`, `new-menu`, `peek`, `toast`,
`ship-side`, `claude-usage`, `ai-spend`) with its `.js` files and assets,
plus a single `main.js`, `mod.json`, `jsconfig.json` and the generated
`lib/`.

Why one mod: the `effect-gpui.js` bundle is about 3.4 MB. herdr-app runs a
mod's module code once per source version and shares it between the copies
of that mod, but every separate mod loads its own modules, and herdr refuses
imports outside the mod folder, so separate mods cannot share one `lib/`
either. Nine mods meant nine copies of the bundle loaded. As views of one mod,
the bundle loads once for every block, overlay, toast and menu.

`main.js` default-exports `Gpui.viewBy`, which picks the view from the props
at mount:

1. A string `props.view` names the view. Every layout block and every
   `openOverlay` call that targets `potb` passes one, next to its other props
   (`{ view: "sheet-side", part: "tree" }`,
   `{ view: "new-menu", machine }`). `sheet-side` then picks its own
   component from `part` and `menu`, as before.
2. Without a string `view`, props that have a `level` key are the toast:
   the layout root's `"toast": "potb"` gets
   `{ title, body, level, icon, action, timeout, overlay }`.
3. Without a string `view`, props with `tab: "pane"` and a `target` key are
   the terminal menu: the layout root's `"terminal_menu": "potb"` gets
   `{ tab: "pane", target: { pane, terminal }, overlay }`.
4. Anything else mounts a small placeholder that says no view matched. That
   is also what `herdr-app check` mounts, since it loads the mod with empty
   props.

The `focus` and `scroll` options of `viewBy` are the union of the handles of
every view, so handle names are unique across views: focus `sidebar-menu`
(sheet-side popup), `terminal-menu` (menu) and `new-menu` (new-menu), scroll
`tree` (sheet-side tree) and `tabs` (sheet-tabs). Asset paths name the view folder:
`h.svg.src("mods/potb/sheet-tabs/foot-left.svg")`, and the layout preview is
`mods/potb/sheet-tabs/preview.svg`.

herdr-app scopes `localStorage` by mod name and props. When the views moved
from their own mods into `potb`, their persisted state (folded machines and
groups, pending pins, the tab bar's panels and the like) started fresh once,
because the mod name changed and every block gained a `view` prop. Props must
stay stable per block from now on, or the block's stored state starts over
again. State kept in herdr's shared values (`setShared`) is not scoped by mod
and carried over.

### Writing a mod

A view imports everything from the one bundled file, one folder up:

```js
import { Clock, Command, Effect, Gpui, GpuiCommand, Herdr, HerdrState, Schema, Storage, Stream, Subscription, UiSchema } from "../lib/effect-gpui.js"
```

- `Gpui.component({ name, model, message }).make({ init, update, view, subscriptions })`
  declares the component. The model is a `Schema.Struct`, the messages a
  `UiSchema.TaggedEnum`. A component that takes props declares them with
  `props: Schema.Struct({...})`.
- A view file exports its component (`export { ClaudeUsage }`), and
  `potb/main.js` mounts it with `Gpui.viewBy(pick, options)`. A standalone
  mod would end with `export default Gpui.view(Component, options)`.
- `modules/dev/herdr/mods/potb/claude-usage/view.js` is the smallest full
  example, `potb/sheet-tabs` the largest. For Effect APIs, read the vendored Effect
  sources and docs instead of guessing: after `effect-gpui.dev` (below),
  `modules/dev/herdr/effect-gpui/.effect/src` holds the sources (`ui/` for
  the UI modules) and `modules/dev/herdr/effect-gpui/.effect-root` holds
  `LLMS.md`, `ai-docs/` and `.agents/AGENTS.md`. Both are links into the
  pinned `effect` flake input.

#### Elements and styles

The view builds elements with the tags `h.col`, `h.row`, `h.div`, `h.text`,
`h.svg`, `h.image`, `h.button` and `h.scrollbar`. The style methods
(`w_full()`, `px(16)`, `text_size(12)`, `bg(...)`) are derived from gpui-kit's
`NativeElement` type, so they are checked and completed. Any argument may be a
`Gpui.themed(...)` value.

- `h.svg.src(path)` and `h.image.src(path)` take a path relative to
  `~/.config/herdr-app`, such as `mods/potb/sheet-tabs/foot-left.svg` or a
  shipped mod's `mods/workspace-chrome/plus.svg`. An svg is tinted with `text_color`, an image is drawn as is.
- `h.button.key(name)` creates a gpui-kit `Button` named `name`. Without
  `.key` the button takes the element id.
- `h.scrollbar.vertical(name)` and `h.scrollbar.horizontal(name)` draw a bar
  for the scroll handle declared under `name` (see Handles and refs). Without
  either the scrollbar is looked up by its id.
- Ids. gpui-kit needs an id on any element that listens to events or tracks a
  handle. The library gives every element a generated id (`e<n>`) from the
  node's position in the tree. That id changes when siblings are added or
  removed, so set `.id("name")` explicitly on every element that listens, is
  measured, or must keep hover and press state across renders. Rows of a
  list take a stable key from the data, such as `.id(`sp-${space.id}`)`, not
  the index.

#### Events

Events are wired with `.on(name, handler, options)`. The handler gets a plain
copy of the payload and returns a message, or `undefined` to send none.

| Event | Payload |
|---|---|
| `click` | `{ click_count, modifiers }` |
| `mouse_down_left`, `_right`, `_middle`, `mouse_up_left`, `_right`, `_middle` | `{ button, click_count, position, local_position, modifiers }` |
| `mouse_move`, `window_mouse_move` | `{ position, local_position, modifiers, pressed_button }` |
| `window_mouse_up` | the mouse payload |
| `hover` | `boolean` |
| `key_down`, `key_up` | `{ key, keystroke, key_char, is_held, modifiers }` |
| `scroll_wheel` | `{ delta, delta_lines, touch_phase, position, modifiers }` |
| `size_change` | `{ width, height }` |
| `drop` | `{ paths }` |

`window_mouse_move` and `window_mouse_up` are window-level listeners. That is
how a drag keeps tracking after the pointer leaves the row, and how a press is
cancelled by a release elsewhere.

`preventDefault` maps to gpui's `stop_propagation()`. `{ preventDefault: true }`
stops the event only when the handler returned a message, so a key the
handler ignores still reaches the app (a menu handles arrows, enter and
escape and lets every other key through). `{ preventDefault: "always" }`
stops it whatever the handler returns, for example a double click that must
not also select the row. Without the option the event propagates.

#### Handles and refs

A focus or scroll handle is declared by name in the view options and used
through a ref in the view:

```js
export default Gpui.view(Menu, { focus: ["menu"], scroll: ["rows"] })
```

- `.track_focus(Gpui.focusRef("menu"))` and
  `.track_scroll(Gpui.scrollRef("rows"))` attach the handle to an element.
  `h.scrollbar.vertical("rows")` draws its bar.
- `GpuiCommand.focus("menu")` and `GpuiCommand.scrollToItem("rows", index,
  "top" | "center")` act on the handle from `update`.
- The type checker enforces the declaration: a view that uses a ref whose
  name is missing from `focus` or `scroll` fails to typecheck with "declare
  these handles in the view options or provide these services".
- Handles are released when the view closes.

#### Render-time reads

herdr-app has no change events for its state (spaces, panes, terminals,
agents, machines, layout, window, settings, keys, updates, shared values).
It tracks what a view reads while it renders and re-renders the view when a
tracked value changes. That is why the selectors run inside the render:
`render()` first samples every registered read, and a read whose value changed
(compared structurally, or with the `equals` option) is delivered to the
component as a message from the library's own task, never from inside the
render call. `update` stays the only place that changes the model.

A mod subscribes through `HerdrState`:

```js
subscriptions: () => [
  HerdrState.spaces((spaces) => Message.Spaces({ spaces: spaces.map(pick) })),
  HerdrState.watch("tab-count", (host) => host.panes().length, (count) => Message.Count({ count }))
]
```

- `HerdrState.spaces`, `panes`, `terminals`, `agents`, `focused`, `machines`,
  `layout`, `layoutOptions`, `window`, `settings`, `keys`, `updates` and
  `props` watch one host read. `HerdrState.shared(key, toMsg)` watches a
  shared value and `HerdrState.watch(name, read, toMsg, { equals })` any
  custom read.
- Project the read to the small data the mod uses. `equals` defaults to
  structural equality on plain data, so a projection means changes to fields
  the mod ignores send no message and cause no re-render.
- The first sample is delivered when the watch starts.
- There is no fallback poll. `HerdrState.watch` has no timer behind it, and a
  state change reaches the mod only through the reads herdr tracks during
  render. If a read ever stops driving updates, that is a bug to report, not
  something to cover with a `Stream.tick`.
- A changed read is offered to a Queue behind `Stream.callback`, and the
  Queue hands it to the subscription fiber through the Effect scheduler of the
  mount. Every view mounts with its own scheduler (`src/scheduler.ts`) whose
  tick is a microtask, except after a long run of ticks (see Frozen
  intrinsics). Effect UI runs every fiber of a mounted tree (Commands,
  Subscriptions, Layer builds) on one dispatcher: its `onScheduler`
  (`ui/internal/runtime.ts`) wraps the mount's scheduler and caches the first
  `makeDispatcher()` it gets. A dispatcher stays marked as running until its
  pending tick fires, so a single tick that never fires freezes every fiber
  of that tree for good; only the mount fiber itself, started with
  `Effect.runFork(program, { scheduler })`, has a dispatcher of its own. herdr
  has no `setImmediate` or `MessageChannel`, so Effect's default scheduler
  would put every tick on `setTimeout`, which is the gpui timer shim below.
  `effect-gpui/test/scheduler.test.mjs` loses a zero-delay gpui timer and
  checks that later reads still arrive.
- Timers that are part of what a mod does are fine, as plain Subscriptions.
  `HerdrState.every(name, interval, message, { whenVisible })` is the tick for
  them: it drops the first tick, skips ticks while the window is hidden with
  `whenVisible: true`, and never ticks in a check.
  `HerdrState.folder(name, path, toMsg)` delivers the paths that change in a
  folder.
- The list that `subscriptions` returns is read again after every model
  change and diffed by name. It may hold `false`, `null` or `undefined`, so
  `model.live && Subscription.make(name, stream)` gates a subscription on the
  model: a name that appears is started, a name that disappears is stopped,
  and a name that stays keeps running across model changes without a restart.
  `effect-gpui/test/subscription.test.mjs` covers this.

#### Commands and side effects

Views never run side effects. A view is a pure function of the model: it
reads nothing from the host, writes nothing, does not call `Date.now()` and
starts no work. Reads go through subscriptions, and every write goes through
a Command returned from `init` or `update`.

- `Command.make` wraps an Effect that returns a message, as `ScanUsage` does
  with `Herdr.exec`. `Herdr.home`, `Herdr.exec`, `Herdr.readTextFile` and the
  other `Herdr` effects need the gpui-kit host, which `Gpui.view` provides.
- The host Commands are in `GpuiCommand`: `run(name, args)` calls a herdr
  command such as `layout.resize`, `closeOverlay(id)`, `openOverlay(spec)`,
  `notify(notification)`, `setShared(key, value)`, `setAgentOrder(addresses)`,
  `focus(name)`, `scrollToItem(name, index, strategy)`, `copy(text)`,
  `openUrl(url)`, `after(duration, message)` and `sequence(...steps)`.
- Order. When one Command must finish before the next starts, spell it out
  with `GpuiCommand.sequence`. A menu closes its overlay first and then runs
  the chosen command:
  `GpuiCommand.sequence(GpuiCommand.closeOverlay(id), GpuiCommand.run(command, args))`.
  A mod that returns the two Commands separately does not state the order.
- A host Command logs its own failure and returns no message. Use
  `Command.make` when the mod must react to a failure.
- `GpuiCommand.after(0, message)` defers work to a later turn. The `toast`
  view closes its overlay from a zero-delay `after` and not from `init` itself.
- A time stamp comes from `Clock` inside a Command, never from `Date.now()`
  in a handler or view. A wheel handler that needs the time returns a Command
  that reads `Clock` and answers with a message carrying the time.

#### Storage and inertness

`Storage.get(key, schema)`, `Storage.set(key, schema, value)` and
`Storage.remove(key)` are the store operations on the mod's persistent store
(`localStorage` in the mod runtime). `Storage.get` returns an `Option` of the
decoded value. Reads never fail: a missing key, malformed JSON and JSON of the
wrong shape are all `Option.none`. Run them inside a Command or `init`, never
in the view. `Storage.prune(entries, keep)` does no I/O: it filters a record
in memory, keeping the entries for which `keep(value, key)` is true, and is
safe anywhere.

`herdr-app check` loads the mod for real, so work with an effect outside the
mod must be inert while `host.checking()` is true. `Storage.set` and
`Storage.remove` skip the write, and `HerdrState.every` never ticks. A mod
that runs a program from `init` still runs it (`the child runs for real` in
the log), so keep such work cheap and safe.

#### Props

A component gets its props from, in order: the `props` option of
`Gpui.view`, the props herdr passes to `init`, and `herdr.props()` (the
layout block's `props`, and the `{ terminal, overlay }` of an overlay opened
with `openOverlay`). Declare them in the component with a `props` Schema and
read them in `init` and `view`.

#### Several components in one mod

`Gpui.viewBy(pick, options)` picks the component from the props at mount.
`potb/main.js` picks a view this way (see "One mod for every view"), and the
`sheet-side` view adds a second level: `sheetSide` in `sheet-side/view.js`
returns `PopupMenu` when `props.menu` is set and otherwise `Top`, `Foot`,
`Tree` from `props.part`. The `focus` and `scroll`
options are the union of what every picked component needs, and the type
checker rejects a `pick` whose components use a handle missing from them.

#### Typed view helpers

A function that builds part of a view is made with `Gpui.helper`, so it is
typed and carries the right requirements:

```js
const chip = Gpui.helper((h) => (text = "", color = tone.muted) =>
  h.div.px(6).rounded(4).bg(color).children(text))
```

- With a message schema, `Gpui.helper(Message, (h) => ...)`, the tags can
  listen with `.on(...)` and return that message.
- Parameters need defaults (`text = ""`) because strict `checkJs` rejects an
  untyped JavaScript parameter, and the default also gives the type.
- JavaScript has no `as const`. For a literal type, decode it, for instance
  `Schema.decodeUnknownSync(Schema.TemplateLiteral(["#", Schema.String]))` for
  a hex color.
- Keep helpers pure. Do not read the theme in one: pass `Gpui.themed(...)`.

#### Theme

`Gpui.themed((t) => t.muted)` gives a deferred theme value. The view runs
once per model change, not once per theme change, so a color read at that
point would go stale when the theme changes. A themed value is resolved when
the tree is replayed into gpui-kit, in `render()`. `Gpui.mix(from, to,
weight)` blends two colors inside a `themed` callback.

#### Multi-file views

Each view folder holds a `view.js` that exports its component, and may split
into more `.js` files beside it, each importing `../lib/effect-gpui.js`.
`sheet-side` and `sheet-tabs` do. herdr resolves `../` imports as long as
they stay inside the mod folder. `potb/jsconfig.json` lists
`"include": ["main.js", "*/*.js"]` with `"exclude": ["lib"]`, so every view
file is checked while the generated `lib/` subfolder stays out. A file of
helpers returns lists of Commands instead of calling `run`, and the component
returns them from `update`.

#### Why some views look the way they do

These reasons used to live in comments in the plain-JavaScript mods.

- `peek` is the bar over a peeked agent (an overlay the agents list
  opens for a sub-agent, or a terminal address link): who it is and how it is
  doing, "go to" reaches its pane (or, without one, keeps it as a tab of the
  shown space) and close closes it. Its props are `{ terminal, overlay }`.
  The icon comes from the app's program table: a one-color glyph or a
  picture.
- In `menu`, a kept sub-agent can go back under its parent, still
  running. Once a terminal goes to its program, Shift+right-click still opens
  this menu. A terminal shown outside a tab (a layout terminal block, a
  window) has no pane to split, zoom or close, so its pane is the block's id.
  The hint on the right is the key bound to the command, and
  `pane.split:right` binds `pane.split` with `{ direction: "right" }`.
- `new-menu` keeps a cache of installed agents per machine in
  `shared('new-menu.agents')`. A result for a machine that is no longer
  selected is dropped from the view but still written to the cache.
- `sheet-tabs` keeps the commands it last sent in the model
  (`widths.own`, `syncedMode`, `marginSent`), so it does not send the same
  layout command again before the layout has caught up.
- `ship-side` throttles scans in `update` (ship every 90 s, Linear every
  180 s, skipped while a scan runs) and sizes its block with `layout.resize`
  from the measured content height, deduped on the pixels in the model.

### Build

The `effect` flake input (`github:Effect-TS/effect`, not a flake) provides the
Effect 4 sources. The UI modules are not published as a package yet, so the
library bundles `packages/effect/src` directly.

- `pkgs/tsdown` builds tsdown with npm and a pinned `package.json` and lockfile.
  The lockfile keeps every optional `@rolldown/binding-*`, so one lockfile
  serves darwin and Linux.
- `pkgs/effect-gpui` builds the library. It runs `herdr-app types` to get
  `gpui-kit.d.ts` from the exact herdr-app the host installs. That file is not
  vendored, so the types always match the runtime the host ships. It then
  links `.effect` and `.effect-root` to the input, generates
  `src/styleKeys.generated.ts` from the `NativeElement` methods in
  `gpui-kit.d.ts` (`build/style-keys.mjs`), runs `tsc --noEmit`, bundles with
  tsdown, runs the tests and typechecks the fixture mod.
- The output is one ESM file, `effect-gpui.js`, with `effect-gpui.d.ts`,
  `effect-gpui.js.map` and `gpui-kit.d.ts` beside it.
- `build/inline-augmentations.mjs` rewrites `declare module "effect/..."`
  blocks in the bundled declarations into plain merged interfaces. Without it
  the `Command` service augmentation of `GpuiHost.ts` does not apply to the
  bundled `Command`, and a Command that uses `Herdr.exec` fails to typecheck.

### Frozen intrinsics

herdr freezes exactly the `Object`, `Function`, `Array`, `Number` and `String`
prototypes in its mod runtime. A write to an inherited property that is read
only then fails, where normal JavaScript would create an own property. This is
the override mistake: `Object.assign(target, { toString })` and `obj.name = x`
on a function throw `'toString' is read-only`. Effect does this in many places.

The bundle is protected at build time by `build/frozen-intrinsics.mjs`, a
tsdown plugin. It rewrites `Object.assign` to `safeAssign` and rewrites
assignments to names that exist as data properties on the frozen prototypes to
`safeSet`, both from `build/override-safe.ts`. They define an own property
when the key would land on a read-only inherited one and assign normally
otherwise, so setters still run.

The tests run under `node --import build/lockdown.mjs`, which freezes the same
five prototypes. `node --frozen-intrinsics` is not used: it also tames
overrides, so it would hide the bug. `passthru.tests.frozen-smoke` builds a
small bundle with and without the plugin and asserts that the unprotected one
fails with a read-only error.

herdr's runtime also lacks some globals. `src/polyfills.ts` defines
`TextEncoder` and `TextDecoder`, and `AbortController` with `AbortSignal` when
`AbortController` is missing. `src/timers.ts` replaces `setTimeout`,
`setInterval` and their clear functions with a shim on gpui-kit's timers.

What herdr does with gpui timers, as a live probe found in 0.1.20 (a
throwaway overlay mod that armed timers on its `cx` in `init`, then was
closed or hot reloaded):

- Closing a view cancels every task already started through its `cx`,
  `{ owner: null }` included, although `TaskOptions` in `herdr.d.ts` says
  `null` "outlives every view". No exception is raised anywhere.
- A hot reload of a mod's source starts a new view without calling
  `close()` on the old one, and cancels the old view's tasks the same way.
- The `cx` of a closed or reloaded view still accepts new tasks: `after`
  and `every` neither throw nor drop them, and they fire.

So a task placed on another view's `cx` can be lost without a trace, and
the view whose task it was never learns of it.

Effect's own timers therefore do not use the shim. Every mount provides
its own `Clock` (`src/clock.ts`, `Effect.provideService(Clock.Clock, ...)`
in `src/Gpui.ts`), whose `sleep` arms a task on the mount's own
`cx.timer`. Every fiber of the mount reads it, Commands and Subscriptions
included, so `Effect.sleep`, `Stream.tick`, `HerdrState.every`,
`GpuiCommand.after`, `Effect.timeout` and Schedules all tick on the
mount's timer: they live exactly as long as the view, and closing the view
cancels them along with its fibers.

A view left behind by a hot reload is never closed, so its fiber is never
interrupted. With the shim, its polls kept running on other views' timers
next to the new view's. With the mount's own timer, a fiber that is
sleeping when the reload lands stays parked for good, since herdr cancels
that task; that covers the usual poll loop, which spends nearly all its
time asleep. A fiber that is waiting on something else at that moment (an
`exec`, a file watch, a render-time read) still wakes, and its next sleep
lands on the old `cx`, which keeps firing new tasks. Nothing detects the
reload to interrupt it, so such a fiber can live on until the window
closes.

When `timer.after` throws, the sleep falls back to the shim, which puts it
on another live view. If no view is left to take it, the shim throws and
the sleep fails as a defect, so the view shows the failure instead of a
sleep that never wakes. `effect-gpui/test/clock.test.mjs` runs a
`Stream.tick` while a newer view drops every timer, which froze it before
this change. It also checks that closing a view cancels a pending sleep,
that zero and infinite sleeps arm no timer and a sleep longer than the
longest timer arms the longest one first, that a refused timer falls back
to the shim, and that ticks the host cancels (the test fake's `reload()`)
stop without failing the view. The fake context cancels every task
started through it, `{ owner: null }` included, on `dispose()` and
`reload()`, as herdr does.

The shim stays for code that calls `setTimeout` or `setInterval`
directly; none of the mods here does. It places a task on the newest live
context registered by `installTimers`, with `{ owner: null }`. When a view
closes through `close()`, its context leaves the registry and its tasks
move to another live context. When the lending context throws, it leaves
the registry and every task already placed on it moves too, and a moved
timeout runs at most once. A context lost to a hot reload stays in the
registry, since nothing tells the shim, and tasks already placed on it
are lost: that is the case `src/clock.ts` exists for. When a view is
released and no live context is left, its timers wait in the registry
instead of being dropped, and the next view that mounts starts them. herdr
has no native `setTimeout` to fall back on. Only a timer released from a
view waits: one created while no view is mounted throws "effect-gpui: no
live gpui context to run a timer on", and is never registered. A moved or
waiting timer or interval starts over, so it runs its full delay again.
`effect-gpui/test/timers.test.mjs` covers a waiting timeout and interval,
the throw and clearing, and timers moving off a context that starts
throwing, with the native timers removed. The shim keeps its state in a
global registry under `Symbol.for("effect-gpui/timers/v4")`, on the one
`globalThis` that every mod and every reload shares. The version is bumped
whenever the shape or the meaning of the registry changes, so a mod still
running a previous bundle does not share a registry it reads differently.

The Effect scheduler does not tick through the shim either (see
Render-time reads). Its tick is a microtask, which the host cannot drop.
After 2048 microtask ticks in a row without the queue running dry, as with
a fiber that keeps yielding, one tick goes through a zero-delay timer on
the mount's own `cx.timer` instead, so gpui gets to run its own events and
render between batches. This is the `maxNextTickBeforeTimer` rule of
Effect 3's scheduler; Effect 4's `MixedScheduler` takes the tick function
as its second argument, which is how `src/scheduler.ts` provides it.

Before this went through the mount's own timer, it went through the shim,
and a tick lost on another view left the dispatcher of the fiber that
scheduled it marked as running for good. When that fiber is the one that
forks a component's Commands, every Command forked after that never
starts. The ship panel showed this for an hour: its clock moved on while
no scan and no file read ever came back, and it said "stale 1h" until its
own source was reloaded. The likely loss: edits to other files of the
potb mod had been hot reloading other views meanwhile, which cancels the
tasks on their contexts (see above). It was not caught in the act. An
earlier version of this page said the subscription fibers kept ticking on
dispatchers of their own. That is wrong: every fiber of a tree shares one
dispatcher (see Render-time reads), so a tick lost there stops its
Commands and Subscriptions alike, and why the panel's clock kept moving
was never explained.

When that zero-delay timer throws, the tick runs as a microtask instead
and the count starts over. `effect-gpui/test/scheduler.test.mjs` runs a
long fiber while every zero-delay timer of its view throws and checks
that it finishes with only a few timer attempts, and runs another long
fiber while a newer view drops every zero-delay timer and checks that it
still finishes.

#### Rescue of lost timers and of the render task

A lost task on the view's own `cx` would still freeze it: a scheduler
tick that never fires leaves its dispatcher marked as running, a sleep
that never wakes parks its fiber, and the task started with `cx.spawn` in
`init`, which applies host operations, flushes changed reads and calls
`notify()`, stops every redraw if it never runs again. The sidebar tree
froze that way on 2026-12-15, after several hot reloads of the `potb` mod:
no redraw and no click answered, while herdr-app and the other views kept
running, and touching `sheet-side/view.js` brought it back. Which task
was lost was not caught.

Each mount therefore keeps a rescue list (`src/rescue.ts`). Every
zero-delay scheduler tick and every sleep that goes through `cx.timer` is
listed with its due time, measured with `performance.now()` so a clock
step does not move it, and leaves the list when it fires or is cancelled,
so it runs at most once. The render task notes when it is owed work (a
poke that found it busy or gone) and clears that when it has nothing left
to do. Each `render()` queues a check as a microtask, since herdr
re-renders a view when one of its tracked reads changes even when the
view's own tasks are lost. The check runs every listed timer more than
1 s past due, and starts a new render task, with a new generation that
ends the old one should it ever resume, when work has been owed for more
than 1 s.

Each rescue, a failed `notify()` or `cx.spawn`, and a view failure are
appended to `~/.config/herdr-app/data/effect-gpui-trace.log` (`src/trace.ts`,
the last 300 lines, nothing under `herdr-app check`), with the component
name: `rescued tick 1005ms late`, `rescued sleep ...`,
`pump-restarted ...`.

The tree froze again on 2026-12-16 with this in place and nothing in the
file, so the lost task was none of these. Two more causes are now caught.
Effect's `MixedScheduler` runs a dispatcher's batch of tasks in one loop:
a task that throws ends the loop, and every task left in that batch is
dropped, so the fibers they would have resumed never run again. The
scheduler of a mount (`src/scheduler.ts`) wraps each task, so a throw is
written as `task-threw` with its message and stack, and the rest of the
batch still runs. And a view whose changed reads were handed to its
subscriptions but which has not committed a new tree for 30 s is written
once as `stalled`, with the ages of the last delivery, commit and render,
whether the render task is owed work, and how many timers are listed. A
read that changes nothing in the model also commits nothing, so a
`stalled` line alone is not proof of a freeze; one written while the view
is visibly frozen tells that its update loop stopped while herdr kept
rendering it. `effect-gpui/test/rescue.test.mjs` loses a
view's own zero-delay tick, then a sleep, then the first render task, and
checks that each view recovers and is traced.

None of these rescues reaches a tree whose flush is wedged inside Effect
UI's kernel (see Observing a mount): nothing is lost on the effect-gpui
side, the kernel itself has stopped scheduling flushes. That case is
handled by remounting the view, described in Remounting a wedged tree
below.

#### Observing a mount

The tree froze a third time on 2026-12-18. The file held two `stalled`
lines, for `SheetTree` and `SheetTabs` 4 ms apart, with nothing owed and
no timer late: clicks went unanswered, even a fold chevron whose message
stays in the component, and native gpui hover still worked. The most
likely cause sits in Effect UI's kernel (`ui/internal/kernel.ts`, `wake`
and `flushNow`). `wake` returns early while `tree.scheduled` is true;
`flushNow` sets it and clears it only after its loop ends normally, with
no `try`/`finally`. An exception inside the loop (a deferred `tree.work`,
a `committing` callback, a render outside the view's own `try`) leaves
`scheduled` true for good, and every later `markDirty` is a no-op. The
flush runs through the tree's executor (a microtask), outside any fiber,
so no Cause, span or `task-threw` sees it; it ends as an unhandled
rejection. `effect-gpui/test/observe.test.mjs` reproduces this: once a
flush throws, a later click updates the model and never commits again.

Every mount therefore carries its own instruments, in `src/observe.ts`,
provided by `src/Gpui.ts` inside the mod's `layer` (so they wrap what the
mod provides rather than replace it):

- `flush-threw`. Effect UI has no public hook for a throwing flush. The
  executor is read from the internal Reference
  `effect/ui/internal/Executor`; `observe.ts` declares a Reference with
  the same key, which is how Effect's `Context` finds services, so no
  bundle patch is needed. It wraps the executor's `schedule` in a
  `try`/`catch` that writes `flush-threw` with the stack and the summary
  below, then rethrows. It also counts flush tasks queued, run, finished
  and thrown, and notes the start of the one running. A task queued more
  than 1 s without running is written once as `flush-unrun`.
- The message log. A `MessageLog` service (`effect/ui/MessageLog`, which
  wraps any log the mod provides) keeps the last 200 entries in memory as
  short text (`Update /Path DomEvent:click Toggled`,
  `CommandStarted /Path Name`, ...), counts messages, updates and
  failures, and notes when the last update was handled. Nothing is
  written per entry; a `Failed` entry is written as `failed-in`.
- `Renderer.onFlush` counts `before` and `after` pairs and notes a pair
  left open. It only registers from a fiber inside the tree, and
  effect-gpui mounts the mod's component as is, so it is attached from
  the first fiber of the tree that opens a span, sleeps on the mount's
  `Clock` or registers a render-time read (`Fiber.getCurrent()`, checked
  against the internal `effect/ui/internal/CurrentTree` Reference). A
  view whose fibers do none of these shows `onFlush not attached`.
- `Renderer.slowPhases` with budgets of 50 ms for an `update`, 50 ms for a
  view and 200 ms for a flush writes `slow`, at most one line every 10 s
  per view, with the count of the ones skipped since.
- A `Tracer` that wraps the mod's own keeps the spans still open and the
  last 50 finished ones (name, duration, exit) in memory. Effect UI opens a
  span for each Command run; Subscriptions open none, so they show in the
  message log (`SubscriptionStarted`, `Update ... Subscription:name`)
  instead.

The stall check now also runs every 2 s on the view's own
`cx.timer.every`, so it fires when herdr stops rendering the view too.
`herdr-app check` reloads the mod and then warns `a reload stranded
script tasks that will never settle (1 cx.timer.every(ms, fn))`: that is
this interval of the view the reload left behind (a reload calls no
`close()`), and the new view starts its own from `init`. A
view is written as `stalled` when reads were delivered or an update was
handled after its last commit, 30 s ago. The line ends with the summary
that `flush-threw` also carries: flush tasks queued, run, finished and
thrown, the age of the one in flight, the `onFlush` counts, messages,
updates and failures with the age of the last, the open and finished
spans, and the last 10 log entries with their ages.

#### Remounting a wedged tree

This is a workaround for the missing `try`/`finally` in `flushNow` of
Effect UI's kernel: once a flush throws, `tree.scheduled` stays true and
the tree never flushes again. Until the kernel resets it on a throw,
`src/Gpui.ts` runs a watchdog per view that tears the mount down and
mounts the component again.

The watchdog runs with the stall check, on the view's `cx.timer.every`
(every 2 s, or half the threshold when that is shorter) and after each
`render()`. It reads the tree's own state from the root `Renderer.mount`
returns (`root.instance.tree`, internal to Effect UI, so a version that
moves it makes the view write `watchdog-blind` once and never remount).
Work is pending when `tree.scheduled` is true (a wake was requested) or
`tree.dirty` lists an instance. It remounts when work has been pending for
more than 5 s with no flush started or finished since (a commit, or a
flush task of the executor that ran, finished or threw). A flush task
that never finishes is not a trigger: the executor runs it synchronously
and clears its start time on return and on throw, so the 2 s check never
sees one in flight, and a task that blocks would block the check too.

It does not use the `stalled` signals. A read whose value changes but
whose update returns the same model records an `Update` and commits
nothing, yet leaves no work pending, so it never triggers a remount.
A healthy idle view has `scheduled` false and nothing dirty.

A remount first writes `remounted` with the reason, the count in the
current window and the same summary as `stalled`. It then starts a new
mount with a new generation: a fresh host and root, a fresh observer
(executor, message log, tracer, `onFlush`), a new root fiber and
scheduler, and restarts the render task. Only then does it close the old
observer and interrupt the old root fiber, which closes its scope and the
old tree. The commit callback and the exit observer of the old mount
check the generation and are ignored, so the old fiber ending neither
marks the view done nor releases its timers. The view keeps its `cx`,
its timer registration with the shim, its interval, its rescue list, its
focus and scroll handles and its render-time read set. Sleeps of the old
fibers leave the rescue list when the interrupt cancels them, and their
reads leave the read set when their scope closes.

The component's local state is lost: the new mount runs `init` again.
Anything kept outside the tree, in `Storage`, in herdr state read through
`HerdrState`, or in module state, is read again by the new mount.

At most 3 remounts per view in 10 min; past that the view writes
`remount-gave-up` once, with the same summary, and stays as it is until a
commit or the oldest remount leaves the window. The thresholds are an
option of `Gpui.view` and `Gpui.viewBy`:
`watchdog: { after: 5000, limit: 3, window: 600000 }` (milliseconds), or
`watchdog: false` to turn it off, which `test/observe.test.mjs` does to
keep the wedged tree for its `stalled` check.

`effect-gpui/test/watchdog.test.mjs` wedges a view with a clock that
throws inside one flush task, checks that it is remounted only after the
threshold, that the line carries the summary, that the new mount reloads
state kept outside the tree and handles clicks again. After the remount
only one render task is still running and the view's interval is still
live, so the old mount's exit did not mark the view done, and `close()`
cancels that interval. It runs a view
whose reads change on every render while the model does not, and an idle
view, with a 200 ms threshold, and checks neither is remounted. A view
that wedges on every mount is remounted exactly `limit` times, then
`remount-gave-up` is written once.

#### The trace file

`src/trace.ts` keeps the last 300 lines of
`~/.config/herdr-app/data/effect-gpui-trace.log`, each line capped at
2000 characters. `Gpui.trace(view, kind, detail)` appends a line, and is
what the instruments above use. herdr's `writeTextFile` only writes when
the file still matches the text read before (it rejects a stale
snapshot), and a hot reload can load a new copy of the bundle. The
first version kept its queue and a `writing` flag per copy and dropped a
batch whose write failed, so two copies writing at once lost lines, and
one read or write that never settled left `writing` set and silenced
that copy for good. Which of the two emptied the file is not known: it
held 3 lines after three freezes. The
writer now lives in one registry on `globalThis`
(`Symbol.for("effect-gpui/trace/v1")`) shared by every copy, retries a
failed batch twice before dropping it, and when a read or write has not
settled for 2 s, the next line abandons it and writes the held lines
first. An abandoned write can still land after that, with the held lines
in it, so each batch skips the lines the file it just read already holds:
lines start with a millisecond timestamp, so an equal line is the same
line. `effect-gpui/test/trace.test.mjs` writes 400 lines and checks the
last 300 are kept, then holds a read forever, then holds a write past
2 s and lets it land just before the next line, then rejects one, and
checks that no line is lost or written twice.

### Delivery

herdr refuses imports outside the mod folder, even through symlinks. The build
output therefore cannot be linked into a mod. At activation, the
`herdrEffectGpui` step in `modules/dev/herdr.nix` copies the files of
`pkgs.effect-gpui` as real files into `mods/<name>/lib` of the checkout, for
every mod whose `main.js` imports `./lib/effect-gpui.js`. Today that is only
`mods/potb`, whose views import it from the subfolders as
`../lib/effect-gpui.js`. It leaves unchanged files alone and removes stale
ones. `lib/` is gitignored.

The copy happens only at activation (`nh darwin switch` or `nh os switch`). A
new library build does not reach the mods until the next switch.

### Typechecking a mod without herdr

```sh
nix run .#darwinConfigurations.kerberos.pkgs.effect-gpui.typecheck -- modules/dev/herdr/mods/potb
nix build .#checks.aarch64-darwin.effect-gpui-mods
```

The first command stages a copy of the mod with the built library in `lib/` and
runs `tsc` with the mod's `jsconfig.json`. The second does that and
`herdr-app check` for every mod that imports the library. On Linux use
`.#nixosConfigurations.charon.pkgs.effect-gpui` and
`.#checks.x86_64-linux.effect-gpui-mods`.

Each such mod commits a strict `jsconfig.json` (`checkJs`, `strict`,
`exactOptionalPropertyTypes`). The one of `potb` includes `main.js` and
`*/*.js` and excludes `lib`. It never lists the folder itself, because
herdr-app writes `gpui-kit.d.ts`, `herdr.d.ts` and its own `jsconfig.json`
into the folder and the generated `lib/` must not be checked as source. The
`.gitignore` of `modules/dev/herdr` ignores generated `jsconfig.json` files
everywhere except `mods/*/jsconfig.json`, and ignores `mods/*/lib/`.

To edit the library itself, link the inputs into the checkout and then run
`tsc` or `tsdown` there:

```sh
nix run .#darwinConfigurations.kerberos.pkgs.effect-gpui.dev -- modules/dev/herdr/effect-gpui
```

This creates `.effect`, `.effect-root`, `node_modules`, `gpui-kit.d.ts` and
`src/styleKeys.generated.ts`, all gitignored.

### Checking a mod in herdr-app

`herdr-app check` runs in the Nix sandbox on darwin and Linux, so it is part of
`effect-gpui-mods` and of the flake checks. To run it by hand on one mod:

```sh
nix run .#darwinConfigurations.kerberos.pkgs.effect-gpui.checkMod -- modules/dev/herdr/mods/potb
```

It checks a staged copy, so the mod folder stays clean. A mod that runs a
program, like the `claude-usage` view with `python3`, logs
`the child runs for real`. That is a warning, not a failure. The check mounts
`potb` with empty props, so it loads every view module but only mounts the
placeholder view.

### Mod tests

The views themselves are covered by the node tests in a mod's `test/`
folder, `test/*.test.mjs`. `effect-gpui-mods` runs them after the check, and
by hand:

```sh
nix run .#nixosConfigurations.charon.pkgs.effect-gpui.testMod -- modules/dev/herdr/mods/potb
```

`mod-tool.sh test` stages the mod with the built library in `lib/`, next to a
`node_modules` holding the library's host stubs (`herdr`, `gpui-kit`,
`gpui-base`) and `effect-gpui-test`, which is the library's
`test/support.mjs` (`fakeContext`, `mountView`, `settle`, `textOf`). Tests
run under `build/lockdown.mjs`, so prototypes are frozen as in herdr-app.
`HERDR_LAYOUTS` points at `modules/dev/herdr/app/layouts`, `HERDR_KEYS` and
`HERDR_KEYS_DARWIN` at `app/keys.json` and `app/keys.darwin.json`. The
`herdr` stub's `nextCommand()` waits for a command that a test queues with
`sendCommand(name)`, as herdr-app does for a `<mod>.<command>` key.

The `potb` tests:

- `dispatch.test.mjs` checks that `pick` in `main.js` maps every view name,
  the root `toast` props and the root `terminal_menu` props to their view,
  and that every `potb` block in the layouts and every `openOverlay` of
  `potb` in the sources resolves to a real view, not `Unknown`. It also
  reads both key files (`HERDR_KEYS`, `HERDR_KEYS_DARWIN`) and checks that
  each `potb.*` binding is in a `layout:<name>` section whose layout shows
  the `potb` tab bar, with a plain command on the same key in `global`.
- `entry.test.mjs` covers `plan` and its entry points: the new-menu rows,
  `potb.new-tab` (fed through the stub's `sendCommand`), the tab menu's "New
  tab" routing the tab's own folder, a focused pane with no folder, a remote
  space never resolved for a local tab, a failed resolve of a space that
  might own the repo and of one that cannot, the tab menu's fallback keeping
  its space,
  and a second key press while the first plan is still waiting on `git`.
- `views.test.mjs` mounts every layout block and every overlay against the
  stub host and fails when a view renders a failure. It also checks that the
  sidebar has the `tree` block and no `spaces` or `agents` block.
- `repo.test.mjs` covers `repo/repo.js`: remote names, resolving a folder
  with a fake `git`, `owns` (a name given after the repo or an agent in it,
  never a shell that went into it), routing a folder to `tab.new` or
  `space.new` (a repo space only for an agent, a shell in `home` or in a
  remote space that owns no repo), and that a repo in a folder called
  `home` is not named `home`.
- `gather.test.mjs` covers `repo/gather.js`: which changes trigger a move
  (only a new agent, and then only its own tab: one in a `home` shell, one
  in a shell of a repo space that went into another repo, with and without a
  space for that repo, also when that shell is the space's only one and
  without making the repo space own the other repo; never an agent in the
  repo of its own space or a worktree of it, never an agent that changes
  folder later, never a `cd`, never a repo that gains a space; on a remote
  machine the repo space is made and found on that machine, a local space
  of the same name is never the target, and an agent on a machine still
  resolving does not hold back a local move), and each step of a move with its failures: the park, the
  keep, the rename, the seed shell, the focus, `home` kept open, the
  timeouts, the single retry, the fallback and the journal recovery.
- `gather-race.test.mjs` mounts the `tree` block against a stub host that
  applies the move commands, and launches a second agent in the same repo
  while the first one moves: both end in one repo space.
- `tree-gather.test.mjs` mounts the `tree` block against the stub host and
  drives one move through state changes: a journaled terminal kept again at
  start, `claude` typed in a `home` shell creating the repo space, the park,
  the keep, the seed shell closing and the view following the agent, then a
  later `cd` moving nothing. A second mount holds the 3 s and 15 s timers
  and fires them by hand: a park that never shows ends the move, a keep that
  never lands is tried again and then falls back, the fallback keeps each
  terminal once, and the next poll keeps a journaled terminal that still has
  no pane. A new move keeps the journal entries of an earlier fallback, and
  clears only its own once it lands. It also checks that a copy that is not
  live, a move already in flight or a layout that is not ready starts no
  move. A third mount plays the owner's rules: a shell of a repo space shows
  under its header, still does after a `cd` into another repo (which gets no
  header and moves nothing), and an agent launched there creates that repo's
  space, is parked, kept, followed and then shown under the new header,
  where it stays after a later `cd`.
- `tree.test.mjs` builds the tree from a fixture shaped like a live window
  (a space holding tabs of two repos, a second space in a worktree of the
  first repo, a space per other repo, a non-repo space) and checks that each
  row sits under its space: a shell that went into another repo stays under
  its space's header and that repo gets none, a worktree row of the space's
  own repo gets its sub-header, an agent that changes folder stays with its
  space, a space named after its repo keeps its header when its only
  terminal leaves, so does a space opened in a repo and named by hand when
  its first shell leaves, a `home` shell in a repo stays with the home rows,
  and remote machines follow the same rule. It also checks the header of a
  non-repo space, the merge of two spaces under one header, the hidden
  pending row (its own folder or its space's folder not resolved yet), that
  each space folder is resolved, the pinned group, the machine sections, the
  lines of spaces that own no header (empty ones included), the folder of a
  header's `+`, that `+` routes to the owner space when every terminal of
  the repo is in a worktree or a subfolder, that the home rows have no `+`,
  and when `home` is due. It then mounts the `tree` block with a fake `git`,
  and checks the rendered order, the ahead count, that each folder is
  resolved once, that a repo reached only by a `cd` has no header, that
  headers have a space menu, that each header-less space line has its menu
  and drag, that the fold button and a press and release on an owned header
  fold it and select nothing while a drag to another header moves the space
  and folds nothing, that `+` routes a tab into the owner space, and that a
  row click selects its space and focuses its pane, and that a space removed
  after the mount loses its rows while one added shows them.
- `helpers.test.mjs` covers pure helpers: `sheet-tabs/layout.js`,
  `sheet-tabs/sidebar.js` and the space colors of `sheet-side/common.js`.
- `space-colors.test.mjs` checks that the tree never assigns space colors
  before it has read `space.colors`. Its first `SpacesChanged` can be
  handled before `ColorsChanged`, so the model carries `colorsLoaded` and
  `paint` waits for it; otherwise a mount would overwrite the colors picked
  in the popup.
- `sheet-margin.test.mjs` checks that the tab bar retries the
  `sheet-left-margin` fix. `GpuiCommand.run` swallows a failed command, so
  every new layout sample clears `marginSent`, and a margin still wrong is
  sent again.

Never create a test mod under `~/.config/herdr-app/mods`: herdr-app docks
every mod it finds into `layouts/potb.json`, and a scratch mod then stays in
the layout.

### Bumping Effect

```sh
nix flake update effect
nix build .#darwinConfigurations.kerberos.system
```

Nothing else changes. The version, the compiler options and the sources all
come from the input: the version from `packages/effect/package.json`, the
tsconfig from the input's `tsconfig.base.json`, and every path into Effect
goes through the `.effect` links made at build time. To try a bump without
touching `flake.lock`, add `--output-lock-file <path>`.

If the frozen-intrinsics tests fail after a bump, new Effect code assigns to a
name that exists on a frozen prototype. Find the assignment named in the
error, check why `build/frozen-intrinsics.mjs` did not rewrite it, and extend
the plugin. The build fails on source shapes the plugin does not expect, so a
silent miss is unlikely.

## Claude sessions inside herdr-core

herdr-core starts a long-lived holder process that owns every terminal, and the
holder keeps the environment of whatever shell started it. If that shell
belonged to a Claude Code session, every terminal inherits `CLAUDECODE=1`,
`CLAUDE_CODE_CHILD_SESSION=1`, that session's ID and its `CLAUDE_PID`. Claude
Code treats a session with `CLAUDE_CODE_CHILD_SESSION` set as a child and does
not persist it: no transcript in `~/.claude/projects` and no entry in
`~/.claude/history.jsonl`. This happened from Nov 10 to Nov 12, 2026, after the
holder was started from a Claude session on Nov 9.

`modules/dev/herdr.nix` adds a zsh guard for this. In a herdr-core terminal
(`HC_RUNTIME` set), when `CLAUDE_PID` names a process that no longer exists,
the shell unsets the inherited Claude variables before anything runs. Shells
that Claude spawns for its own tools keep their variables, since their
`CLAUDE_PID` is alive.

The guard only helps shells started after the fix. The cleanest reset is to
restart herdr-core from a plain shell (`herdr-core server restart`), which ends
every running terminal.
