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
`overlays/custom-packages.nix`. On Linux the overlay passes the upstream package
through unchanged, since it already installs a `.desktop` file and an icon.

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
  (top and foot), `agent-list.js`, `space-list.js` and `popup-menu.js`:
  `view.js` picks the component from the block's `part` prop. Its Agents
  part is always grouped by space, with no heading or sort button. Groups
  split by git repo, labelled with the repo name (`owner/repo` from the
  origin remote). Tabs with no agent show as shell rows, and when a remote
  machine is known the list is split into machine sections ("This machine"
  first), whose `+` opens the `new-menu` view. Its Spaces part keeps a space
  named `home` on this machine at all times: when the last local space
  closes, it creates a new one in the background.
  The `sheet-tabs` view is the tab bar: right-click opens the `menu` view,
  `+` opens the `new-menu` view, and unnamed tabs take the Claude session
  title from `tools/tab-titles.py` when the terminal title says nothing. Pane
  headers use the shipped `sheet-pane`, and the shipped `tabs` and `pane`
  assets stay with herdr-app. The `ship-side`, `claude-usage` and `ai-spend`
  views sit under the agents list. `toast` is the toast, `peek` the bar over
  a peeked sub-agent or terminal address, `menu` the terminal right-click
  menu and `new-menu` the new tab and space picker.
- State that herdr-app writes (`data/`, `shared.json` apart from its `layout`
  key, `view.json`,
  `window.json`, `windows.json`, `seen.json`, `installed.json`, `telemetry/`,
  `frame/`, `update-notes*`, the `layouts/.state` folder) stays out of the
  repo, and so does `programs.json`. The settings, keys, layout and theme
  that are owned here are covered in the next section.
- After `herdr-app check ~/.config/herdr-app/mods/<name>`, also look at the
  mod in the app. `herdr-app status` lists reload errors.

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
other: edit both files when it should.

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
| `ai-spend-vercel-key` | `secrets/herdr.yaml`, `vercel-ai-key` | `ai-spend/vercel.key` | `tools/ai-spend.mjs`, OpenCode, agentmemory in client mode |

The links and the decrypted files belong to `potb`, since the Home Manager
module runs as the user. The two ai-spend keys have mode `0600`, which is what
`ai-spend.mjs` sets on them anyway. `vercel-ai-key` is the same AI Gateway key
that agentmemory reads on charon (`agentmemory-gateway-key`), so the file holds
one key under two secret names.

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
   (`{ view: "sheet-side", part: "spaces" }`,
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
`menu` (sheet-side popup), `spaces` (sheet-side spaces) and `tabs`
(sheet-tabs). Asset paths name the view folder:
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
- Timers that are part of what a mod does are fine, as plain Subscriptions.
  `HerdrState.every(name, interval, message, { whenVisible })` is the tick for
  them: it drops the first tick, skips ticks while the window is hidden with
  `whenVisible: true`, and never ticks in a check.
  `HerdrState.folder(name, path, toMsg)` delivers the paths that change in a
  folder.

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
`AgentList` or `SpaceList` from `props.part`. The `focus` and `scroll`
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
`AbortController` is missing. `src/timers.ts` replaces `setTimeout`, `setInterval` and
their clear functions with a shim on gpui-kit's timers, which a view context
registers while it is mounted.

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
`HERDR_LAYOUTS` points at `modules/dev/herdr/app/layouts`.

The `potb` tests:

- `dispatch.test.mjs` checks that `pick` in `main.js` maps every view name,
  the root `toast` props and the root `terminal_menu` props to their view,
  and that every `potb` block in the layouts and every `openOverlay` of
  `potb` in the sources resolves to a real view, not `Unknown`.
- `views.test.mjs` mounts every layout block and every overlay against the
  stub host and fails when a view renders a failure.
- `helpers.test.mjs` covers pure helpers: `sheet-tabs/layout.js`,
  `sheet-tabs/sidebar.js` and the space colors of `sheet-side/common.js`.
- `space-colors.test.mjs` checks that the space list never assigns colors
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
