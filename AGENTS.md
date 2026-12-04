# Agent rules for the config repo

This repo (`~/projects/potb/config`) is the NixOS and nix-darwin configuration
for charon and kerberos. [README.md](README.md) covers hosts, rebuilds and
layout; `docs/` holds one page per topic.

## Committing

- Run git from this directory, so the lefthook pre-commit hooks run:
  `nix fmt` on staged `.nix` files and `scripts/flake-check`. Fix a failing
  hook rather than skipping it.
- A commit is one conventional subject line and nothing else, for example
  `feat(herdr): add the ship sidebar`. No body, no `Co-Authored-By`, no
  session or "Generated with" trailers, even when a tool supplies them.
- Stage only the files of the change at hand. Files the flake reads must be
  tracked by git, or evaluation does not see them.
- Commit on `master` unless the owner asks for a branch. Do not push unless
  asked.

## Private data

This repository is public (github.com/potb/config). Anything committed in
clear is published, and a later fix does not unpublish it: only a history
rewrite and a force push do, and those are the owner's decision.

Be overcautious. When there is any doubt about whether something is private,
stop and ask the owner with the question tool before writing it to a tracked
file, staging it or committing it. Asking is the default, not the exception.

Treat as private, and ask before committing:

- Identifiable data about anyone other than the owner: names, e-mail
  addresses, phone numbers, Slack, Linear or GitHub ids, what they said in a
  meeting, figures about their business.
- The owner's own data beyond this configuration: employer, clients and
  prospects, company, project, team and ticket names, private repository
  names, work paths such as `~/projects/<company>/...`, meeting content.
- The owner's home and devices: SSID, BSSID, MAC and IP addresses, router
  models, signal logs, serial numbers, disk UUIDs, account and workspace ids.
- Credentials of any kind. These never go in a tracked file, encrypted or
  not, except through sops.

Where private data goes:

- git-crypt, for files that must exist in clear on disk: build inputs read by
  Nix (tests, fixtures), docs, and scripts run from the working tree such as
  the herdr tools. Add the path to `.gitattributes`, run
  `git add --renormalize <path>`, then check that
  `git cat-file blob :<path> | head -c 10 | od -c` starts with `\0 G I T C R Y P T`.
- sops, for values read at runtime after activation: ids, tokens, prompts.
  They live in `secrets/*.yaml`, sops-nix decrypts them, and the module passes
  the decrypted path to the program (for example `MEETING_NOTES_SLACK_USER_FILE`).
- A public, generic copy when a template must stay readable (for example
  `pkgs/meeting-notes/pipe.md`): invented placeholders only, never an example
  lifted from a real meeting, and a test that rejects the real names.

Before every commit, read the staged diff for names, e-mail addresses, ids,
MAC addresses and company or project names, report what you find and ask.
File and directory names count too: no person or company name in a path.
Never move a file out of git-crypt or sops, rename a sealed key, or turn real
data into an example without asking. Never put private content in a commit
message, a branch name, or a request to an outside service.

## Writing code here

- Code carries no explanatory comments. A hook reports any you add, after the
  edit: remove them. Put the explanation in the matching page under `docs/`
  and make the code read on its own.
- Edit files with the editor tools, not `sed -i` or scripts that rewrite
  files. Such edits go through, but the hook then asks you to check what they
  wrote.
- Before saying a change works, build the affected host, for example
  `nix build .#nixosConfigurations.charon.config.system.build.toplevel`.
  Activating it (`nh os switch`) needs the owner's sudo password.

## herdr-app mods and tools

`~/.config/herdr-app/mods/<name>` and `~/.config/herdr-app/tools` are links to
`modules/dev/herdr/mods/<name>` and `modules/dev/herdr/tools` in this repo.
Editing through either path changes the files here, and herdr-app reloads the
mod within about a second. A change persists only once it is committed here.
Mods that import `./lib/effect-gpui.js` are Effect UI mods: before writing or
changing one, read the "Effect UI mods (effect-gpui)" section of
[docs/herdr.md](docs/herdr.md) and the vendored Effect sources and docs it
points to, and typecheck with the commands it lists.

Credentials never go in these files: see the Credentials section of
[docs/herdr.md](docs/herdr.md), which also covers what is and is not linked.
