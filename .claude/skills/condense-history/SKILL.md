---
name: condense-history
description: Keep this repo's git history made of product-level units of work, by continuously folding commits into the feature they belong to, including into commits that were already condensed or pushed, with the final tree kept byte-identical. Use when the owner asks to clean, condense, squash, regroup or rewrite the commit history, to have fewer commits, to check whether the history is coherent, or to reword commit subjects. Covers finding which older commit each change belongs to, the grouping rules, the before/after comparison, the rewrite in a separate worktree, conflicts, verification and cleanup.
---

# Condense history

Keep the whole history readable as a list of things the owner built. This is a
continuous process: every run compares the new commits with all of the existing
history, and an older commit that was already condensed or pushed is as much a
candidate as a new one. Never stop at the last condensation or at the upstream.

The invariant: the final tree is byte-identical to the tree before the rewrite.
Only commit boundaries, order, messages and dates change.

## What a commit should be

One commit is one unit of work that reads like a product change: something the
owner could announce in a changelog. Group aggressively towards that.

- Fold a fix, tweak, test, doc, refactor or data refresh into the feature it
  completes, however old that feature is.
- Fold the steps of one feature into one commit, even when they span weeks.
- Fold two commits of the same product when the later one mostly rewrites the
  earlier one, even when both are large `feat` commits.
- Fold successive settings of one tool into the commit that added the tool.
- Fold a small addition that a later commit undoes into the commit that added
  it (a plugin added, then dropped: neither shows).
- Fold crumbs (a few lines) into the feature that owns the lines.
- Keep separate: distinct products or features, a change of direction (local to
  cloud, one tool replaced by another), and a large feature added, used, then
  removed. Those are decisions the history should show.
- Keep a crumb alone when no feature owns it. Do not invent a "misc" commit.
- Do not split an existing commit that mixes topics, unless the owner asks.
- Leave input updates alone when other `flake.lock` changes sit between them.

A subject describes the result, not the steps.

## Autonomy

Decide the groups, anchors, order, subjects, dates and conflict resolutions with
the rules above. Do not interview the owner about them. The run has one
checkpoint: show the before/after comparison and wait for a go. Skip even that
one when the owner already asked to go ahead without it.

Ask only when:

- private data is about to be published, or is in a commit not yet pushed;
- two very different depths are possible: show both in one comparison, with the
  cost of each, and recommend one;
- a conflict cannot be resolved without guessing what the code should do.

A plan can change during the rewrite, for example two commits instead of one
because a tree-wide reorganisation sits between them. Take the simpler result
and say so in the report.

## Ground rules

- The repository is public. Rewriting pushed commits needs a force push, which
  the owner runs. Never push, never touch remote refs.
- `scripts/setup` makes a backup branch. Keep it until the owner deletes it.
- Rewrite in the worktree that `rewrite` creates, never in the main checkout:
  herdr-app loads its mods from there, and a rebase would move them, AGENTS.md
  and this skill back in time.
- Subjects follow AGENTS.md: one conventional line, no body, no trailers, ASCII,
  no private data, at most 72 characters.
- Talk to the owner in their language. Subjects stay in English.

## Scripts

All live in `scripts/`. While a rewrite is running, call them from
`.git/condense-history/bin`, which `setup` fills.

| Script | Use |
| --- | --- |
| `inventory timeline\|files\|encrypted [range]` | Dates, size, flags and subject per commit; paths per commit; git-crypt paths per commit. The default range is the whole history. |
| `owners [range]` | For each commit, the older commits whose lines it edits, with line counts. The default range is the unpushed commits. |
| `setup [backup-branch]` | Clean-tree check, backup branch, merge drivers for sealed files and `flake.lock`, hooks off. |
| `check-todo <base> <tip> <todo>` | Every commit listed exactly once, valid subjects. |
| `rewrite start <base> <todo>` | Creates the worktree, rebases, resolves what it can, stops on the first real conflict. |
| `rewrite continue` | Resumes after a resolution staged in the worktree. |
| `rewrite apply` | Moves the branch to the new history, only when the tree equals the backup and the branch has not moved. |
| `verify <base> [backup] [tip]` | Tree, dates and subjects. |
| `teardown` | Removes the worktree, restores hooks, attributes and config, drops the plaintext that rerere recorded, keeps the backup. |

