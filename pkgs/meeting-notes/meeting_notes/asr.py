import hashlib
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import namedtuple
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import chunks, filters, metrics, overlap, vad

LOG = logging.getLogger(__name__)
CACHE_VERSION = 3
OVERLAP_CACHE_VERSION = 4
LEGACY_CACHE_VERSION = 2
PROMPT_HASH_CHARS = 12
DEVICES = ("vulkan", "cpu")
CPU_THREADS = 4
SILENCE_MAX_DB = -50.0
LOUD_MEAN_DB = -35.0
MIN_WORDS = 6
SLOW_SECONDS = 10.0
PROMPT_MAX_CHARS = 550
TASKPOLICY = "/usr/sbin/taskpolicy"

_WARNED = set()
LiveResult = namedtuple("LiveResult", "done slow")
Span = namedtuple("Span", "chunk offset following end words", defaults=(None, ()))
_VOLUME_RE = re.compile(r"(mean|max)_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB")
_VAD_RE = re.compile(r"Detected\s+(\d+)\s+speech segments")


class AsrError(RuntimeError):
    pass


class UnreadableChunk(AsrError):
    pass


def default_run(argv):
    return subprocess.run(argv, capture_output=True, text=True, check=False)


def glossary_terms(path):
    path = Path(path)
    if not path.is_file():
        return []
    terms = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line.startswith(("- ", "* ", "+ ")):
            continue
        term = line[2:].split(" — ")[0].strip()
        if term and term not in terms:
            terms.append(term)
    return terms


def asr_prompt(cfg, limit=PROMPT_MAX_CHARS):
    terms = glossary_terms(cfg.glossary)
    if not terms:
        return ""
    company = cfg.company
    if cfg.language == "fr":
        place = f" chez {company}," if company else ""
        head, tail = f"Réunion de travail{place} avec {cfg.owner}. Termes : ", "."
    else:
        place = f" at {company}," if company else ""
        head, tail = f"Work meeting{place} with {cfg.owner}. Terms: ", "."
    kept = []
    for term in terms:
        if term in (company, cfg.owner):
            continue
        if len(head) + len(", ".join([*kept, term])) + len(tail) > limit:
            break
        kept.append(term)
    return f"{head}{', '.join(kept)}{tail}"


def low_priority(cfg, argv, platform=sys.platform, exists=os.path.exists):
    if platform.startswith("linux"):
        return ["ionice", "-c3", "nice", "-n19", *argv]
    if platform == "darwin" and exists(TASKPOLICY):
        return [TASKPOLICY, "-b", *argv]
    return ["nice", "-n19", *argv]


def prefilter_argv(cfg, src, wav):
    return [
        cfg.ffmpeg, "-y", "-loglevel", "error", "-i", str(src),
        "-ar", "16000", "-ac", "1",
        "-af", "highpass=f=80", str(wav),
    ]


def prefilter(cfg, src, wav, run=default_run, prefix=()):
    result = run([*prefix, *prefilter_argv(cfg, src, wav)])
    if result.returncode != 0:
        raise AsrError(f"ffmpeg prefilter failed: {result.stderr}")


def device_argv(device, threads):
    if device not in DEVICES:
        raise ValueError(f"whisper device must be one of {DEVICES}, got {device!r}")
    if device == "cpu":
        return ["-ng", "-t", str(threads or CPU_THREADS)]
    return []


def whisper_argv(cfg, wav, prefix, prompt, language, device="vulkan", threads=None):
    return [
        cfg.whisper, "-m", str(cfg.model), "-f", str(wav),
        "--vad", "--vad-model", str(cfg.vad_model), *vad.argv(cfg),
        "--suppress-nst", "-bs", "8", "-bo", "5", "-l", language,
        "--prompt", prompt, "-oj", "-ojf", "-of", str(prefix), "-np",
        *device_argv(device, threads),
    ]


def vad_argv(cfg, wav):
    return [str(cfg.vad_bin), "-vm", str(cfg.vad_model), *vad.argv(cfg), "-np", "-f", str(wav)]


def vad_available(cfg, which=shutil.which):
    return bool(cfg.vad_bin) and which(str(cfg.vad_bin)) is not None


def speech_segments(cfg, wav, run, prefix=()):
    result = run([*prefix, *vad_argv(cfg, wav)])
    if result.returncode != 0:
        raise AsrError(f"whisper-vad-speech-segments failed: {result.stderr}")
    found = _VAD_RE.search(result.stdout or "")
    if not found:
        raise AsrError("whisper-vad-speech-segments printed no segment count")
    return int(found.group(1))


