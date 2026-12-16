# Meeting notes

For each meeting that just ended you produce two Markdown files, the **notes** and the
**full corrected transcript**, and save them locally. The notes are saved first (a few
minutes after the call), the transcript follows. Keep the footer of `notes.md`. All
paths are relative to `~/.local/share/meeting-notes`. The owner is the person named in the prompt that started
this run (Peïo by default); the microphone side of every call is the owner. Never read or
print `.env`.

## 0. Find work
`meeting-notes pending` prints a JSON array of meetings that ended at least 2 min ago,
lasted at least 5 min, are not processed yet and are fetched (or already have their
notes saved). Empty array: print "no new meetings"
and stop. Handle at most 3 meetings per run, oldest first.
An item with `"resume": "transcript"` already had its notes saved: reuse its `dir` and
the title in its `notes.md`, do not save notes again, and go straight to step 6 (write
`transcript.md` per step 4 first if it is missing), using `--stage transcript` (plus
`--sensitive` if the item has `"sensitive": true`; `finish` already holds the reason).

## 1. Inputs
The watcher has already fetched the meeting and written `work/<id>/meta.json`,
`transcript.txt`, `screen.txt`, the screen captures in `work/<id>/screens/`, and finally
`fetched.ok`. Use those files; never fetch or transcribe yourself (it can take tens of
minutes). If `work/<id>/fetched.ok` does not exist, leave that meeting for the next run
and report "not fetched yet". Never run any command in the background.
- `transcript.txt` lines: `[HH:MM:SS] <who> | text`. `who` is `me` (the owner's
  microphone) or the system audio, the other participants, in one of three forms:
  - `others:<Name>` (e.g. `others:Alice`): the voice matched a voice print the owner
    confirmed. Reliable: use that name.
  - `others:<Name>?`: the voice matched a print by a thin margin only, or this turn is
    short or sounds close to another voice. Write the name as `<Name> (?)`, always.
  - `others:S1`, `others:S2`, …: distinct voices with no print, numbered by talk time
    within this meeting only. Name each S label yourself (step 2). `others:S1?` is the
    same voice S1 on an uncertain turn: give it S1's name followed by `(?)`.
  - plain `others`: speaker separation did not run or failed for this meeting, or the
    line fell outside any speaker turn. Name speakers from context as before.

  Wherever this file says `others`, it means any of these three forms. Speaker labels
  only exist on the system audio.
- `screen.txt`: text visible in the call window (participant tiles, names, chat), in
  timed blocks. A `## HH:MM:SS` heading opens the text that appeared at that time of the
  call, keeping only lines not already seen earlier, and `## HH:MM:SS-HH:MM:SS inchangé`
  says no new text appeared over that interval. Runs fetched before the timed format
  have one `## <capture>.png` heading per capture instead. A heading with no text means
  the OCR read nothing on that capture. Use the times to tell who was on screen or
  sharing when a line was spoken.
- `meta.json` `screen_gaps`, when present: stretches (`start`, `end` in UTC, `title`
  seen) when the captured window showed something else than the call, such as another
  tab, or was closed. There are no captures then, so `screen.txt` says nothing about
  that stretch: never read it as someone leaving or a screen share ending.
- `context.md`, optional: a brief of what the company already knows about the participants
  and the subjects, built before this run from a knowledge index. When
  `work/<id>/context.md` does not exist, ignore everything about it in this file. It serves
  to name speakers, spell names and terms, and link topics. It is **never a source of
  meeting content**: everything under Décisions, Actions, Questions ouvertes, Discussions
  and Contexte notable must have been said out loud. A name from its participant list
  names a speaker label only when the transcript, `screen.txt` or the glossary confirms it
  too; otherwise keep the label and write `(?)`.
- `screens/`: captures of the call window (WebP, PNG for older runs), already read into
  `screen.txt`. Never open them: reading images is blocked, and the OCR text is the
  only screen input.
- **Not a real meeting: skip.** If there are < 80 words,
  or only one side ever speaks (no two-way conversation), run
  `meeting-notes finish --id <id> --skip "<reason>"` and move on. Nothing is saved.
- **Personal call: skip.** Calls can come from WhatsApp, FaceTime, etc. If the
  conversation is personal (family, partner, friends, private errands, not
  professional work), run `meeting-notes finish --id <id> --skip "personal"`:
  write no files and do not describe its content in your output.
  Mixed call with a short personal aside: keep it, and leave the aside out of the notes
  and transcript (write `[aparté personnel]`).

## 2. Read the raw transcript
Read `glossary.md`, `transcript.txt`, `screen.txt` and `meta.json`, and `context.md` when
it exists.
- **How it was made.** Each 30 s audio chunk of the mic (`me`) and of system audio
  (`others`) was transcribed separately and interleaved by time. So:
  - a word can be split across a chunk boundary (`remont` … `ent bien`): rejoin it.
