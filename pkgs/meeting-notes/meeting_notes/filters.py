import logging
import math
import re
from pathlib import Path

LOG = logging.getLogger(__name__)

HALLUCINATIONS = frozenset(
    {
        "merci d'avoir regardé cette vidéo",
        "merci d'avoir regardé la vidéo",
        "merci d'avoir regardé",
        "sous-titrage st' 501",
        "sous-titrage société radio-canada",
        "thanks for watching",
        "thank you for watching",
        "...",
    }
)
HALLUCINATION_MARKERS = ("amara.org", "bit.ly")
HALLUCINATION_PHRASES = ("follow me", "sous-titrage", "réalisé par")
PHRASE_MAX_WORDS = 15

STACKED_WORDS = 3
STACKED_SPAN = 0.1
SHORT_SECONDS = 0.5
SHORT_WORDS = 4
DENSE_WORDS_PER_SECOND = 10.0
DENSE_MIN_WORDS = 6

MIC_SIDE = "me"
LEVEL_WINDOW = 0.05
SAMPLE_RATE = 16000
SILENT_DB = -120.0

_EDGE_RE = re.compile(r"^[\W_]+|[\W_]+$")


def _normalize(text):
    return " ".join(_EDGE_RE.sub("", text.strip().lower()).split())


def is_hallucination(text):
    lowered = text.strip().lower()
    norm = _normalize(text)
    if norm in HALLUCINATIONS or lowered in HALLUCINATIONS:
        return True
    if any(marker in lowered for marker in HALLUCINATION_MARKERS):
        return True
    return len(norm.split()) <= PHRASE_MAX_WORDS and any(phrase in norm for phrase in HALLUCINATION_PHRASES)


def _stacked(words):
    if len(words) < STACKED_WORDS:
        return False
    span = max(float(word[1]) for word in words) - min(float(word[0]) for word in words)
    return span < STACKED_SPAN


def reason(segment):
    begin, end, text, words = segment
    count = len(text.split())
    seconds = float(end) - float(begin)
    if is_hallucination(text):
        return "hallucination"
    if count and seconds <= 0:
        return "zero-duration"
    if _stacked(words):
        return "stacked"
    if seconds < SHORT_SECONDS and count >= SHORT_WORDS:
        return "short"
    if count >= DENSE_MIN_WORDS and count / seconds > DENSE_WORDS_PER_SECOND:
        return "dense"
    return None


def kept(segments):
    return [segment for segment in segments if reason(segment) is None]


def segments(cfg, path, side, segments):
    found = [(segment, reason(segment)) for segment in segments]
    if all(why is None for _, why in found):
        return segments
    for segment, why in found:
        if why is not None:
            LOG.info("%s: dropped segment at %.2f s (%s): %s", Path(path).name, segment[0], why, segment[2])
    return [segment for segment, why in found if why is None]


def _interval(span):
    if span.words:
        return min(float(word[0]) for word in span.words), max(float(word[1]) for word in span.words)
    stop = span.end if span.end is not None else span.following
    if stop is None:
        return None
    return float(span.offset), float(stop)


def peak_db(samples, begin, end, rate=SAMPLE_RATE, window=LEVEL_WINDOW):
    import numpy as np

    size = max(1, int(round(window * rate)))
    first = max(0, int(math.floor(begin * rate)))
    last = min(len(samples), max(int(math.ceil(end * rate)), first + size))
    if last <= first:
        return None
    piece = np.asarray(samples[first:last], dtype=np.float64)
    count = math.ceil(len(piece) / size)
    padded = np.zeros(count * size)
    padded[: len(piece)] = piece
    lengths = np.full(count, size, dtype=np.float64)
    lengths[-1] = len(piece) - (count - 1) * size
    peak = float(np.sqrt((padded.reshape(count, size) ** 2).sum(axis=1) / lengths).max())
    return 20 * math.log10(peak) if peak > 0 else SILENT_DB


def _default_decode(cfg):
    from . import diarize

    return lambda path: diarize.decode_chunk(cfg, path)


def _samples(cfg, chunk, decode, decoded):
    if chunk not in decoded:
        try:
            decoded[chunk] = decode(Path(cfg.audio_dir) / chunk)
        except Exception as error:
            LOG.warning("mic level of %s unreadable, keeping its lines: %s", chunk, error)
            decoded[chunk] = None
    return decoded[chunk]


def mic_level(cfg, span, decode, decoded):
    if span is None or not getattr(span, "chunk", None):
        return None
    interval = _interval(span)
    if interval is None:
        return None
    samples = _samples(cfg, span.chunk, decode, decoded)
    if samples is None:
        return None
    try:
        return peak_db(samples, *interval)
    except Exception as error:
        LOG.warning("mic level of %s failed, keeping the line: %s", span.chunk, error)
        return None


def _dropped(line, level):
    return {
        "at": line[0].astimezone().strftime("%H:%M:%S"),
        "side": line[1],
        "text": line[2],
        "reason": "mic-silent",
        "level_db": round(level, 1),
    }


def lines(cfg, lines, spans, decode=None):
    if len(spans) != len(lines) or not any(line[1] == MIC_SIDE for line in lines):
        return lines, spans, []
    decode = decode or _default_decode(cfg)
    decoded = {}
    kept_lines, kept_spans, dropped = [], [], []
    for line, span in zip(lines, spans):
        level = mic_level(cfg, span, decode, decoded) if line[1] == MIC_SIDE else None
        if level is not None and level < cfg.mic_floor_db:
            LOG.info("dropped mic line at %s, peak %.1f dB under %.1f dB: %s", line[0], level, cfg.mic_floor_db, line[2])
            dropped.append(_dropped(line, level))
            continue
        kept_lines.append(line)
        kept_spans.append(span)
    if not dropped:
        return lines, spans, []
    return kept_lines, kept_spans, dropped
