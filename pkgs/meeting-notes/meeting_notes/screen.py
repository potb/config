import logging
import os
import re
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from . import chunks, contracts, metrics
from . import gate as gate_module
from .asr import low_priority

LOG = logging.getLogger(__name__)
THUMB_SHAPE = (90, 160)
PIXEL_DELTA = 24
CHANGED_SHARE = 0.02
ENCODE_TIMEOUT = 30
LUMA = np.array([0.299, 0.587, 0.114], dtype=np.float32)
GATE_WIDTH = 640
BACKGROUND_DARK = 48
BACKGROUND_SHARE = 0.3
BACKGROUND_TOLERANCE = 4
ERODE_SIZE = 9
SOBEL_MIN = 200
WHITE_LEVEL = 235
SKIP_TEXT = "grid\n"
NAME_RE = re.compile(
    r"^(?P<ts>\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:\.(?P<ms>\d{3}))?\.(?P<ext>[A-Za-z]+)$"
)


def default_run(argv, data):
    try:
        return subprocess.run(argv, input=data, capture_output=True, timeout=ENCODE_TIMEOUT, check=False)
    except subprocess.TimeoutExpired as error:
        return subprocess.CompletedProcess(argv, 124, b"", str(error).encode())


def capture_stem(moment):
    moment = moment.astimezone(timezone.utc)
    return f"{moment.strftime(chunks.TS_FORMAT)}.{moment.microsecond // 1000:03d}"


def capture_name(moment, ext):
    return f"{capture_stem(moment)}.{ext}"


def capture_time(path):
    match = NAME_RE.match(Path(path).name)
    if not match:
        return None
    moment = datetime.strptime(match["ts"], chunks.TS_FORMAT).replace(tzinfo=timezone.utc)
    return moment.replace(microsecond=int(match["ms"] or 0) * 1000)


def _fields(data, count):
    fields, pos = [], 0
    while len(fields) < count:
        while pos < len(data) and data[pos : pos + 1].isspace():
            pos += 1
        if data[pos : pos + 1] == b"#":
            pos = data.index(b"\n", pos) + 1
            continue
        end = pos
        while end < len(data) and not data[end : end + 1].isspace():
            end += 1
        if end == pos:
            raise ValueError("truncated PPM header")
        fields.append(data[pos:end])
        pos = end
    return fields, pos + 1


def read_ppm(path):
    return decode_ppm(Path(path).read_bytes())


def encode_ppm(pixels):
    pixels = np.ascontiguousarray(pixels, dtype=np.uint8)
    height, width = pixels.shape[:2]
    return f"P6\n{width} {height}\n255\n".encode() + pixels.tobytes()


def decode_ppm(data):
    if not data:
        raise ValueError("empty PPM")
    fields, offset = _fields(data, 4)
    if fields[0] != b"P6":
        raise ValueError(f"not a binary PPM: {fields[0]!r}")
    width, height, depth = (int(field) for field in fields[1:])
    if depth != 255 or width < 1 or height < 1:
        raise ValueError(f"unsupported PPM {width}x{height} depth {depth}")
    if len(data) - offset < width * height * 3:
        raise ValueError("truncated PPM data")
    return np.frombuffer(data, np.uint8, width * height * 3, offset).reshape(height, width, 3)


def _edges(size, parts):
    return np.linspace(0, size, parts + 1).astype(np.int64)


def luma(pixels):
    return pixels.astype(np.float32) @ LUMA


def _shrink(gray, rows, cols):
    row_edges, col_edges = _edges(gray.shape[0], rows), _edges(gray.shape[1], cols)
    sums = np.add.reduceat(np.add.reduceat(gray, row_edges[:-1], axis=0), col_edges[:-1], axis=1)
    return sums / np.outer(np.diff(row_edges), np.diff(col_edges))


def _centres(size, parts):
    edges = _edges(size, parts)
    return (edges[:-1] + edges[1:]) // 2


def _thumb(gray):
    height, width = gray.shape
    rows, cols = THUMB_SHAPE
    if height < rows or width < cols:
        picked = gray[np.ix_(_edges(height - 1, rows - 1), _edges(width - 1, cols - 1))]
        return np.rint(picked).astype(np.uint8)
    return np.rint(_shrink(gray, rows, cols)).astype(np.uint8)


def thumbnail(pixels):
    return _thumb(luma(pixels))


