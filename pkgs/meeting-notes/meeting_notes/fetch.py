import json
import logging
import os
import subprocess
from datetime import datetime, timedelta, timezone
from itertools import groupby

from . import asr as asr_module
from . import diarize as diarize_module
from . import filters, ocr_gpu, prompts, state
from . import screen as screen_module

LOG = logging.getLogger(__name__)
OCR_TIMEOUT = 120
RAPIDOCR_SCRIPT = (
    "import sys\n"
    "from rapidocr import RapidOCR\n"
    "engine = RapidOCR(params={'Global.log_level': 'error',"
    " 'EngineConfig.onnxruntime.intra_op_num_threads': int(sys.argv[2]),"
    " 'EngineConfig.onnxruntime.inter_op_num_threads': 1})\n"
    "print('\\n'.join(engine(sys.argv[1]).txts or ()))\n"
)
LINE_LIMIT = 1500
SENTENCE_END = (".", "?", "!", "\u2026")
PAUSE_END = (",", ";", ":")


def _parse(text):
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def _write(path, text):
    path.write_text(text, encoding="utf-8")


def units(text):
    return len(text.encode("utf-16-le")) // 2


def _rank(text, start, index, marks):
    tail = text[start:index].rstrip()[-1:]
    if tail in SENTENCE_END:
        return 2
    if tail in PAUSE_END or index in marks:
        return 1
    return 0


def _fit(text, start, budget):
    low, high = start, len(text)
    while low < high:
        middle = (low + high + 1) // 2
        if units(text[start:middle]) <= budget:
            low = middle
        else:
            high = middle - 1
    return low


def cuts(text, budget, marks=()):
    marks = set(marks)
    pieces = []
    start = 0
    while True:
        while pieces and start < len(text) and text[start] == " ":
            start += 1
        if pieces and start >= len(text):
            return pieces
        end = _fit(text, start, budget)
        if end >= len(text):
            pieces.append((start, len(text)))
            return pieces
        end = max(end, start + 1)
        spaces = [index for index in range(start + 1, end + 1) if text[index] == " "]
        floor = start + (end - start) // 2
        best = None
        for rank in (2, 1):
            found = [index for index in spaces if index >= floor and _rank(text, start, index, marks) >= rank]
            if found:
                best = found[-1]
                break
        if best is None:
            best = spaces[-1] if spaces else end
        pieces.append((start, best))
        start = best


def _moment(segments, offset):
    begin, size, when, until = segments[0]
    for segment in segments:
        if segment[0] <= offset:
            begin, size, when, until = segment
    if offset <= begin or until is None or size == 0:
        return when
    span = max(0.0, (until - when).total_seconds())
    return when + timedelta(seconds=span * min(1.0, (offset - begin) / size))


def _transcript(lines):
    lines = list(lines or [])
    following = [line[0] for line in lines[1:]] + [None]
    rows = []
    position = 0
    for side, group in groupby(lines, key=lambda line: line[1]):
        group = list(group)
        budget = LINE_LIMIT - units(f"[00:00:00] {side} | ")
        segments, offset = [], 0
        for index, line in enumerate(group):
            segments.append((offset, len(line[2]), line[0], following[position + index]))
            offset += len(line[2]) + 1
        position += len(group)
        text = " ".join(line[2] for line in group)
        marks = {begin - 1 for begin, _, _, _ in segments[1:]}
        for start, end in cuts(text, budget, marks):
            stamp = _moment(segments, start).astimezone().strftime("%H:%M:%S")
            piece = text[start:end] if end == len(text) else text[start:end].rstrip()
            rows.append(f"[{stamp}] {side} | {piece}")
    return "".join(row + "\n" for row in rows)


def bounded(text, limit=None):
    limit = LINE_LIMIT if limit is None else limit
    rows = []
    for line in text.splitlines():
        if units(line) <= limit:
            rows.append(line)
        else:
            rows.extend(line[start:end].rstrip() for start, end in cuts(line, limit))
    return "".join(row + "\n" for row in rows)


def ocr_argv(cfg, path):
    if cfg.ocr_engine in ("rapidocr", "rapidocr-gpu"):
        return [cfg.rapidocr_python, "-c", RAPIDOCR_SCRIPT, str(path), str(cfg.ocr_threads)]
    return [cfg.tesseract, str(path), "stdout", "-l", cfg.ocr_languages]


def ocr_env(cfg):
    env = dict(os.environ)
    if cfg.ocr_engine == "tesseract":
        env["OMP_THREAD_LIMIT"] = "1"
    return env


def ocr_image(cfg, path, gpu=None):
    if cfg.ocr_engine == "rapidocr-gpu":
        return (gpu or ocr_gpu.client)(cfg).read(path)
    try:
        result = subprocess.run(
            ["nice", "-n", "10", *ocr_argv(cfg, path)],
            capture_output=True,
            text=True,
            env=ocr_env(cfg),
            timeout=OCR_TIMEOUT,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    return result.stdout


def _screen(cfg, meeting, start, end, screenpipe, ocr):
    if meeting.get("backend") == "screenpipe":
        items = screenpipe.search_screen(cfg, start, end) or []
        return "".join(f"{item}\n" for item in items)
    return screen_module.render(cfg, meeting, start, end, ocr)


def _speakers(cfg, mid, lines, spans, speakers):
    try:
        return speakers(cfg, mid, lines, spans)
    except Exception as error:
        LOG.warning("diarization of %s crashed, keeping plain others: %s", mid, error)
        return lines, {"status": "failed", "reason": f"{type(error).__name__}: {error}"}


def fetch(cfg, mid, asr=asr_module, screenpipe=None, ocr=ocr_image, speakers=diarize_module.relabel):
    with state.locked(cfg.state_path) as st:
        meeting = dict(st["meetings"][mid])
        floor = state.previous_end(st, mid)
    if screenpipe is None and meeting.get("backend") == "screenpipe":
        from . import screenpipe as screenpipe_module

        screenpipe = screenpipe_module
    start = _parse(meeting["start"])
    end = _parse(meeting["end"])
    out = cfg.meeting_dir(mid)
    out.mkdir(parents=True, exist_ok=True)
    skipped = []
    spans = []
    rejected = []
    if meeting.get("backend") != "screenpipe":
        screen_module.process_all(cfg, mid, ocr)
    prompt = prompts.chunk_prompt(cfg, asr.asr_prompt(cfg), mid)
    lines = asr.transcribe(
        cfg, start, end, prompt, floor=floor, skipped=skipped, spans=spans, mid=mid, rejected=rejected,
    )
    meta = {**meeting, "owner": cfg.owner, "transcript_source": "local" if lines else "none"}
    if skipped:
        meta["skipped_chunks"] = skipped
    dropped = []
    if lines:
        lines, spans, dropped = filters.lines(cfg, lines, spans)
    gate = screen_module.open_gate(cfg, mid) if meeting.get("backend") != "screenpipe" else None
    if gate is not None and lines:
        gate.add_cues([(line[0], line[2]) for line in lines], "transcript")
    if rejected or dropped:
        meta["filtered"] = rejected + dropped
    if lines:
        lines, meta["diarization"] = _speakers(cfg, mid, lines, spans, speakers)
    _write(out / "meta.json", json.dumps(meta, indent=2, sort_keys=True))
    _write(out / "transcript.txt", _transcript(lines))
    _write(out / "screen.txt", bounded(_screen(cfg, meeting, start, end, screenpipe, ocr)))
    _write(out / "fetched.ok", "")
    return out
