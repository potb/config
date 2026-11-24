import math
import re
import unicodedata
import wave
from collections import namedtuple
from datetime import timedelta
from difflib import SequenceMatcher
from functools import lru_cache
from itertools import dropwhile, takewhile

from . import chunks

OVERLAP_SECONDS = 5.0
MAX_SECONDS = chunks.CHUNK_SECONDS / 2
SETTLE_SECONDS = 2 * chunks.CHUNK_SECONDS + chunks.GRACE_SECONDS + chunks.STABLE_SECONDS
SEAM_TOLERANCE = 0.5
DRIFT_SECONDS = 10.0
CLOSE_SECONDS = 2.0
ALIKE_RATIO = 0.75
SHORT_LETTERS = 3
ANCHOR_LETTERS = 5
RUN_STEP = 2
NO_OVERLAP = ("", "0", "none", "off")
_NOISE_RE = re.compile(r"[\W_]+")
_SOUNDS = (
    (re.compile(r"c(?=[eiy])"), "s"),
    (re.compile(r"qu"), "k"),
    (re.compile(r"ph"), "f"),
    (re.compile(r"h"), ""),
    (re.compile(r"(.)\1+"), r"\1"),
)
_MUTE_RE = re.compile(r"(?<=.)[estxd]$")

Window = namedtuple("Window", "seconds before after")
Seam = namedtuple("Seam", "lead low high")


class SpliceError(ValueError):
    pass


def parse_seconds(raw):
    if raw is None or str(raw).strip().lower() in NO_OVERLAP:
        return 0.0
    try:
        value = float(str(raw).strip())
    except ValueError:
        raise ValueError(f"ASR overlap must be a number of seconds or 'off', got {raw!r}") from None
    if not math.isfinite(value) or not 0 <= value <= MAX_SECONDS:
        raise ValueError(f"ASR overlap must be between 0 and {MAX_SECONDS:g} seconds, got {raw!r}")
    return value


def seconds(cfg=None):
    override = getattr(cfg, "asr_overlap", None)
    return OVERLAP_SECONDS if override is None else override


def _usable(path, now):
    if path is None or now is None:
        return path
    try:
        return path if chunks.is_complete(chunks.parse(path.name)[2], path, now) else None
    except OSError:
        return None


def window(cfg, path, now=None):
    size = seconds(cfg)
    if size <= 0:
        return Window(0.0, None, None)
    before = _usable(chunks.neighbour(path, -1), now)
    after = _usable(chunks.neighbour(path, 1), now)
    return Window(size, before, after)


def spliced(window):
    return window is not None and (window.before is not None or window.after is not None)


def tag(window):
    if not spliced(window):
        return None
    return f"ov{window.seconds:g}-p{int(window.before is not None)}n{int(window.after is not None)}"


def settled(cfg, path, t0, now):
    if seconds(cfg) <= 0 or now >= t0 + timedelta(seconds=SETTLE_SECONDS):
        return True
    return window(cfg, path, now).after is not None


def _read(path):
    with wave.open(str(path), "rb") as reader:
        return reader.getparams(), reader.readframes(reader.getnframes())


def _neighbour(path, params):
    if path is None:
        return None
    try:
        found, frames = _read(path)
    except (OSError, EOFError, wave.Error):
        return None
    shape = (found.nchannels, found.sampwidth, found.framerate)
    return frames if shape == (params.nchannels, params.sampwidth, params.framerate) else None


def splice(own, before, after, target, size):
    try:
        params, body = _read(own)
    except (OSError, EOFError, wave.Error) as error:
        raise SpliceError(f"chunk audio unreadable: {error}") from None
    width = params.nchannels * params.sampwidth
    keep = int(round(size * params.framerate)) * width
    previous, following = _neighbour(before, params), _neighbour(after, params)
    head = previous[len(previous) - min(keep, len(previous)):] if previous is not None else b""
    tail = following[:keep] if following is not None else b""
    with wave.open(str(target), "wb") as writer:
        writer.setnchannels(params.nchannels)
        writer.setsampwidth(params.sampwidth)
        writer.setframerate(params.framerate)
        writer.writeframes(head + body + tail)
    rate = width * params.framerate
    return Seam(
        len(head) / rate,
        0.0 if previous is not None else -math.inf,
        len(body) / rate if following is not None else math.inf,
    )


def _owned(seam, begin, end):
    return seam.low <= (begin + end) / 2 < seam.high


def _rebuilt(words):
    return [words[0][0], words[-1][1], " ".join(word[2] for word in words), words]


def stitch(segments, seam):
    if seam is None:
        return segments
    kept = []
    for begin, end, text, words in segments:
        begin, end = round(begin - seam.lead, 3), round(end - seam.lead, 3)
        moved = [[round(a - seam.lead, 3), round(b - seam.lead, 3), word] for a, b, word in words]
        if not moved:
            if _owned(seam, begin, end):
                kept.append([begin, end, text, []])
            continue
        owned = [word for word in moved if _owned(seam, word[0], word[1])]
        if len(owned) == len(moved):
            kept.append([begin, end, text, owned])
        elif owned:
            kept.append(_rebuilt(owned))
    return kept


def overhang(segments, seam):
    before, after = [], []
    if seam is None:
        return before, after
    for segment in segments:
        for begin, end, word in segment[3]:
            moved = [round(begin - seam.lead, 3), round(end - seam.lead, 3), word]
            middle = (moved[0] + moved[1]) / 2
            if middle < seam.low:
                before.append(moved)
            elif middle >= seam.high:
                after.append(moved)
    return before, after