def volume_levels(cfg, path, run, prefix=()):
    argv = [
        *prefix, cfg.ffmpeg, "-hide_banner", "-nostats", "-i", str(path),
        "-af", "volumedetect", "-f", "null", "-",
    ]
    result = run(argv)
    if result.returncode != 0:
        raise UnreadableChunk(f"ffmpeg volumedetect failed: {result.stderr}")
    levels = {}
    for kind, value in _VOLUME_RE.findall((result.stdout or "") + (result.stderr or "")):
        levels[kind] = float("-inf") if value == "-inf" else float(value)
    return levels.get("mean", float("-inf")), levels.get("max", float("-inf"))


def prompt_tag(prompt):
    return "p" + hashlib.sha256(prompt.encode("utf-8")).hexdigest()[:PROMPT_HASH_CHARS]


def _model_name(cfg):
    return Path(cfg.model).name if cfg.model else "none"


def cache_path(cfg, path, prompt, window=None):
    seam = overlap.tag(window)
    version = f"v{CACHE_VERSION}" if seam is None else f"v{OVERLAP_CACHE_VERSION}"
    parts = [Path(path).name, _model_name(cfg), version, vad.tag(cfg), *([seam] if seam else []), prompt_tag(prompt)]
    return Path(cfg.cache_dir) / f"{'.'.join(parts)}.json"


def legacy_cache_path(cfg, path):
    return Path(cfg.cache_dir) / f"{Path(path).name}.{_model_name(cfg)}.v{LEGACY_CACHE_VERSION}.json"


def _cache_candidates(cfg, path, prompt, window=None):
    yield cache_path(cfg, path, prompt, window)
    if not overlap.spliced(window) and vad.historical(cfg):
        yield legacy_cache_path(cfg, path)


def cached(cfg, path, prompt, now=None):
    window = overlap.window(cfg, path, now)
    return any(candidate.is_file() for candidate in _cache_candidates(cfg, path, prompt, window))


def _load_cache(target):
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        return [
            [float(begin), float(end), str(text), [[float(a), float(b), str(w)] for a, b, w in words]]
            for begin, end, text, words in data["segments"]
        ]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


def _read_cache(cfg, path, prompt, window=None):
    for candidate in _cache_candidates(cfg, path, prompt, window):
        hit = _load_cache(candidate)
        if hit is not None:
            return hit
    return None