def _background(color):
    ring = np.concatenate([color[0], color[-1], color[:, 0], color[:, -1]])
    dark = ring[ring.max(axis=1) <= BACKGROUND_DARK]
    if len(dark) < BACKGROUND_SHARE * len(ring):
        return None
    values, counts = np.unique(dark, axis=0, return_counts=True)
    return values[counts.argmax()].astype(np.int16)


def gate_scores(pixels, gray, crop_top, crop_bottom):
    from scipy import ndimage

    height, width = gray.shape
    if width > GATE_WIDTH:
        rows = max(1, int(round(height * GATE_WIDTH / width)))
        small = _shrink(gray, rows, GATE_WIDTH)
        color = pixels[np.ix_(_centres(height, rows), _centres(width, GATE_WIDTH))]
    else:
        small, color = gray, pixels
    top, bottom = int(small.shape[0] * crop_top), int(small.shape[0] * crop_bottom)
    small, color = small[top:bottom], color[top:bottom]
    if small.size == 0:
        return 0.0, 0.0
    background = _background(color)
    if background is None:
        content = np.ones(small.shape, dtype=bool)
    else:
        content = np.abs(color.astype(np.int16) - background).max(axis=2) > BACKGROUND_TOLERANCE
    if not content.any():
        return 0.0, 0.0
    white = float((content & (small > WHITE_LEVEL)).mean())
    inner = ndimage.minimum_filter(content.view(np.uint8), size=ERODE_SIZE, mode="nearest").astype(bool)
    strong = np.maximum(
        np.abs(ndimage.sobel(small, axis=1, mode="mirror")),
        np.abs(ndimage.sobel(small, axis=0, mode="mirror")),
    ) > SOBEL_MIN
    count = int(inner.sum())
    edge = float((strong & inner).sum() / count) if count else 0.0
    return edge, white


def changed_share(previous, current):
    if previous is None or previous.shape != current.shape:
        return 1.0
    delta = np.abs(current.astype(np.int16) - previous.astype(np.int16))
    return float((delta > PIXEL_DELTA).mean())


def changed(previous, current):
    return changed_share(previous, current) >= CHANGED_SHARE


def encode_argv(cfg, target):
    if cfg.capture_format == "webp":
        return [cfg.cwebp, "-quiet", "-lossless", "-z", "1", "-o", str(target), "--", "-"]
    return [
        cfg.ffmpeg, "-loglevel", "error", "-y", "-f", "ppm_pipe", "-i", "-",
        "-compression_level", "1", str(target),
    ]


def _store(path, data):
    scratch = path.with_name(f".{path.name}.tmp")
    scratch.write_bytes(data)
    os.replace(scratch, path)
    return path


def encode(cfg, directory, stem, data, run=default_run):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / f"{stem}.{cfg.capture_format}"
    scratch = directory / f".{target.name}"
    try:
        result = run(low_priority(cfg, encode_argv(cfg, scratch)), data)
    except OSError as error:
        LOG.warning("could not encode %s: %s", target.name, error)
        result = None
    if result is None or result.returncode != 0 or not scratch.is_file():
        LOG.warning("encoding %s failed, keeping the raw capture", target.name)
        scratch.unlink(missing_ok=True)
        return _store(directory / f"{stem}.ppm", data)
    os.replace(scratch, target)
    return target


def _now():
    return datetime.now(timezone.utc)


def _record(cfg, mid, kind, item, started_at, seconds, outcome, queued_at=None, clock=_now, **extra):
    if mid is None:
        return
    done_at = clock()
    metrics.record(
        cfg, mid, kind=kind, item=item, queued_at=queued_at, started_at=started_at, done_at=done_at,
        seconds=seconds, lag_s=(done_at - queued_at).total_seconds() if queued_at else None, outcome=outcome,
        **extra,
    )


def keep(cfg, mid, moment, data, previous, run=default_run, timer=time.monotonic, gate=None):
    stem = capture_stem(moment)
    started_at, started = _now(), timer()
    try:
        pixels = decode_ppm(data)
        gray = luma(pixels)
    except ValueError as error:
        LOG.warning("unreadable capture %s: %s", stem, error)
        _record(cfg, mid, "dedup", stem, started_at, timer() - started, "failed")
        return None, previous
    current = _thumb(gray)
    fresh = changed(previous, current)
    fields = {}
    if gate is not None:
        scores = gate_scores(pixels, gray, *cfg.ocr_gate_crop)
        fields = gate.observe(moment, stem, fresh, *scores)
    if not fresh:
        _record(cfg, mid, "dedup", stem, started_at, timer() - started, "duplicate", **fields)
        return None, previous
    kept = encode(cfg, cfg.screens_dir(mid), stem, data, run)
    _record(cfg, mid, "dedup", kept.name, started_at, timer() - started, "changed", **fields)
    return kept, current