@lru_cache(maxsize=8192)
def _spelling(word):
    folded = unicodedata.normalize("NFKD", word.casefold())
    return _NOISE_RE.sub("", "".join(char for char in folded if not unicodedata.combining(char)))


@lru_cache(maxsize=8192)
def _sound(spelling):
    for pattern, replacement in _SOUNDS:
        spelling = pattern.sub(replacement, spelling)
    shorter = _MUTE_RE.sub("", spelling)
    while shorter != spelling:
        spelling, shorter = shorter, _MUTE_RE.sub("", shorter)
    return spelling


@lru_cache(maxsize=32768)
def _likeness(first, second):
    if not first or not second:
        return 0.0
    if first == second:
        return 1.0
    ratio = SequenceMatcher(None, first, second).ratio()
    if min(len(first), len(second)) > SHORT_LETTERS and ratio >= ALIKE_RATIO:
        return ratio
    return ALIKE_RATIO if _sound(first) == _sound(second) else 0.0


def _middle(word):
    return (word[0] + word[1]) / 2


def _weight(word):
    return min(len(_spelling(word[2])), ANCHOR_LETTERS) / ANCHOR_LETTERS


def _timed(word):
    return word[1] > word[0]


def _gain(left, right):
    drift = abs(_middle(left) - _middle(right))
    if _timed(left) and _timed(right) and drift > DRIFT_SECONDS:
        return 0.0
    drift = min(drift, DRIFT_SECONDS)
    likeness = _likeness(_spelling(left[2]), _spelling(right[2]))
    return 1.0 + likeness - drift / (2 * DRIFT_SECONDS) if likeness else 0.0


def _align(left, right):
    gains = [[_gain(a, b) for b in right] for a in left]
    best = [[0.0] * (len(right) + 1) for _ in range(len(left) + 1)]
    for i, row in enumerate(gains):
        for j, gain in enumerate(row):
            best[i + 1][j + 1] = max(best[i][j + 1], best[i + 1][j], best[i][j] + gain if gain else 0.0)
    pairs, i, j = [], len(left), len(right)
    while i and j:
        gain = gains[i - 1][j - 1]
        if gain and best[i][j] == best[i - 1][j - 1] + gain:
            pairs.append((i - 1, j - 1))
            i, j = i - 1, j - 1
        elif best[i][j] == best[i - 1][j]:
            i -= 1
        else:
            j -= 1
    return pairs[::-1]


def _anchors(pairs, left, right):
    runs = []
    for pair in pairs:
        if runs and pair[0] - runs[-1][-1][0] <= RUN_STEP and pair[1] - runs[-1][-1][1] <= RUN_STEP:
            runs[-1].append(pair)
        else:
            runs.append([pair])
    anchors = []
    for run in runs:
        weight = sum(min(_weight(left[i]), _weight(right[j])) for i, j in run)
        first, second = run[0]
        close = abs(_middle(left[first]) - _middle(right[second])) <= CLOSE_SECONDS
        if weight >= 1 and (len(run) > 1 or close):
            anchors.extend(run)
    return anchors


def _said(index, anchors, left, right, last):
    matched = [i for i, j in anchors if j == index]
    if matched:
        return matched[0] <= last
    earlier = [pair for pair in anchors if pair[1] < index]
    later = [pair for pair in anchors if pair[1] > index]
    if later and later[0][0] <= last:
        return True
    if last < 0 or (earlier and earlier[-1][0] >= last):
        return False
    bounds = earlier[-1:] + later[:1]
    shift = sum(_middle(right[j]) - _middle(left[i]) for i, j in bounds) / len(bounds)
    return _middle(right[index]) - shift <= _middle(left[last])


def _drop(segments, count):
    if not count:
        return segments
    kept = []
    for segment in segments:
        words = segment[3]
        if not count or not words:
            kept.append(segment)
        elif count >= len(words):
            count -= len(words)
        else:
            kept.append(_rebuilt(words[count:]))
            count = 0
    return kept


def _lend(words, segments):
    if not words:
        return segments
    first = segments[0] if segments else None
    if first and first[3] and first[3][0][0] - words[-1][1] <= SEAM_TOLERANCE:
        joined = [words[0][0], first[1], " ".join([*(word[2] for word in words), first[2]]), words + first[3]]
        return [joined, *segments[1:]]
    return [_rebuilt(words), *segments]


def _moved(word, offset):
    return [round(word[0] - offset, 3), round(word[1] - offset, 3), word[2]]


def merge(previous, spilled, before, segments, offset, reach):
    horizon = reach + DRIFT_SECONDS
    told = (_moved(word, offset) for segment in previous for word in segment[3])
    said = list(dropwhile(lambda word: word[1] <= -horizon, told))
    left = said + [_moved(word, offset) for word in spilled]
    lent = [list(word) for word in before]
    heard = (word for segment in segments for word in segment[3])
    right = lent + list(takewhile(lambda word: word[0] < horizon, heard))
    anchors = _anchors(_align(left, right), left, right)
    if not anchors:
        return segments
    last = len(said) - 1
    cut = max((index + 1 for index in range(len(right)) if _said(index, anchors, left, right, last)), default=0)
    return _lend(lent[cut:], _drop(segments, max(0, cut - len(lent))))