def _write_cache(cfg, path, prompt, segments, window=None, overhang=None):
    target = cache_path(cfg, path, prompt, window)
    target.parent.mkdir(parents=True, exist_ok=True)
    body = {"segments": segments}
    if overlap.spliced(window):
        body["before"], body["after"] = overhang or ([], [])
    handle, tmp = tempfile.mkstemp(prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(json.dumps(body, ensure_ascii=False))
        os.replace(tmp, target)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


_is_hallucination = filters.is_hallucination


def _words(tokens, start, stop):
    timed = [token.get("offsets", {}) for token in tokens]
    low = min((float(t.get("from", 0)) for t in timed), default=0.0) / 1000.0
    high = max((float(t.get("to", 0)) for t in timed), default=0.0) / 1000.0
    scale = (stop - start) / (high - low) if high > low else 1.0

    def place(value):
        return round(min(stop, max(start, start + (value - low) * scale)), 3)

    words = []
    for token in tokens:
        piece = token.get("text") or ""
        if piece.startswith("[_"):
            continue
        offsets = token.get("offsets", {})
        begin = place(float(offsets.get("from", 0)) / 1000.0)
        end = place(float(offsets.get("to", 0)) / 1000.0)
        stripped = piece.strip()
        if not stripped:
            continue
        glued = not piece.startswith(" ") or not any(ch.isalnum() for ch in stripped)
        if words and glued:
            words[-1][1] = max(words[-1][1], end)
            words[-1][2] += stripped if piece.startswith(" ") else piece
        else:
            words.append([begin, end, stripped])
    return words


def _parse_whisper(prefix):
    try:
        data = json.loads(Path(f"{prefix}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise AsrError(f"whisper output unreadable: {exc}") from exc
    segments = []
    for item in data.get("transcription", []):
        text = (item.get("text") or "").strip()
        if not text or _is_hallucination(text):
            continue
        offsets = item.get("offsets", {})
        begin = float(offsets.get("from", 0)) / 1000.0
        end = float(offsets.get("to", 0)) / 1000.0
        segments.append([begin, end, text, _words(item.get("tokens", []), begin, end)])
    return segments


def _word_count(segments):
    return sum(len(segment[2].split()) for segment in segments)


def _retry_wins(first, retry):
    before, after = _word_count(filters.kept(first)), _word_count(filters.kept(retry))
    return after > before and after >= 2 * before


def _decode(cfg, wav, workdir, prompt, tag, run, prefix, device, threads):
    out = str(Path(workdir) / tag)
    argv = [*prefix, *whisper_argv(cfg, wav, out, prompt, cfg.language, device, threads)]
    result = run(argv)
    if result.returncode != 0:
        raise AsrError(f"whisper failed: {result.stderr}")
    return _parse_whisper(out)


def _neighbour_audio(cfg, neighbour, target, run, prefix, path):
    if neighbour is None:
        return None
    try:
        prefilter(cfg, neighbour, target, run, prefix)
    except AsrError as error:
        LOG.warning("%s decoded without its neighbour %s: %s", Path(path).name, neighbour.name, error)
        return None
    return target


def _window_audio(cfg, path, wav, window, workdir, run, prefix):
    if not overlap.spliced(window):
        return wav, None
    before = _neighbour_audio(cfg, window.before, Path(workdir) / "before.wav", run, prefix, path)
    after = _neighbour_audio(cfg, window.after, Path(workdir) / "after.wav", run, prefix, path)
    if before is None and after is None:
        return wav, None
    joined = Path(workdir) / "window.wav"
    try:
        seam = overlap.splice(wav, before, after, joined, window.seconds)
    except overlap.SpliceError as error:
        raise AsrError(str(error)) from None
    return joined, seam


def resolve_prompt(prompt, path, t0, side):
    return prompt(path, t0, side) if callable(prompt) else prompt


def _chunk_t0(path):
    parsed = chunks.parse(Path(path).name)
    return parsed[2] if parsed else None


def _transcribe(cfg, path, prompt, run, low, device, threads, now=None):
    window = overlap.window(cfg, path, now)
    hit = _read_cache(cfg, path, prompt, window)
    if hit is not None:
        return hit, "cached"
    prefix = low_priority(cfg, []) if low else []
    mean, peak = volume_levels(cfg, path, run, prefix)
    use_vad = vad_available(cfg)
    if not use_vad:
        if cfg.vad_bin not in _WARNED:
            _WARNED.add(cfg.vad_bin)
            LOG.warning("%s not found, falling back to the -50 dB volume threshold", cfg.vad_bin)
        if peak < SILENCE_MAX_DB:
            _write_cache(cfg, path, prompt, [], window)
            return [], "empty"
    with tempfile.TemporaryDirectory(prefix="asr-") as workdir:
        wav = Path(workdir) / "chunk.wav"
        prefilter(cfg, path, wav, run, prefix)
        if use_vad and speech_segments(cfg, wav, run, prefix) == 0:
            _write_cache(cfg, path, prompt, [], window)
            return [], "empty"
        audio, seam = _window_audio(cfg, path, wav, window, workdir, run, prefix)
        decoded = _decode(cfg, audio, workdir, prompt, "first", run, prefix, device, threads)
        segments = overlap.stitch(decoded, seam)
        if _word_count(filters.kept(segments)) < MIN_WORDS and (use_vad or mean > LOUD_MEAN_DB):
            again = _decode(cfg, audio, workdir, "", "retry", run, prefix, device, threads)
            retry = overlap.stitch(again, seam)
            if _retry_wins(segments, retry):
                decoded, segments = again, retry
    _write_cache(cfg, path, prompt, segments, window, overlap.overhang(decoded, seam))
    return segments, "ok"


def _utcnow():
    return datetime.now(timezone.utc)


def _record(cfg, mid, path, side, t0, device, threads, started_at, seconds, outcome, clock=_utcnow):
    if mid is None:
        return
    done_at = clock()
    queued_at = t0 + timedelta(seconds=chunks.CHUNK_SECONDS) if t0 else None
    metrics.record(
        cfg,
        mid,
        kind="asr",
        item=Path(path).name,
        side=side,
        device=device,
        threads=(threads or CPU_THREADS) if device == "cpu" else None,
        queued_at=queued_at,
        started_at=started_at,
        done_at=done_at,
        seconds=seconds,
        lag_s=(done_at - queued_at).total_seconds() if queued_at else None,
        outcome=outcome,
    )


def transcribe_chunk(
    cfg, path, side, prompt, run=default_run, low=False, timer=time.monotonic,
    device="vulkan", threads=None, mid=None, clock=_utcnow, now=None,
):
    t0 = _chunk_t0(path)
    text = resolve_prompt(prompt, Path(path), t0, side)
    started_at = clock()
    started = timer()
    try:
        segments, outcome = _transcribe(cfg, path, text, run, low, device, threads, now)
    except AsrError:
        _record(cfg, mid, path, side, t0, device, threads, started_at, timer() - started, "failed", clock)
        raise
    elapsed = 0.0 if outcome == "cached" else timer() - started
    _record(cfg, mid, path, side, t0, device, threads, started_at, elapsed, outcome, clock)
    return segments, elapsed


def live_pass(cfg, start, prompt, should_stop, run=default_run, clock=None, mid=None):
    clock = clock or (lambda: datetime.now(timezone.utc))
    now = clock()
    done = 0
    for path in chunks.meeting_chunks(cfg.audio_dir, start, now):
        parsed = chunks.parse(path.name)
        if not parsed:
            continue
        _, side, t0 = parsed
        if should_stop():
            break
        if not chunks.is_complete(t0, path, now) or not overlap.settled(cfg, path, t0, now):
            continue
        text = resolve_prompt(prompt, path, t0, side)
        if cached(cfg, path, text, now):
            continue
        before = clock()
        try:
            transcribe_chunk(
                cfg, path, side, text, run, low=True,
                device=cfg.live_device, threads=cfg.live_threads, mid=mid, now=now,
            )
        except AsrError:
            continue
        done += 1
        if (clock() - before).total_seconds() > SLOW_SECONDS:
            return LiveResult(done, True)
    return LiveResult(done, False)


def available(cfg, which=shutil.which):
    if not which(cfg.whisper) or not which(cfg.ffmpeg):
        return False
    return all(p is not None and Path(p).is_file() for p in (cfg.model, cfg.vad_model))


def _plain_words(raw):
    return [[float(begin), float(end), str(word)] for begin, end, word in raw]


def overhang(cfg, path, prompt, window):
    if not overlap.spliced(window):
        return [], []
    try:
        data = json.loads(cache_path(cfg, path, prompt, window).read_text(encoding="utf-8"))
        return _plain_words(data.get("before", [])), _plain_words(data.get("after", []))
    except (OSError, ValueError, TypeError, AttributeError):
        return [], []


def seamed(cfg, path, t0, prompt, segments, done):
    window = overlap.window(cfg, path)
    before, after = overhang(cfg, path, prompt, window)
    previous = done.get(window.before.name) if window.before is not None else None
    if previous is not None:
        earlier, spilled, start = previous
        offset = (t0 - start).total_seconds()
        segments = overlap.merge(earlier, spilled, before, segments, offset, window.seconds)
    done[Path(path).name] = (segments, after, t0)
    return segments


def rejected_rows(t0, side, segments, kept):
    survivors = {id(segment) for segment in kept}
    return [
        {
            "at": (t0 + timedelta(seconds=segment[0])).astimezone().strftime("%H:%M:%S"),
            "side": side,
            "text": segment[2],
            "reason": filters.reason(segment) or "filtered",
        }
        for segment in segments
        if id(segment) not in survivors
    ]


def transcribe(
    cfg, start, end, prompt, run=default_run, available=available, floor=None, skipped=None, spans=None, mid=None,
    rejected=None,
):
    if not available(cfg):
        return None
    paths = chunks.meeting_chunks(cfg.audio_dir, start, end, floor=floor)
    if not paths:
        return None
    rows, done = [], {}
    for path in paths:
        parsed = chunks.parse(path.name)
        if not parsed:
            continue
        _, side, t0 = parsed
        text = resolve_prompt(prompt, path, t0, side)
        try:
            segments, _ = transcribe_chunk(
                cfg, path, side, text, run, device=cfg.asr_device, threads=cfg.asr_threads, mid=mid,
            )
        except UnreadableChunk as error:
            LOG.warning("skipping unreadable chunk %s: %s", path.name, error)
            if skipped is not None:
                skipped.append(path.name)
            continue
        segments = seamed(cfg, path, t0, text, segments, done)
        kept = filters.segments(cfg, path, side, segments)
        if rejected is not None and kept is not segments:
            rejected.extend(rejected_rows(t0, side, segments, kept))
        segments = kept
        for index, (begin, end, text, words) in enumerate(segments):
            following = segments[index + 1][0] if index + 1 < len(segments) else None
            span = Span(path.name, begin, following, end, tuple(tuple(word) for word in words))
            rows.append((t0 + timedelta(seconds=begin), side, text, span))
    rows.sort(key=lambda row: (row[0], row[1]))
    if spans is not None:
        spans.extend(row[3] for row in rows)
    return [row[:3] for row in rows]


def prune_cache(cfg, days, now=None):
    directory = Path(cfg.cache_dir)
    if not directory.is_dir():
        return 0
    cutoff = (now or datetime.now(timezone.utc)).timestamp() - days * 86400
    removed = 0
    for entry in directory.iterdir():
        if entry.is_file() and entry.stat().st_mtime < cutoff:
            entry.unlink()
            removed += 1
    return removed