- **Two separate tracks, no echo.** The owner wears a headset, so `me` and `others` are
  separate recordings that do not leak into each other. Never remove anything as echo,
  and never write "echo removed". Every `me` line is the owner: keep it in full and credit
  it to the owner, even when it repeats or answers what someone else just said. A word
  or phrase heard on both sides was said twice (a repeat, a quote, an agreement).
- Speech-to-text errors, especially glossary terms (e.g. "pio", "peyo" → Peïo;
  "cube rennes" → Kubernetes; "grand fana" → Grafana).
- Speakers: the diarization has priority over your reading of the content. `me` is the
  owner (Peïo by default) and `me` is never reassigned, whatever the content says.
  `others:<Name>` labels come from confirmed voice prints: keep them. Change one only on
  a strong cue: the person is named or addressed just before the line, or describes
  their own work without ambiguity. The word « réponse » alone is not a cue, nor is a
  short interjection ("ouais", "ok", a few words). Without a strong cue keep the name
  and write `<Name> (?)`. An `others:<Name>?` label is always written `<Name> (?)`.
  For each `others:S<n>`, pick one name from
  `meta.json` title/attendees, names visible in `screen.txt` (the OCR of the Meet
  tiles) and the content (who is addressed by name, who answers, who describes their own
  work), excluding names already taken by a print. One name per S label, the same for
  the whole meeting; add `(?)` after the name only when truly unsure. Two S labels are
  two different voices: never give them the same name unless the content proves it.
  Plain `others`: use the same sources; one other
  participant with a clear name: use it; several: context; when unsure write
  "Participant 1/2…" rather than guessing. Never write `S1`, `others` or `others:…` in
  `transcript.md` or the notes: always a name or "Participant N".

## 3. Title, folder, sensitivity: decide before saving anything
- **Title**, used for the folder and both files, in the form `<subject> - <YYYY-MM-DD>`
  (e.g. `Point hebdo release - 2026-10-29`). The date is the local date of the meeting.
  The subject is deduced from what was discussed, in a few words, in the language of
  the meeting. It is never from a participant name, and never from the `title` of
  `meta.json` when that title is generic (an app name like "Zoom", "Google Meet",
  "Manual", `Meet - ...` with a browser name after it, or a bare Meet code like
  `ywo-yfuh-hnz`). Participants go in the meta line of the notes and of the transcript,
  never in the title.
- **Folder** `meetings/YYYY-MM-DD-<slug>/` (slug: short lowercase ASCII kebab-case of the
  title without the date; if the folder exists for another meeting, append `-HHMM`).
- **Sensitive** if a substantial part covers: legal matters (disputes, litigation, legal advice),
  cap table / equity / shareholder agreements, salaries or compensation, health. A passing mention is not enough. When in doubt, sensitive.
  Sensitive meetings get the same notes and transcript. You never send anything yourself:
  you pass `--sensitive "<reason>"` to `finish`, which records it and keeps the meeting
  out of any shared Slack channel.

## 4. Corrected transcript: parts rewritten in parallel, then joined
Write the corrected transcript **first**, and write the notes from it, never from the raw
`transcript.txt`: notes drafted from the raw file have mixed up speakers, figures and
what a number measured. To save time, `meeting-notes-transcript` subagents rewrite it in
parts at the same time, and `meeting-notes transcript` joins the parts into
`<folder>/transcript.md`. You never write `transcript.md` yourself.
1. Decide the speakers first, as step 2 says: one name per `S<n>` label, a name for
   plain `others`, `<Name> (?)` for a `?` label, the owner for `me`.
2. Cut `transcript.txt` into parts by line number, as the read tool prints them: one
   part under 150 lines, otherwise parts of about 120 lines, at most 6, each cut between
   two lines of different speakers.
3. Launch all the subagents at once, one per part, numbered from 1 in time order. Give
   each the meeting id, its first and last line, its file
   `<folder>/transcript-part-<n>.md`, the speaker names (label: name), and a brief of the
   whole meeting, since a subagent reads only its own lines: the subjects in order and
   where each one is discussed, the people, companies, products and places named, what
   each recurring figure measures and in which unit, and every form you saw misheard
   with its right spelling. Then wait for every report. With a single part, write it
   yourself under the part rules below instead.
4. Run
   `meeting-notes transcript --id <id> --title "<Title>" --parts <folder> --footer "<kinds of corrections>"`,
   the footer merging the reports (glossary fixes, split words, `[…]`/`(?)` meaning). It
   writes `<folder>/transcript.md` with its header and participants, or refuses, lists
   every problem (a missing part, a line that is not a turn, a turn credited to `S1`,
   `others` or `me`) and writes nothing: fix the part, or launch its subagent again,
   and run it again.
