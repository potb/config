---
name: condense-history
description: Rewrite this repo's git history into fewer commits that are real units of work, by squashing follow-up commits into the feature they belong to and moving commits next to it, with conflicts resolved and the final tree kept byte-identical. Use when the owner asks to condense, squash, clean up, regroup or rewrite the commit history, to have fewer commits, or to reword commit subjects to fit a length limit. Covers finding where an earlier condensation stopped, interviewing the owner, the before/after plan, git-crypt conflicts, subagent delegation, verification and cleanup.
---

# Condense history

Turn a run of small day-to-day commits into one commit per unit of work. A unit
of work is a feature or change together with its follow-up fixes, tweaks, tests
and docs. Unrelated changes stay separate, even when they are small.

The invariant of the whole process: the final tree is byte-identical to the
tree before the rewrite. Only commit boundaries, order, messages and dates
change.

## Ground rules

- The repository is public. Rewriting commits that are already on the remote
  needs a force push. That is the owner's decision and the owner runs it. Never
  push, never touch remote refs.
- Make a backup branch before anything else and keep it. `scripts/setup` does.
- Never run `git rebase --abort`, `git reset --hard` or delete branches without
  asking. The backup branch is the source of truth if something goes wrong.
- Commit subjects follow AGENTS.md: one conventional line, no body, no
  trailers, ASCII only, no private data (see "Private data" in AGENTS.md). The
  length limit is 72 characters: GitHub truncates longer titles, and
  Conventional Commits itself sets no limit (commitlint's default is 100).
- Talk to the owner in their language; persisted text (subjects) stays English.

## Scripts

All scripts live in `scripts/` next to this file and run from anywhere in the
repo.

| Script | Use |
| --- | --- |
| `inventory timeline [range]` | One line per commit: author and committer date, size, flags (`same-author-time`, `recommitted`, `pushed`), subject. Prints ahead/behind against the upstream and the merge count. |
| `inventory files [range]` | Paths touched per commit, cut to 3 levels. |
| `inventory encrypted [range]` | git-crypt paths touched per commit. Moving a commit past another one that touches the same sealed path is a conflict risk. |
| `setup [backup-branch]` | Clean-tree check, backup branch (default `backup/pre-condense`), temporary git-crypt merge driver, hooks off, copies the scripts to `.git/condense-history/bin`. |
| `check-todo <base> <tip> <todo>` | Every commit of `base..tip` listed exactly once, exec subjects at most 72 characters and ASCII. |
| `verify <base> [backup] [tip]` | Tree identical to the backup, author date equals committer date, one-line conventional ASCII subjects at most 72 characters, warns when author dates go backwards. |
| `teardown` | Restores hooks, `.git/info/attributes` and the merge config, deletes the rerere entries recorded during the run, keeps the backup branch. |

During the rebase the working tree goes back in time and this skill may not
exist in older commits. Everything used while the rebase runs (the merge
driver, `check-todo`, `verify`) must be called from `.git/condense-history/bin`,
which `setup` fills.

## Model split

- Main session (strongest model): inventory, interview, plan, todo, final
  report. Keep raw logs out of the main context; read summaries.
- Sonnet: pilots the rebase and resolves ordinary conflicts (docs, `flake.lock`,
  `.gitignore`, adjacent hunks).
- Opus: conflicts in Python, JS, TS or non-trivial Nix where both sides changed
  the same logic.
- Haiku: read-only metadata checks after the rewrite.

Model ids differ per harness. In OpenCode list them with the `models` tool (for
example `claude-agent/sonnet`); in Claude Code pass `sonnet`, `opus` or `haiku`.

## 1. Inventory

```
.claude/skills/condense-history/scripts/inventory timeline
```

Find where the last condensation stopped. History that was already condensed
shows:

- runs of consecutive commits with the exact same author timestamp
  (`same-author-time`): a squash or rewrite stamped them at once;
- large commits (dozens of files, thousands of lines) spaced days or weeks
  apart;
- committer date equal to author date when the earlier pass reset it.

Raw history shows small commits with distinct author times minutes or hours
apart, several per day. The boundary is the first commit after the last
`same-author-time` run of large commits. The owner's guess of a starting hash
can be off by a commit or two; check it and say so with the evidence.

Then gather, for the range from the boundary to `HEAD`:

- `inventory files <base>..HEAD` and `inventory encrypted <base>..HEAD`;
- which commits are already pushed (`pushed` flag, ahead/behind line);
- `git-crypt status -e` and sops files under `secrets/`.

Delegate reading big diffs to an explore subagent when a grouping decision
needs more than the subject and the paths.

## 2. Interview

Use the question tool, in batches of up to seven questions. Leave nothing to
chance: every grouping, every placement and every process choice gets a
question with a recommended option first. When the owner answers "why" or
"explain", explain with facts from the repo (paths, dates, what the commit
moves) and ask again.

Process questions:

- scope: only unpushed commits, or also pushed ones (needs a force push);
- who pushes afterwards (default: the owner, by hand);
- what must hold for intermediate commits: only the final tree, `nix flake
  check` per commit, or a build per commit;
- hooks during the rebase (default off, one `scripts/flake-check` at the end);
- dates of grouped commits (default: author date of the anchor commit, and
  committer date equal to author date);
- messages (default: proposed in the plan, owner validates);
- backup kept or deleted afterwards;
- git-crypt conflicts resolved through the temporary plaintext merge driver,
  or a reduced plan that never moves a commit past another one touching the
  same sealed file;
- model split.

Grouping questions, one per candidate group, as multi-select where it helps:
which follow-ups join a feature, where a commit that could belong to two groups
goes, whether near-duplicate maintenance commits (input updates, glossary or
data refreshes) merge, and whether isolated small commits stay alone.

Things to point out while asking:

- An add-then-remove saga (feature added, tuned, then removed) cannot be
  erased when it changed a sops file that the removal did not revert; offer
  "add and tuning in one commit, removal alone" instead.
- A commit that refactors something created before the boundary can only be
  squashed into that older commit if the rewrite starts before it. When those
  commits are pushed anyway, extending the range costs nothing more.
- Input updates (`chore: update inputs`) that touch only `flake.lock` merge
  without conflicts when no other commit between them touches `flake.lock`.

## 3. Plan

Build the groups:

- Each new commit has an anchor: the original commit whose position it takes.
  Default anchor is the first commit of the group, so later follow-ups move
  back. Commits inside a group keep their original relative order.
- Moving a commit past another one that touches the same file can conflict.
  Prefer anchors that minimise crossings, and list the expected conflict
  spots in the plan.
- Never reorder a file that can only be merged as binary. git-crypt files are
  handled by the merge driver; sops files are not, so keep commits touching the
  same sops file in their original order.

Show the plan before running anything, in this shape, then wait for approval:

```
N. `type(scope): subject` <- **anchor**, other, moved*
```

Number the new commits in their new order, bold the anchor, star the commits
that move, and state the totals (old count, new count), the base commit, the
backup branch name and the push situation.

## 4. Execute

1. `scripts/setup backup/pre-condense`
2. Write the todo in the scratchpad. Base is the parent of the first rewritten
   commit. Each group is a `pick` of its first commit, `fixup` lines for the
   rest in original order, then one exec that sets the subject and the anchor's
   author date:

   ```
   pick 1111111
   fixup 2222222
   fixup 3333333
   exec git commit --amend --no-verify --date="<anchor %ad as --date=raw>" -m "feat(scope): subject"
   pick 4444444
   ```

   Single commits whose subject stays are plain `pick` lines. Subjects in exec
   lines must not contain double quotes, backticks or `$`. Get the anchor date
   with `git log -1 --format=%ad --date=raw <anchor>`.
3. `.git/condense-history/bin/check-todo <base> HEAD <todo>` must pass.
4. Delegate the rebase to a Sonnet subagent. Its prompt must include:
   - the command:
     `GIT_SEQUENCE_EDITOR="cp <todo>" GIT_EDITOR=true git rebase -i <base>`,
     and `GIT_EDITOR=true git rebase --continue` after each resolution;
   - that sealed files in conflict show plaintext with diff3 markers, are
     resolved as text and staged with `git add` (the clean filter re-encrypts),
     and that ciphertext in a conflicted file means stop and report;
   - the oracle: when no commit still in `.git/rebase-merge/git-rebase-todo`
     touches the conflicted file, the answer is the final content,
     `git checkout <backup> -- <file>` (or `git rm` when the backup lacks it);
   - otherwise: ours plus the change `REBASE_HEAD` introduces;
   - escalation: for overlapping logic in code, stop with the rebase in
     progress and report the step, `REBASE_HEAD`, the files and both sides;
   - rules: no push, no abort, no reset, no config change, no conflict markers
     left (`git diff --check`);
   - the report: each conflict in one line, the new log, and
     `git diff --stat <backup> HEAD` without fixing it.
5. When the pilot escalates, give the conflict to an Opus subagent with the
   same rules, then send the pilot back with its session id.

## 5. Verify and fix

1. `git diff <backup> HEAD` must be empty. A difference usually comes from a
   change that was moved before the text it edits existed (for example a path
   rename applied before the paragraph that mentions the path). Fix it where
   the text first appears in the new history:
   edit the file, `git commit --no-verify --fixup=<new commit>`, then
   `GIT_SEQUENCE_EDITOR=true git rebase -i --autosquash --committer-date-is-author-date <base>`.
2. If committer dates are not yet equal to author dates, replay once more:
   `git rebase --committer-date-is-author-date <base>`.
3. `scripts/verify <base> <backup>`. A backwards author date that already
   existed in the original order is not a regression; report it and offer to
   swap the two commits when they touch different files.
4. Haiku subagent, read-only: one-line messages, no trailers, conventional
   ASCII subjects, at most 72 characters, no e-mail address, person name,
   company, IP or MAC in subjects, same author everywhere, tree identical.
5. `scripts/flake-check` and a build of the affected host, for example
   `nix build --no-link .#nixosConfigurations.charon.config.system.build.toplevel`.
   With an identical tree this confirms the end state still builds.

## 6. Reword only

To shorten or fix subjects without regrouping, write a todo with a `pick` per
commit and, after each commit to change, an exec that keeps both dates:

```
exec GIT_COMMITTER_DATE="$(git log -1 --format=%ad --date=raw)" git commit --amend --no-verify -q -m "new subject"
```

Run it with `--committer-date-is-author-date`, then `scripts/verify`. The tree
must not change. Show the new subjects and what each one dropped.

## 7. Clean up and hand over

1. `scripts/teardown`. Rerere records conflict resolutions, so it kept the
   plaintext of sealed files; teardown deletes the entries from this run.
2. Report to the owner: old and new commit count, the final log, conflicts and
   how they were solved, verification results, what was dropped from subjects,
   and the push command for them to run:
   `git push --force-with-lease origin master`.
3. The backup branch stays until the owner deletes it.
