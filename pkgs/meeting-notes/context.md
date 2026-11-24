# Meeting context

For one meeting you build a **context brief** before the notes are written, and save it
as `work/<id>/context.md`. The notes writer reads it afterwards. All paths are relative
to `~/.local/share/meeting-notes`. The owner is the person named in the prompt that
started this run. Never read or print `.env`.

## 1. Inputs
The prompt names the meeting `<id>`. Read, and only read:
- `work/<id>/meta.json`: title, attendees, start and end.
- `work/<id>/transcript.txt`: lines `[HH:MM:SS] <who> | text`. `me` is the owner,
  `others:<Name>` a voice matched to a confirmed print, `others:S1`... an unknown voice.
- `work/<id>/screen.txt`: text visible in the call window (names, chat), in timed blocks.
- `glossary.md`: names, products and terms.
Never open the captures in `work/<id>/screens/`: the OCR text is the only screen input.

## 2. Query the knowledge index
The prompt gives the index command. It is the only command you may run, it is read-only,
and it is run as a command of its own: no chaining (`;`, `&&`, `|`), no redirection.
- Query it for each participant, each organisation and each subject that the transcript
  names. Prefer tickets, chat threads and earlier meeting notes.
- Only use documents created before the end of the meeting (`end` in `meta.json`). A
  later document is never a source, even when it is about the same subject.
- Stop when the main subjects and participants are covered. A few targeted queries beat
  many broad ones.

## 3. Write the brief
Save `work/<id>/context.md`, the only file you write, in the dominant language of the
meeting, at most about 1200 words:

```
# Contexte : <subject>, <date>

## Participants
- <Name>: <role>, <organisation>. Certitude : <haute | moyenne | basse>. Sources : <links>

## Historique
- <YYYY-MM-DD>: <earlier meeting, decision or commitment on the same subject> <link>

## Tickets et sujets ouverts
- <ticket id>, "<title>", <status>. <link>

## Termes et noms
- <correct spelling> (heard as: <speech-to-text forms>). <source>
```
- Every line carries its source link or document id. A line without a source is deleted.
- Nothing invented: a role, a date or a status that no document gives is left out. When
  you infer something, say so on the line and lower the certainty.
- A participant is a person who spoke or appears on screen. Match each speaker label to
  a name only with a source; otherwise leave the label unnamed.
- Empty section: "—".

## 4. Output
One line: the id and `context.md saved`, or `context.md not saved` with the reason.