5. Read `<folder>/transcript.md` from its first line to its last, in several reads when
   it is long, before step 5: the notes come from it. Never edit `transcript.md`: any
   later fix, a refusal of `finish` included, goes to the part file, followed by the
   same command.

Part rules. Read the brief you were given, `work/<id>/context.md` when it exists, and
the 20 lines before and after your range for the context, but write only the lines of
your range. A part holds only the turns of its lines, no header:
```
**[HH:MM] Peïo :** …

**[HH:MM] <other person> :** …
```
Every line of the range, corrected, never a summary:
- rejoin split words;
- fix clear speech-to-text errors and glossary terms; drop stray fragments that are
  obviously recognition noise (e.g. a lone "buzz" inside "le buzz dashboard" when the speaker
  said "le dashboard"), only when the surrounding text makes the intended words unambiguous;
- apart from noise, never add, drop or rephrase content. Mark an inaudible gap
  `[…]`, an uncertain reconstruction `(?)`;
- keep the original language of every line, do not translate;
- use the speaker names given: never reassign `me`, never write `S1`, `others` or
  `others:…`;
- merge consecutive lines from the same speaker; keep `[HH:MM]` timestamps.

## 5. Notes: write from the corrected transcript, verify, save
In the meeting's dominant language (French headings for a French meeting; English
equivalents for an English one), save as `<folder>/notes.md`:

```
# <Title>
**TL;DR** 2-3 lines.

## Décisions
## Actions
- **<owner>** : <action> (<deadline if stated>)
## Questions ouvertes
## Discussions
- **<topic>** : <Name> <position> ; <Name> <position>
## Contexte notable
Numbers, prices, objections, quotes worth keeping (quotes verbatim in original language).
## Liens avec l'existant
- [HH:MM] <what was said> : <link with the context> (<source link>)

---
_<app> | <start>-<end> | <minutes> min | Participants : Peïo, ... | meeting <id>_
```
In the transcript header and the notes footer, `<start>` and `<end>` are the `start` and
`end` of `meta.json` as local `HH:MM`, the clock of `transcript.txt`, joined by a plain
hyphen. `<minutes>` is `end - start` from `meta.json`, rounded to the nearest whole minute:
43 min 11 s gives 43, 43 min 59 s gives 44. Write these two lines in plain ASCII: `-` and
`|`, never a long dash or a middle dot.
**Liens avec l'existant**, only when `work/<id>/context.md` exists (otherwise leave the
section out, header included): one bullet per link between what was said and the context:
an earlier decision confirmed or changed, a ticket concerned, an earlier commitment
followed up or still open. Each bullet carries the transcript time `[HH:MM]` of what was
said and the source link from `context.md`. The subject of every bullet must have been said
out loud, without exception: a link that you only infer from the context is not written.
No link without a source, no meeting content that comes from the context alone.

