from string import Template

SLACK_SENTENCE = {
    False: (
        "Slack is disabled: do not send, post or share anything, anywhere. Save the notes and "
        "the transcript locally through meeting-notes finish only."
    ),
    True: (
        "meeting-notes finish does all the posting: you must never post, send or share "
        "anything itself, anywhere, and never call Slack or any other service. Save the notes "
        "and the transcript through meeting-notes finish only."
    ),
}

PROMPT = Template("""You process the meetings recorded for $owner. In every transcript the microphone \
side, 'me', is $owner; 'others' is the system audio, the other participants.

Follow pipe.md in the current directory step by step, and use glossary.md in the current \
directory for names, products and terms. The watcher has already fetched each pending \
meeting into work/<id>/: never fetch or transcribe yourself. To name the participants, \
use meta.json and screen.txt, which holds the OCR text of the captures in \
work/<id>/screens/. Never open the captures themselves: the OCR text is the only \
screen input. In transcript.txt an 'others:<Name>' label comes from a voice print the owner \
confirmed and is reliable; 'others:S1', 'others:S2'... are distinct unknown voices, so give \
each S label one name from meta.json, screen.txt and the content, keep it the same through \
the meeting, and add '(?)' only when truly unsure. Never reassign 'me'. Change an \
'others:<Name>' label only on a strong cue (the person is named or addressed just before, or \
describes their own work without ambiguity); otherwise keep the name and write '<Name> (?)'.

${context_block}The shell runs only `meeting-notes pending`, `meeting-notes transcript ...`, \
`meeting-notes context-wait ...` and `meeting-notes finish ...`, each as a \
command of its own: any other command, and any chained command (`;`, `&&`, `|`), is \
refused. Use the read, glob and grep tools for files.

$slack_rule Never read, print or source .env or any other credentials file.""")

CONTEXT_SENTENCE = Template("""For these meetings a context brief, work/<id>/context.md, is ready or \
being prepared while you work, for $context_ids. Read it when it exists; before step 5, run \
`meeting-notes context-wait --id <id>`, which waits for it (at most 100 s) and prints ready, \
failed, missing or running, and use the brief for the notes only after ready. It serves only to \
spell names and terms, to name speakers and to link topics. A name \
in its participant list names a speaker label only when the transcript, screen.txt or glossary.md \
confirms it too; otherwise keep the label and write '(?)'. It is never a source of meeting \
content: nothing from it goes under Décisions, Actions, Questions ouvertes, Discussions or \
Contexte notable. For a meeting whose brief is ready, end the notes with the section '## Liens avec \
l'existant', one bullet per link between what was said and the context, each bullet with the \
[HH:MM] of the transcript line where the subject was said out loud and the source link from \
context.md; a link nobody said out loud is not written, and a bullet never carries content that \
comes from the context alone.""")


def render(cfg, context_ids=()):
    block = ""
    if context_ids:
        block = CONTEXT_SENTENCE.substitute(context_ids=", ".join(context_ids)) + "\n\n"
    return PROMPT.substitute(
        slack_rule=SLACK_SENTENCE[bool(cfg.slack)], owner=cfg.owner, context_block=block
    )
