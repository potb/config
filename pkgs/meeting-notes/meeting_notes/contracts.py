import math
import re
from collections import namedtuple
from datetime import datetime
from pathlib import Path

SIDES = ("me", "others")
WEAK = "?"
UNKNOWN_VOICE_RE = re.compile(r"^S\d+$")
SPEAKER_RE = re.compile(r"^(?:me|others(?::(?P<name>[^\s:|?](?:[^:|?]*[^\s:|?])?))?(?P<weak>\?)?)$")



class Speaker(namedtuple("Speaker", "side name weak")):
    __slots__ = ()

    @property
    def unknown_voice(self):
        return bool(self.name and UNKNOWN_VOICE_RE.match(self.name))


def parse_speaker(label):
    match = SPEAKER_RE.match(label or "")
    if not match:
        return None
    name, weak = match["name"], bool(match["weak"])
    if label.startswith("me"):
        return Speaker("me", None, False)
    if weak and not name:
        return None
    return Speaker("others", name, weak)


def is_speaker(label):
    return parse_speaker(label) is not None


def format_speaker(speaker):
    if speaker.side == "me":
        return "me"
    label = f"others:{speaker.name}" if speaker.name else "others"
    return label + (WEAK if speaker.weak else "")


UNCHANGED = "inchangé"
SCREEN_CLOCK = "%H:%M:%S"
_HEADING_RE = re.compile(
    r"^## (?P<start>\d{2}:\d{2}:\d{2})(?:-(?P<end>\d{2}:\d{2}:\d{2}) " + UNCHANGED + r")?$"
)

ScreenBlock = namedtuple("ScreenBlock", "start end lines")


def _clock(text):
    return datetime.strptime(text, SCREEN_CLOCK).time()


def screen_heading(block):
    start = block.start.strftime(SCREEN_CLOCK)
    if block.end is None:
        return f"## {start}"
    return f"## {start}-{block.end.strftime(SCREEN_CLOCK)} {UNCHANGED}"


def render_screen(blocks):
    out = []
    for block in blocks:
        if block.end is not None and block.lines:
            raise ValueError(f"unchanged block {screen_heading(block)} cannot hold lines")
        out.append(screen_heading(block) + "\n")
        out.extend(f"{line}\n" for line in block.lines)
    return "".join(out)


def parse_screen(text):
    blocks = []
    for raw in text.splitlines():
        if raw.startswith("## "):
            match = _HEADING_RE.match(raw)
            if not match:
                raise ValueError(f"bad screen.txt heading {raw!r}")
            end = _clock(match["end"]) if match["end"] else None
            blocks.append(ScreenBlock(_clock(match["start"]), end, []))
            continue
        if not blocks:
            raise ValueError(f"screen.txt line outside a block: {raw!r}")
        if blocks[-1].end is not None:
            raise ValueError(f"line under an unchanged block: {raw!r}")
        blocks[-1].lines.append(raw)
    return [block._replace(lines=tuple(block.lines)) for block in blocks]


KINDS = ("capture", "dedup", "ocr", "asr", "cue")
DEVICES = ("cpu", "vulkan")
OUTCOMES = ("ok", "cached", "empty", "failed", "skipped", "duplicate", "changed")
PIPELINE_FIELDS = (
    "kind", "item", "side", "device", "threads",
    "queued_at", "started_at", "done_at", "seconds", "lag_s", "outcome",
)
GATE_STATES = ("content", "grid")
GATE_REASONS = ("content", "grid", "sampled", "latched", "transcript")
GATE_FIELDS = ("edge_inner", "white", "gate", "reason")
_STAMPS = ("queued_at", "started_at", "done_at")
_NUMBERS = ("seconds", "lag_s")
_SCORES = ("edge_inner", "white")
_SCORE_DIGITS = 4


def _stamp(name, value):
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            raise ValueError(f"{name} must carry a time zone")
        return value.isoformat(timespec="milliseconds")
    try:
        parsed = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be an ISO 8601 time, got {value!r}") from None
    if parsed.tzinfo is None:
        raise ValueError(f"{name} must carry a time zone, got {value!r}")
    return value


def _number(name, value):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number, got {value!r}")
    return round(float(value), 3)


def _gate_fields(fields):
    found = {}
    for name in _SCORES:
        value = fields.get(name)
        if value is None:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 1:
            raise ValueError(f"{name} must be a number between 0 and 1, got {value!r}")
        found[name] = round(float(value), _SCORE_DIGITS)
    for name, choices in (("gate", GATE_STATES), ("reason", GATE_REASONS)):
        if fields.get(name) is not None:
            if fields[name] not in choices:
                raise ValueError(f"{name} must be one of {choices}, got {fields[name]!r}")
            found[name] = fields[name]
    return found


def validate_record(fields):
    unknown = set(fields) - set(PIPELINE_FIELDS) - set(GATE_FIELDS)
    if unknown:
        raise ValueError(f"unknown pipeline fields: {', '.join(sorted(unknown))}")
    record = {name: fields.get(name) for name in PIPELINE_FIELDS}
    if record["kind"] not in KINDS:
        raise ValueError(f"kind must be one of {KINDS}, got {record['kind']!r}")
    if not isinstance(record["item"], str) or not record["item"]:
        raise ValueError("item must be a non-empty string")
    if record["outcome"] not in OUTCOMES:
        raise ValueError(f"outcome must be one of {OUTCOMES}, got {record['outcome']!r}")
    if record["side"] not in (None, *SIDES):
        raise ValueError(f"side must be one of {SIDES}, got {record['side']!r}")
    if record["device"] not in (None, *DEVICES):
        raise ValueError(f"device must be one of {DEVICES}, got {record['device']!r}")
    threads = record["threads"]
    if threads is not None and (isinstance(threads, bool) or not isinstance(threads, int) or threads < 1):
        raise ValueError(f"threads must be a positive integer, got {threads!r}")
    for name in _STAMPS:
        record[name] = _stamp(name, record[name])
    for name in _NUMBERS:
        record[name] = _number(name, record[name])
    record.update(_gate_fields(fields))
    return record


def pipeline_record(**fields):
    return validate_record(fields)


def pipeline_log(cfg, mid):
    return Path(cfg.runs_dir) / f"{mid}-pipeline.jsonl"


OCR_SUFFIX = ".ocr.txt"
DUP_SUFFIX = ".dup"
SKIP_SUFFIX = ".skip"
GATE_LOG = "gate.jsonl"
CAPTURE_SUFFIXES = (".png", ".webp", ".ppm", ".jpg", ".jpeg")


def ocr_witness(capture):
    capture = Path(capture)
    return capture.with_name(capture.name + OCR_SUFFIX)


def dup_witness(capture):
    capture = Path(capture)
    return capture.with_name(capture.name + DUP_SUFFIX)


def skip_witness(capture):
    capture = Path(capture)
    return capture.with_name(capture.name + SKIP_SUFFIX)


def gate_log(cfg, mid):
    return cfg.screens_dir(mid) / GATE_LOG


def is_capture(path):
    path = Path(path)
    return not path.name.startswith(".") and path.suffix.lower() in CAPTURE_SUFFIXES


def capture_done(capture, gated=False):
    witnesses = (ocr_witness, dup_witness, skip_witness) if gated else (ocr_witness, dup_witness)
    return any(witness(capture).exists() for witness in witnesses)

