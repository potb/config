import re
from datetime import datetime, timezone
from pathlib import Path

from . import sides

TRANSCRIPT_MD = "transcript.md"
PART_RE = re.compile(r"^transcript-part-(\d+)\.md$")
UNSURE = " (?)"
PLACEHOLDER_RE = re.compile(r"^(S\d+\??|others(:.*)?|me)(\s*\(\?\))?$", re.IGNORECASE)


class PartsError(ValueError):
    def __init__(self, problems):
        super().__init__("\n".join(problems))
        self.problems = problems


def part_files(folder):
    found = []
    for path in Path(folder).iterdir():
        match = PART_RE.match(path.name)
        if match and path.is_file():
            found.append((int(match[1]), path))
    return sorted(found)


def _turns(number, text, problems):
    turns = []
    for index, row in enumerate(text.splitlines(), start=1):
        if not row.strip():
            continue
        match = sides.MD_RE.match(row)
        if not match:
            problems.append(f"part {number} line {index} is not a '**[HH:MM] Name :** text' turn: {row[:60]!r}")
            continue
        clock = f"{int(match[1]):02d}:{match[2]}"
        speaker = match[3].strip()
        if PLACEHOLDER_RE.match(speaker):
            problems.append(f"part {number} line {index} credits {speaker!r}: write a name or 'Participant N'")
        turns.append([clock, speaker, match[4].strip()])
    if not turns:
        problems.append(f"part {number} has no turn")
    return turns


def collect(folder):
    problems = []
    files = part_files(folder)
    if not files:
        raise PartsError([f"no transcript-part-<n>.md in {folder}"])
    numbers = [number for number, _ in files]
    expected = list(range(1, len(files) + 1))
    if numbers != expected:
        missing = sorted(set(range(1, max(numbers) + 1)) - set(numbers))
        problems.append(f"parts must be numbered 1 to {len(files)} without gaps, missing {missing}")
    turns = []
    for number, path in files:
        found = _turns(number, path.read_text(encoding="utf-8"), problems)
        if turns and found and found[0][0] < turns[-1][0]:
            problems.append(f"part {number} starts at [{found[0][0]}], before the end of the part before it [{turns[-1][0]}]")
        for turn in found:
            if turns and turns[-1][1] == turn[1]:
                turns[-1][2] = f"{turns[-1][2]} {turn[2]}"
            else:
                turns.append(turn)
    if problems:
        raise PartsError(problems)
    return turns


def _participants(owner, turns):
    seen = [owner]
    for _, speaker, _ in turns:
        name = speaker.removesuffix(UNSURE)
        if name not in seen:
            seen.append(name)
    return seen


def _day(meta):
    try:
        start = datetime.strptime(meta["start"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except (KeyError, TypeError, ValueError):
        return ""
    return start.astimezone().strftime("%Y-%m-%d")


def render(title, meta, turns, owner, footer):
    span = f"{turns[0][0]}-{turns[-1][0]}"
    head = " | ".join(part for part in (meta.get("app") or "", f"{_day(meta)} {span}".strip()) if part)
    rows = [f"# {title} - Transcript", f"_{head} | Participants : {', '.join(_participants(owner, turns))}_", ""]
    for clock, speaker, text in turns:
        rows.extend([f"**[{clock}] {speaker} :** {text}", ""])
    if footer.strip():
        rows.append(f"_{footer.strip().strip('_')}_")
    return "\n".join(rows).rstrip() + "\n"


def build(folder, meta, owner, title, footer=""):
    turns = collect(folder)
    return render(title, meta, turns, owner, footer), len(part_files(folder)), len(turns)