def _write(path, text):
    _store(path, text.encode("utf-8"))


def _normal(text):
    return [line.strip() for line in (text or "").splitlines() if line.strip()]


def has_text(text):
    return bool(_normal(text))


def captures(directory):
    found = []
    for entry in Path(directory).iterdir():
        moment = capture_time(entry)
        if moment is not None and contracts.is_capture(entry):
            found.append((moment, entry.name, entry))
    return [(moment, entry) for moment, _, entry in sorted(found)]


def witness(capture):
    if contracts.dup_witness(capture).exists():
        return "duplicate", None
    try:
        return "text", contracts.ocr_witness(capture).read_text(encoding="utf-8")
    except OSError:
        pass
    if contracts.skip_witness(capture).exists():
        return "skipped", None
    return None, None


def open_gate(cfg, mid):
    return gate_module.Gate(cfg, mid) if cfg.ocr_gate else None


def _decide(gate, capture):
    moment = capture_time(capture)
    if gate is None or moment is None:
        return gate_module.CONTENT
    return gate.decide(moment, Path(capture).stem)


def reopen(capture, gate):
    if _decide(gate, capture) is None:
        return False
    contracts.skip_witness(capture).unlink(missing_ok=True)
    return True


def latch(gate, moment, kind, text, previous):
    if gate is None:
        return
    if kind == "text":
        gate.observe(moment, text or "")
    elif kind == "duplicate" and previous:
        gate.observe(moment, previous[1])


def process(
    cfg, capture, ocr, previous=None, mid=None, timer=time.monotonic, clock=_now, queued_at=None, gate=None,
):
    capture = Path(capture)
    kind, text = witness(capture)
    if kind == "skipped" and reopen(capture, gate):
        kind = None
    if kind is not None:
        return kind, text
    extra = {}
    if gate is not None:
        reason = _decide(gate, capture)
        if reason is None:
            _write(contracts.skip_witness(capture), SKIP_TEXT)
            _record(cfg, mid, "ocr", capture.name, clock(), 0.0, "skipped", queued_at, clock, reason=gate_module.GRID)
            return "skipped", None
        extra["reason"] = reason
    started_at, started = clock(), timer()
    text = ocr(cfg, capture)
    if text is None:
        _record(cfg, mid, "ocr", capture.name, started_at, timer() - started, "failed", queued_at, clock, **extra)
        return "failed", None
    lines = _normal(text)
    if lines and previous is not None and lines == _normal(previous[1]):
        _write(contracts.dup_witness(capture), previous[0].name + "\n")
        _record(cfg, mid, "ocr", capture.name, started_at, timer() - started, "duplicate", queued_at, clock, **extra)
        return "duplicate", None
    body = "".join(f"{line}\n" for line in lines)
    _write(contracts.ocr_witness(capture), body)
    outcome = "ok" if lines else "empty"
    _record(cfg, mid, "ocr", capture.name, started_at, timer() - started, outcome, queued_at, clock, **extra)
    return "text", body


def process_all(cfg, mid, ocr):
    directory = cfg.screens_dir(mid)
    if not directory.is_dir():
        return []
    gate = open_gate(cfg, mid)
    rows, previous = [], None
    for moment, capture in captures(directory):
        kind, text = process(cfg, capture, ocr, previous, mid, gate=gate)
        latch(gate, moment, kind, text, previous)
        rows.append((moment, capture, kind, text))
        if kind == "text" and _normal(text):
            previous = (capture, text)
    return rows


def _clock(moment):
    return moment.astimezone().time().replace(microsecond=0)


def blocks(rows):
    seen = set()
    out = []
    for moment, _, kind, text in rows:
        clock = _clock(moment)
        lines = _normal(text) if kind == "text" else []
        fresh = [line for line in dict.fromkeys(lines) if line not in seen]
        seen.update(fresh)
        if fresh or (kind in ("text", "failed") and not lines):
            out.append(contracts.ScreenBlock(clock, None, tuple(fresh)))
        elif out and out[-1].end is not None:
            out[-1] = out[-1]._replace(end=clock)
        else:
            out.append(contracts.ScreenBlock(clock, clock, ()))
    return out


def render(cfg, meeting, start, end, ocr):
    return contracts.render_screen(blocks(process_all(cfg, meeting["id"], ocr)))
