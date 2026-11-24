import re
import unicodedata
from collections import namedtuple
from difflib import SequenceMatcher

from .contracts import parse_speaker

MIN_WORDS = 4
UNIT_WORDS = 6
MIN_BLOCK = 3
MATCH = 0.5
SLACK_SECONDS = 60
LINE_SECONDS = 30
EXCERPT_WORDS = 8

TXT_RE = re.compile(r"^\[(\d{2}):(\d{2}):(\d{2})\] (\S+) \| (.*)$")
MD_RE = re.compile(r"^\*\*\[(\d{1,2}):(\d{2})\]\s+(.+?)\s*:\*\*\s*(.*)$")
SENTENCE_RE = re.compile(r"(?<=[.?!…])\s+")
WORD_RE = re.compile(r"[a-z0-9]+")

Line = namedtuple("Line", "at side name text")
Block = namedtuple("Block", "at name text")
Unit = namedtuple("Unit", "at end side name text words")
Finding = namedtuple("Finding", "kind at text credited message")
Result = namedtuple("Result", "errors warnings")


def words(text):
    plain = unicodedata.normalize("NFKD", text.casefold())
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch))
    return WORD_RE.findall(plain)


def person(name):
    found = words(re.sub(r"\(\?\)", "", name or ""))
    return found[0] if found else ""


def parse_txt(text):
    found = []
    for raw in text.splitlines():
        match = TXT_RE.match(raw)
        if not match:
            continue
        speaker = parse_speaker(match[4])
        if speaker is None:
            continue
        at = int(match[1]) * 3600 + int(match[2]) * 60 + int(match[3])
        name = speaker.name if speaker.name and not speaker.weak and not speaker.unknown_voice else None
        found.append(Line(at, speaker.side, name, match[5]))
    return found


def parse_md(text):
    blocks = []
    for raw in text.splitlines():
        match = MD_RE.match(raw)
        if match:
            at = int(match[1]) * 3600 + int(match[2]) * 60
            blocks.append([at, match[3], [match[4]]])
        elif blocks and raw.strip() and not raw.startswith(("#", "_", "---")):
            blocks[-1][2].append(raw)
    return [Block(at, name, " ".join(parts)) for at, name, parts in blocks]


def _sentences(text):
    groups = []
    for sentence in SENTENCE_RE.split(text.strip()):
        if groups and len(words(groups[-1])) < UNIT_WORDS:
            groups[-1] = f"{groups[-1]} {sentence}"
        else:
            groups.append(sentence)
    if len(groups) > 1 and len(words(groups[-1])) < UNIT_WORDS:
        tail = groups.pop()
        groups[-1] = f"{groups[-1]} {tail}"
    return groups


def units(lines):
    found = []
    for index, line in enumerate(lines):
        end = lines[index + 1].at if index + 1 < len(lines) else line.at + LINE_SECONDS
        for sentence in _sentences(line.text):
            tokens = words(sentence)
            if len(tokens) >= MIN_WORDS:
                found.append(Unit(line.at, max(end, line.at), line.side, line.name, sentence, tokens))
    return found


def _streams(blocks, begin, end):
    streams = {}
    for index, block in enumerate(blocks):
        stop = blocks[index + 1].at + 60 if index + 1 < len(blocks) else float("inf")
        if block.at <= end and stop >= begin:
            streams.setdefault(person(block.name), []).extend(words(block.text))
    return streams


def score(unit_words, stream):
    if not stream:
        return 0.0
    matcher = SequenceMatcher(None, unit_words, stream, autojunk=False)
    matched = sum(block.size for block in matcher.get_matching_blocks() if block.size >= MIN_BLOCK)
    return matched / len(unit_words)


def _excerpt(text):
    tokens = text.split()
    head = " ".join(tokens[:EXCERPT_WORDS])
    return head + ("..." if len(tokens) > EXCERPT_WORDS else "")


def _clock(seconds):
    return f"{seconds // 3600 % 24:02d}:{seconds // 60 % 60:02d}"


def _finding(kind, unit, credited, message):
    return Finding(kind, _clock(unit.at), unit.text, credited, f"[{_clock(unit.at)}] '{_excerpt(unit.text)}' {message}")


def _display(blocks):
    names = {}
    for block in blocks:
        names.setdefault(person(block.name), re.sub(r"\s*\(\?\)", "", block.name).strip())
    return names


def check(transcript_txt, transcript_md, owner, mic=True):
    lines = parse_txt(transcript_txt)
    blocks = parse_md(transcript_md)
    me = person(owner)
    names = _display(blocks)
    errors, warnings = [], []
    if not lines or not blocks:
        return Result(errors, warnings)
    for unit in units(lines):
        streams = _streams(blocks, unit.at - SLACK_SECONDS, unit.end + SLACK_SECONDS)
        scores = {name: score(unit.words, stream) for name, stream in streams.items()}
        mine = scores.pop(me, 0.0)
        best = max(scores, key=scores.get, default=None)
        theirs = scores.get(best, 0.0)
        if unit.side == "me":
            if mine < MATCH <= theirs:
                errors.append(_finding("me-credited-to-others", unit, names[best], f"est sur le micro (me) mais attribué à {names[best]}"))
        elif mic and mine >= MATCH > theirs:
            errors.append(_finding("others-credited-to-owner", unit, owner, f"est sur le son des autres (others) mais attribué à {owner}"))
        elif unit.name and theirs >= MATCH and {**scores, me: mine}.get(person(unit.name), 0.0) < MATCH:
            warnings.append(_finding("others-renamed", unit, names[best], f"vient de la voix reconnue {unit.name} mais est attribué à {names[best]}"))
    return Result(errors, warnings)


def report(result):
    rows = [finding.message for finding in result.errors]
    rows += [f"avertissement : {finding.message}" for finding in result.warnings]
    return "\n".join(rows)
