# agentmemory

[agentmemory](https://github.com/rohitg00/agentmemory) gives Claude Code and
OpenCode one searchable memory: prompts, tool calls, summaries, lessons and a
knowledge graph. One host runs the server on port 3111 and the viewer on 3113,
and the agents of every machine talk to it over MCP, hooks and the OpenCode
plugin. A machine without the server runs the same wiring and points it at the
server over the tailnet.

Upstream ships this as `npx`, which downloads the npm package, the iii engine
and two worker binaries at first run. `pkgs/agentmemory` pins all of it instead:
the npm tarball, `iii` v0.25.1, the `state` and `http` workers, and a
node_modules tree built once in a fixed-output derivation. Nothing is fetched at
startup.

## What runs where

| Piece | Path | Purpose |
| --- | --- | --- |
| `agentmemory` | wrapper in the home profile | CLI and MCP shim; puts `iii` on `PATH`, sets `AGENTMEMORY_WORKER_BIN_DIR` and exports the gateway key |
| server | user service | `agentmemory` starts the compose engine and exits; the engine keeps running |
| heal check | user timer, every ten minutes | restarts the server unit when `/agentmemory/livez` stops answering |
| config | `~/.agentmemory/.env`, mode 0600 | provider and feature flags, and on a client the remote URL and the bearer |
| data | `$XDG_DATA_HOME/agentmemory`, `~/Library/Application Support/agentmemory` | state store, viewer state, offline spool |

On Linux the main unit is `Type=oneshot` with `RemainAfterExit`, and
`ExecStop` runs `agentmemory stop`. The CLI exits as soon as the engine is up,
so a long-running unit would show a dead service. A macOS host that serves runs
a launchd agent with `StartInterval = 600` through the same health check. With
`mode = "client"` none of it is installed: no engine, no heal check.

The heal check never starts the engine itself. A oneshot unit's processes live
in its cgroup, and systemd kills that cgroup when the oneshot exits, so an
engine launched by the heal unit died as soon as the check returned. Started
together with the server unit, it also raced it for the compose namespace and
failed the server with `DAEMON_NAMESPACE_TAKEN`. The check now skips while the
server unit is changing state and otherwise runs
`systemctl --user restart agentmemory.service`, which keeps the engine in the
server's cgroup. A restart drops whatever the engine is doing, so the check
only restarts after three failed probes of ten seconds, twenty seconds apart:
a server slowed by a long import or a graph backfill still answers within that
window.

`AGENTMEMORY_DATA_DIR` is set explicitly to the XDG path. Left unset, instance 0
reuses an existing `./data/state_store.db` under the working directory, and the
user service runs with `$HOME` as its working directory, so a stray `~/data`
silently wins. The manual July install did exactly that, and its 392 MB store
under `~/data` was the one being served.

## Providers

The configuration uses Vercel AI Gateway as an OpenAI-compatible endpoint:

| Setting | Value |
| --- | --- |
| `AGENTMEMORY_LLM_PROVIDER` | `openai` |
| `OPENAI_BASE_URL` | `https://ai-gateway.vercel.sh/v1` |
| `OPENAI_MODEL` | `services.agentmemory.model`, default `vmc/agentmemory` |
| `EMBEDDING_PROVIDER` | `openai` |
| `OPENAI_EMBEDDING_MODEL` | `alibaba/qwen3-embedding-8b`, native 4096 dimensions |

`vmc/agentmemory` is a virtual model of the gateway team, not of this
repository. It resolves to `deepseek/deepseek-v4.1-flash`, keeps only
providers with zero data retention that do not train on prompts, and tries
`morph`, `particle`, `relace` and `alibaba` in that order. agentmemory speaks
the plain OpenAI API and sends no provider options, so without it the gateway
picks the provider, and for this model that can be one billing twice the
per-token price of another, or one with a peak-hour multiplier. Nearly all of
agentmemory's tokens are prompt tokens, so the input price decides the bill;
the order puts the cheapest input first. Change the order in the gateway
dashboard, or through the Vercel MCP `update_ai_gateway_virtual_model`, not
here.

`deepseek/deepseek-v4-pro` costs ten times the flash model per token for the
same 1M context; summaries and consolidation are short tasks and do not use
the extra depth. Swap `services.agentmemory.model` if that changes.

The embedding model must be used at its native dimension count. agentmemory
does not send the `dimensions` parameter, so the vector length is whatever the
model returns, and `OPENAI_EMBEDDING_DIMENSIONS` has to match it or the index
guard rejects every embed. qwen3-embedding-8b returns 4096; OpenAI models
return 1536 and 3072. Changing the embedding model later means re-embedding
stored memories.

Every feature that does not need another service is on, except observation
compression: context injection, memory slots, reflection, graph extraction,
consolidation, reranking and the full 54-tool MCP surface.

### Observation compression is off

`AGENTMEMORY_AUTO_COMPRESS=true` sends every captured tool call to the model
to turn it into a title, facts, a narrative, concepts and an importance. It is
one call per observation, so its cost follows tool-use volume, and in steady
use it is most of agentmemory's model calls. Recall and context injection, the only readers of
those fields, were used in a handful of sessions, so it stays off, as it is
upstream. Observations then get the zero-LLM synthetic compression: the tool
name as title, the first 400 characters of input and output as narrative, the
files from the tool arguments, importance 5.

Turning it off also stops the retries. The capture path and the summary repair
loop both check the flag before calling `mem::compress` or
`mem::compression-retry`, so observations left `failed` by an earlier outage
stay as they are when credits come back; only `POST
/agentmemory/compression/retry` would resend them. Such observations still
count as needing compression, so the summary of their session waits with
`compression_pending` and costs nothing.

The package installs production dependencies only, `--omit=optional`, so the
node_modules tree is the same on all three systems and one content hash covers
them. That drops three upstream extras: on-device embeddings
(`@huggingface/transformers`), the CJK segmenters (`@node-rs/jieba`,
`tiny-segmenter`) and the Claude Agent SDK fallback binary. None of them is used
here: embeddings go to the gateway, and the LLM provider is explicit. Adding one
back means restoring the optional deps, pruning per platform, and giving the
fixed-output derivation a hash per system.

Change `services.agentmemory.model` per host to use another gateway model or
virtual model.

### LLM limits

Graph extraction sends 60 observations per request, so three limits decide
whether it works at all:

| Setting | Value | Why |
| --- | --- | --- |
| `AGENTMEMORY_LLM_TIMEOUT_MS` | `300000` | the 60 s default kills a 60-observation extraction, which takes 40 to 90 s |
| `MAX_TOKENS` | `32768` | at 8192 the model fills the budget with reasoning and returns no content |
| `OPENAI_REASONING_EFFORT` | `low` | entity extraction is mechanical; more effort only adds latency and tokens |

Raising the timeout widens the window in which a wedged provider call stays
open, for every LLM path, not only extraction.

### Session observation cap

`MAX_OBS_PER_SESSION` defaults to 500. Live capture compares the session
against it and evicts the oldest observations beyond the cap, lowest
importance first. `replay/import-jsonl` bypasses the cap, so an imported
transcript lands whole, but the trim happens the next time capture touches
that session: four imported sessions lost 6 903 observations this way, each
cut to exactly 500.

The module sets 5000, which covers the largest session on record (4 933) and
stays at upstream's ceiling; a value above 5000 or 0 (uncapped) makes the
server warn about import backups at startup.

## The graph

`replay/import-jsonl` writes observations but never runs graph extraction, so a
freshly imported store keeps an almost empty graph: 102 nodes against 65 000
observations. Backfill it with `POST /agentmemory/graph/build`, or by posting
batches of 60 observations to `POST /agentmemory/graph/extract`. Twelve
parallel extractions is the ceiling measured on charon; at 16 the gateway
saturates and throughput collapses. Under sustained writes the index switches
to `paused` and `/graph/stats` reports `unavailable`; `POST
/agentmemory/graph/index/resume` rebuilds it and the counters come back.

Never call `POST /agentmemory/evict` with an empty body. It does not validate
filters: an empty body runs a full eviction pass and deletes sessions and
observations.

## The gateway key

Only charon decrypts sops secrets today (`.sops.yaml` lists its age recipient
only), so charon reads the key from `secrets/herdr.yaml`:

```nix
services.agentmemory.gatewayKeyFromSops = true;
```

kerberos and nyx fall back to the runtime file the ai-spend tool already uses,
`~/.config/herdr-app/data/ai-spend/vercel.key`. To move them onto sops too:

1. Create or find an age key on each machine, for a NixOS host key with
   `ssh-keygen -y -f /etc/ssh/ssh_host_ed25519_key | nix run nixpkgs#ssh-to-age`,
   for macOS with `nix run nixpkgs#age-keygen -y -o - ~/.config/sops/age/keys.txt`.
2. Add both recipients to `.sops.yaml`.
3. Re-encrypt: `nix run nixpkgs#sops -- updatekeys secrets/herdr.yaml`.
4. Set `services.agentmemory.gatewayKeyFromSops = true` in
   `hosts/kerberos/modules/agentmemory.nix` and
   `hosts/nyx/modules/agentmemory.nix`.

The key never lands in `~/.agentmemory/.env`. The start script that systemd
runs as `ExecStart` and launchd runs on nyx reads the configured file, exports
`OPENAI_API_KEY` and `OPENAI_EMBEDDING_API_KEY`, then execs `agentmemory`.
Process environment wins over `.env`, so the server and the workers it spawns
see the key while the config file stays secret-free. A missing key file leaves
the server running without an LLM, so capture and keyword recall still work.

The profile `agentmemory` wrapper reads the same file and exports the same two
variables, so `agentmemory doctor`, `agentmemory status` and the CLI paths that
call the model (`import-jsonl`, `compression --retry`) have the key without it
being written to disk a second time. The MCP shim that the agent configs launch
by store path proxies to the server and needs no key of its own. Start or
restart the server through the unit, `systemctl --user restart agentmemory`.

## Agent wiring

Capture is off by default: `services.agentmemory.capture = false` leaves the
server, the MCP tools and the skills in place, but installs neither the Claude
Code hooks nor the OpenCode capture plugin, so no session, prompt or tool call
is recorded. The activation entry still runs and strips any agentmemory hooks
left in `~/.claude/settings.json`, then drops hook events left empty. Set the
option to `true` on a host to bring the wiring below back.

Claude Code gets the twelve hooks merged into `~/.claude/settings.json` by the
`agentmemoryClaudeHooks` activation entry. The entry strips hooks whose command
mentions `@agentmemory/agentmemory/plugin/scripts/` before appending the current
ones, so repeated switches do not stack stale store paths, and the comment
guard hooks from `claude.nix` stay in place.

Claude Code and OpenCode both get the MCP server `agentmemory` (54 tools) and
the 17 skills, which live in `~/.claude/skills` and are shared through
`skills = ["~/.claude/skills"]`. OpenCode also gets `/recall` and `/remember`
commands and a capture plugin at
`~/.config/opencode/plugins/agentmemory-capture.ts`.

That plugin is a V2 port of upstream's capture surface: session start, the
prompt hook, tool results through `execute.after`, context injection through the
`context` hook, and a summary request on `session.idle`. Upstream's bundled
plugin targets the OpenCode 1 plugin API and does not load in 2.x. Keep the port
small; anything missing stays in upstream's 22-hook V1 list, not in this file.

The plugin id is `agentmemory-capture`, not `agentmemory`. With the same name as
the `agentmemory` MCP server, OpenCode logged the plugin as loaded but never ran
its setup, so no hook was registered and interactive sessions captured nothing.
Only the meeting-notes sessions got through: their own `opencode.json` declares
no `agentmemory` MCP server, so nothing shared the name. Logs show no error in
that case. A capture check is a session id that starts with `ses_` in
`/agentmemory/sessions` shortly after a tool call.

The Claude Code hooks run through the `agentmemory-hook` wrapper, which sources
`~/.config/agentmemory/client.env` when that file exists and then runs the
requested hook script. The wrapper is why a remote URL and bearer reach code
that upstream only resolves from the process environment.

## Several machines

charon is the only server. Its host module adds `agentmemory-tailnet`, a
oneshot that runs `tailscale serve --bg --https=8443 http://127.0.0.1:3111`, so
the REST API answers on `https://charon.<tailnet>.ts.net:8443`, tailnet only.

The API keeps its loopback bind, the bearer, and its single writer, so two
machines writing at once are fine: there is still one engine. The unit waits
for `tailscaled` and retries until the serve rule is accepted. Tailscale issues
the certificate for `charon.<tailnet>.ts.net`, which matters because the hooks
refuse a non-loopback URL that is not `https`.

Every other machine sets `services.agentmemory.mode = "client"`. Nothing runs
locally, and the agents find the server through
`~/.config/agentmemory/client.env`, two lines:

```sh
AGENTMEMORY_URL=https://charon.<tailnet>.ts.net:8443
AGENTMEMORY_SECRET=<the bearer of charon>
```

That file stays out of the Nix store on purpose: the host name is the tailnet's
and the second line is a credential. On charon the bearer is
`~/.agentmemory/secret`. The activation merges the file into
`~/.agentmemory/.env` (mode 0600), which the CLI, its MCP shim and the OpenCode
plugin read; the Claude Code hooks get it through the wrapper.

Everything expensive stays on the server: embeddings, compression,
consolidation, reflection and graph extraction. A client posts events and reads
recall. When the server is unreachable, the OpenCode plugin and the capture
spool keep the events and replay them later.

A machine that used to serve keeps its store at `$XDG_DATA_HOME/agentmemory`,
`~/.local/share/agentmemory` when the variable is unset; the module always sets
it. Client mode leaves that directory untouched and unused. Move it with
`/agentmemory/export` on that machine and `/agentmemory/import` with
`strategy: "merge"` on the server, and keep the old directory until the counts
look right.

## Check it

```bash
agentmemory status
curl -fsS http://127.0.0.1:3111/agentmemory/health
systemctl --user status agentmemory agentmemory-heal.timer   # Linux
```

On a client, `agentmemory status` targets the remote URL instead, and its
bearer is the `AGENTMEMORY_SECRET` line of `~/.agentmemory/.env`.

The viewer at <http://127.0.0.1:3113> shows memories, sessions, the graph and
replay. `agentmemory doctor` reports provider, embedding and capture state.

On a store that predates the provider (the July install ran keyless), two
one-time jobs apply. `AGENTMEMORY_VECTOR_BACKFILL=all` re-embeds old documents
at startup, `AGENTMEMORY_VECTOR_BACKFILL_MAX` bounds one boot; watch
`pendingVectorBackfill` in `/agentmemory/status`. And
`agentmemory graph-index migrate --allow-legacy-scan` clears the
`needs-migration` state so graph retrieval starts indexing.

## Reset

The store has no undo for bulk deletes, so back it up first:

```bash
systemctl --user stop agentmemory
tar -C "$HOME" -cf - .local/share/agentmemory .agentmemory |
  zstd -o "$HOME/agentmemory-backup/store-$(date +%F).tar.zst"
rm -rf "$HOME/.local/share/agentmemory"
systemctl --user start agentmemory
agentmemory graph-index migrate --allow-legacy-scan
```

The service recreates the empty store and keeps the provider config; the API
secret is regenerated, so a client's `client.env` needs the new
`~/.agentmemory/secret`. The graph index needs that one migration on a fresh
store, otherwise status keeps reporting `needs-migration`.

## Project names

Recall is filtered by project, so every session of a repository has to carry
the same name. Upstream derives it from the git common dir: a linked worktree
such as `worktrees/app/staging` resolves to `app`, not `staging`. That
needs `git`, and the worker the engine spawns runs with a fixed `PATH` of
`nodejs-slim`, `/usr/bin` and `/bin`, which on NixOS has no `git`. Every
`replay/import-jsonl` therefore fell back to the last path segment, while the
Claude Code hooks, which run in the user's shell environment, found the right
name. The same repository ended up split across its own name and the names of
its worktrees.

`pkgs/agentmemory` rewrites every `execFileSync("git", …)` and
`execSync("git …")` in `dist/` and `plugin/scripts/` to the store path of git,
and the build fails if a bare call is left, so an upgrade that adds one is
caught.

Sessions, lessons, crystals and summaries imported before the fix were
relabelled in place through the engine's `state::get` and `state::set` on the
`agentmemory-3111` namespace, since no REST endpoint changes a project. A
worktree deleted since has no git dir left; its sessions were matched on the
`worktrees/<repository>/` path instead.

## Upgrading

Move `version` in `pkgs/agentmemory/package.nix`, then refresh the four hashes:
the npm tarball, `iii-<target>.tar.gz`, and the `state` and `http` worker
artifacts under `https://api.workers.iii.dev/download/<worker>/<version>/<target>`.
A new upstream release can also change the worker versions the server pins; take
them from `COMPOSE_WORKER_VERSIONS` in `src/cli/compose-project.ts`. The
node_modules hash then changes too: build once with `lib.fakeHash`, copy the
reported hash back, and rebuild.