## 1. Analyse

1. `inventory timeline` over the whole history.
2. `owners` on the new commits, then on the older ones:
   `owners <base>..HEAD`. A commit that mostly edits the lines of one older
   commit is a candidate to join it. Line counts are evidence, not a verdict:
   a tree-wide reorganisation owns many lines without being the feature.
3. Read the subjects by product (herdr, meeting-notes, agents and so on) and
   look for products spread over many commits, crumbs, and additions later
   undone.
4. Read the diff wherever the subject and the paths do not settle a group.
5. Look for private data in the unpushed commits.

## 2. Place the groups

The log may be reordered freely, unrelated commits included: move whatever lets
related commits meet. A group sits at its anchor, normally its first commit, and
keeps its original internal order. Anchor it on a later commit when the last
step carries most of the work or depends on something added in between. Then
check every commit it moves past:

- A sops file (`secrets/`) cannot be merged: commits that touch the same one
  keep their relative order. Move the anchor or split the group.
- A reorganisation of the whole tree is a wall. Do not carry a commit across
  it: make one group on each side.
- A follow-up that edits a file created after the anchor loses that part on the
  way. Restore it where the file appears, see step 4.
- Two features that grew together in the same files cannot always be separated.
  Leave them as they are rather than invent a state of the code that never
  existed.
- Shared docs, `.gitignore`, `.gitattributes` and `flake.lock` conflict often
  but resolve easily. `.gitattributes` decides what is encrypted: read it back
  after every resolution.

Check the sops files before showing the plan, not after.

## 3. Show before and after

Give the totals (all commits, and the rewritten range), then one table with the
old commits on the left and the new subject on the right, then what stays as it
is and why, then the cost: how far back the rewrite goes, the risky spots, and
whether a force push is needed. Say that conflicts are estimates until the
rewrite runs.

## 4. Rewrite

1. `setup backup/<name>`, with a name not used yet.
2. Write the todo outside the repository. For each group, at the anchor's
   position:

   ```
   pick 1111111
   fixup 2222222
   exec GIT_COMMITTER_DATE="<date>" git commit --amend --no-verify -q --date="<date>" -m "feat(scope): subject"
   ```

   `<date>` is `git log -1 --format=%ad --date=raw <anchor>`. A commit that
   does not change is a plain `pick`. No double quote, backtick or `$` in a
   subject. Generate the file with a script when there are many groups.
3. To restore a change dropped because its file did not exist yet, add this
   after the `pick` that creates the file, with the commit the content comes
   from:

   ```
   exec git checkout <commit> -- <path> && GIT_COMMITTER_DATE="$(git log -1 --format=%ad --date=raw)" git commit --amend --no-verify --no-edit -q
   ```

4. `check-todo`, then `rewrite start <base> <todo>`. Whenever the commits
   applied so far are exactly the first ones of the old history, the right tree
   is known, and the script takes it.
5. On `CONFLICT`, resolve in `.git/condense-history/worktree`: keep the current
   side plus what the commit in `REBASE_HEAD` introduces. A change to code that
   does not exist yet is dropped there and restored later. Sealed files show
   plaintext and are encrypted again by `git add`. Then `rewrite continue`.
6. A `SYNC` line in the output means the new history had drifted from the old
   one and was corrected there. Read its files: when the change belongs to an
   earlier commit, fix it in that commit.

## 5. Verify and apply

1. `verify <base> <backup> <new tip>` must pass, apart from date warnings that
   the old order already had. The new tip is the `HEAD` of the worktree.
2. No conflict marker, no private value and no sealed path stored in clear in
   any new commit, not only the last.
3. `rewrite apply`, then `teardown`.
4. `scripts/flake-check` and a build of the affected host.

Only the final tree is built. Say in the report that intermediate commits were
not.

## 6. Report

Old and new count, the new list of commits, anything that differs from the plan
the owner approved, the verification results, the backup branch, and the
command for the owner to run: `git push origin master`, or
`git push --force-with-lease origin master` when pushed commits changed. Warn
when a backup branch still holds something that must not be pushed.