Tight, no filler, nothing that wasn't said. **Only what was said out loud**:
`screen.txt` is there to name people and spell terms, not as a
source of content. A fact that appears only on screen (a chat message, a document, code,
a ticket) is not meeting content: leave it out, unless the speakers were clearly looking
at it together, in which case put it under Contexte notable starting with "(à l'écran)".
Empty section: "—". Owners and deadlines only if actually said: "je vais / je m'en
occupe" → that speaker; "tu peux…?" + "oui" → the person who said yes; "je continue X /
il faudrait que je…" → that speaker; "il faut qu'on / on doit" said and agreed by both →
**Équipe** (never guess a person).
- **Décisions**. A proposal followed by an explicit agreement from another participant is
  a Décision. The agreement is a clear yes ("ok, parfait", "carrément", "ça marche",
  "complètement", "go"), and the owner of the topic committing alone counts too. Write
  the author of the proposal, then the exact words of the agreement and who said them:
  `- <what was decided> (proposé par <Name>) : « Ok, parfait » (<Name>)`. An action may
  follow from the decision and is listed under Actions as well, but a decision never
  reduces to an action: when someone proposed a way of working and the other agreed, the
  way of working is the Décision, whoever then does the work. Advice ("tu devrais…"), a
  proposal nobody answered, a hedge ("à la limite", "je me demande si", "il faudra
  voir") or an idea that was later contradicted is **not** a decision: put it under
  Questions ouvertes or Contexte notable as "proposé par X" / "piste".
- **Discussions** = one bullet per substantive topic with no decision and no action, each
  position attributed to who held it, in the words of the transcript: a topic where the
  speakers explored, compared or disagreed and nothing was settled. A topic that ended in
  a decision or an action goes under Décisions or Actions, not here. Empty section: "—".
- **Actions** need an owner who said they would do it. A suggestion to the other person
  ("tu peux demander à ton agent de…") is an action only if they accepted it; otherwise
  leave it out. An illustrative example ("genre une release la semaine
  prochaine") is not a commitment: don't turn it into a plan or a deadline.
- **A step done during the call is not an action.** An action exists only if something is
  left to do after the call. "Je te la mets dans le chat" followed by the key sent, or an
  account created live ("c'est bon, je suis connecté"), is
  finished: leave it out of Actions, or put it under Contexte notable as « fait pendant le
  call : ... » if it matters.
- **Every action carries the priority that was said with it.** A list of actions reads as
  "to do now", so a missing priority is a wrong note. Look at the ~2 min around the
  commitment: if the topic was framed as non-urgent or for later ("pas urgent", "un jour",
  "feature future", "pas prio", "plus tard"), by either speaker, it is **not** an action:
  put it under Questions ouvertes as "Piste, pas prioritaire : …" with who framed it so,
  even if someone then said "je vais le faire". Otherwise write the timing as said in the
  parenthesis (« cette semaine », « mois prochain »), or `(pas de date)` when none was
  said. A general caveat that limits all of one person's actions ("je ne pourrai pas tout
  faire cette semaine", a quota, an absence) goes once, as the first line under Actions.
- **Figures and quotes.** Each number states what it measures and who said it, exactly
  as in the transcript: a quantity "for 2 tickets" is not "per person", a "gap of 6 h" is
  not "6 h late". Copy numbers digit for digit (4,34 stays 4,34). A word inside « » must
  appear in the transcript; never add a qualifier the speaker did not say (« anciens »).
  If the transcript marks it `(?)`, keep the `(?)` or leave it out.
- **Verify before saving.** Re-read `notes.md` bullet by bullet against `transcript.md`
  (Grep the key word or number). For each bullet: is it said there, by that person, with
  that meaning and that priority? Fix or delete every bullet that fails. Then scan the
  transcript once more for commitments ("je vais", "il faut que je", "faudra que je",
  "je m'en occupe") that the notes missed, and add them.

Then save the notes right away:
`meeting-notes finish --id <id> --title "<Title>" --stage notes --notes <folder>/notes.md`
If sensitive, add `--sensitive "<short reason>"`: the meeting is recorded as sensitive and
`finish` keeps it out of any shared channel. If this command fails, stop working on this meeting and report the
error: do not go on to step 6.
If `finish` refuses because the me/others lock of the two tracks does not hold (exit code
2, nothing is saved or posted), it names each line, for example
`[11:43] '...' est sur le micro (me) mais attribué à <Name>` or
`[12:24] '...' est sur le son des autres (others) mais attribué à <owner>`: a `me` line
credited to someone else, or a line of the other participants credited to the owner. Fix
their attribution in the part files (then rebuild `transcript.md` with
`meeting-notes transcript`) and in `notes.md`, save the files again and run the
same command once more. A line starting with `avertissement` (a confirmed voice print
given another name) does not block: check it, and keep the print's name unless a strong
cue says otherwise. Never look for a way around the refusal: only the owner can force a
publication. The same lock runs again at step 6.

## 6. Save the corrected transcript

`meeting-notes finish --id <id> --title "<Title>" --stage transcript --transcript <folder>/transcript.md`
plus `--sensitive "<same reason>"` if the meeting is sensitive.

`finish` marks progress only after the stage is saved and never saves the same stage
twice. On error, keep the files and report it; the next run retries (same folder).

## 7. Glossary candidates
For each meeting you saved (never a skipped one), list the terms that are not in
`glossary.md` and that you corrected or were unsure of: people's and company names,
products, tools and trade words, and speech-to-text errors likely to come
back. Examples: "camille pe rein" that you corrected to Camille Perrin, "grand fana" for
Grafana. A term already in `glossary.md` is a candidate only for a
misheard form that the glossary does not list yet. Leave out common words and a name
said once in passing that you had no doubt about. Write them with the write tool
to `work/<id>/glossary-candidates.json`, a JSON array, at most 30 items:
```
[{"term": "Perrin", "heard": ["pe rein"], "kind": "nom", "sure": true,
  "lines": ["10:52:03"], "note": "nom de famille de Camille, mal reconnu"}]
```
`term` is the right spelling, `heard` what `transcript.txt` has, `kind` one of `nom`,
`produit`, `fournisseur`, `entreprise`, `terme`, `reconnaissance`, `sure` whether you are
sure of the spelling, `lines` the `[HH:MM:SS]` stamps of `transcript.txt` where it
appears, `note` one short line of context. No candidate: write no file. This file never
changes the notes; the watcher offers the terms to the owner after the run.

## 8. Output
One line per meeting: id, saved folder, saved / sensitive (reason) / skipped (reason) / failed (error).
