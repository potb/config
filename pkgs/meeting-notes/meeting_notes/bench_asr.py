import json
import math
import os
import random
import re
import sys
import tempfile
import time
from dataclasses import dataclass, replace
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from pathlib import Path

from . import asr, bench, chunks, filters, overlap, prompts, screen, state, vad
from .config import Config
from .fetch import ocr_image

DEFAULT_VARIANTS = ("A:vt=0.6,overlap=0", f"AO:vt=0.6,overlap={overlap.OVERLAP_SECONDS:g}")
KEYS = ("vt", "vp", "overlap", "model", "device", "threads", "screen")
SWITCHES = {"on": True, "1": True, "off": False, "0": False}
SIDES = ("me", "others")
WINDOW_SECONDS = 30
SECONDS_RATIO_MAX = 1.3
CONTEXT_WORDS = 2
MERGE_SECONDS = 2.0
CLIP_MARGIN = 1.0
P95 = 0.95
FIXTURES = Path("pkgs/meeting-notes/tests/fixtures/bench_asr")
NAME_RE = re.compile(r"^[A-Za-z0-9_-]+$")
SPEECH_RE = re.compile(r"Speech segment \d+: start = ([\d.]+), end = ([\d.]+)")
NOISE_RE = re.compile(r"[^\w' ]+")
STORE_HASH_RE = re.compile(r"^[0-9a-z]{32}-")


class BenchError(ValueError):
    pass


@dataclass(frozen=True)
class Variant:
    name: str
    vad: tuple
    model: Path
    device: str
    threads: int
    screen: bool = False
    overlap: float = overlap.OVERLAP_SECONDS

    def config(self, cfg, out):
        return replace(
            cfg, vad=self.vad, model=self.model, screen_terms=self.screen, asr_overlap=self.overlap,
            asr_cache_dir=Path(out) / self.name / "cache",
        )


def _parse_time(text):
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def _clock(moment):
    return moment.astimezone().strftime("%H:%M:%S")


def resolve_model(cfg, value):
    named = dict(cfg.models)
    if value in named:
        return Path(named[value])
    if cfg.model is not None:
        current = Path(cfg.model).name
        if current == f"ggml-{value}.bin" or current.endswith(f"-ggml-{value}.bin"):
            return Path(cfg.model)
    candidate = Path(value).expanduser()
    if "/" in value and candidate.is_file():
        return candidate
    known = ", ".join(named) or "none"
    raise BenchError(f"unknown model {value!r}: give a file, or a name listed in MEETING_NOTES_MODELS ({known})")


def parse_variant(cfg, spec, device=None, threads=None):
    name, _, body = spec.partition(":")
    if not NAME_RE.match(name):
        raise BenchError(f"variant name must be letters, digits, - or _, got {name!r}")
    values = {}
    for item in (part.strip() for part in body.split(",")):
        if not item:
            continue
        key, sep, value = item.partition("=")
        if not sep or key.strip() not in KEYS:
            raise BenchError(f"variant {name}: unknown setting {item!r}, use {', '.join(KEYS)}")
        values[key.strip()] = value.strip()
    try:
        if "vt" in values or "vp" in values:
            setting = (vad.parse_threshold(values.get("vt", vad.setting(cfg)[0])), vad.parse_pad(values.get("vp")))
        else:
            setting = tuple(vad.setting(cfg))
        seconds = overlap.parse_seconds(values["overlap"]) if "overlap" in values else overlap.seconds(cfg)
        count = int(values["threads"]) if "threads" in values else (threads or cfg.asr_threads)
    except ValueError as error:
        raise BenchError(f"variant {name}: {error}") from None
    if count < 1:
        raise BenchError(f"variant {name}: threads must be 1 or more, got {count}")
    chosen = values.get("device") or device or cfg.asr_device
    if chosen not in asr.DEVICES:
        raise BenchError(f"variant {name}: device must be one of {asr.DEVICES}, got {chosen!r}")
    if "model" in values:
        model = resolve_model(cfg, values["model"])
    elif cfg.model is not None:
        model = Path(cfg.model)
    else:
        raise BenchError("no whisper model: MEETING_NOTES_MODEL is not set")
    switch = values.get("screen", "off")
    if switch not in SWITCHES:
        raise BenchError(f"variant {name}: screen must be on or off, got {switch!r}")
    return Variant(name, setting, model, chosen, count, SWITCHES[switch], seconds)


def variants(cfg, specs, device=None, threads=None):
    found = [parse_variant(cfg, spec, device, threads) for spec in (specs or DEFAULT_VARIANTS)]
    names = [variant.name for variant in found]
    repeated = sorted({name for name in names if names.count(name) > 1})
    if repeated:
        raise BenchError(f"variant names repeat: {', '.join(repeated)}")
    return found


def _moment(raw):
    try:
        moment = datetime.fromisoformat(str(raw))
    except ValueError:
        raise BenchError(f"expectation time {raw!r} is not ISO 8601") from None
    if moment.tzinfo is None:
        raise BenchError(f"expectation time {raw!r} has no time zone")
    return moment


def parse_expectations(data):
    if not isinstance(data, dict):
        raise BenchError("expectations must be a JSON object")
    window = data.get("window_seconds", WINDOW_SECONDS)
    if isinstance(window, bool) or not isinstance(window, (int, float)) or window < 0:
        raise BenchError(f"expectations: window_seconds must be a positive number, got {window!r}")
    parsed = {"window_seconds": window}
    for kind in ("present", "absent"):
        items = data.get(kind, [])
        if not isinstance(items, list):
            raise BenchError(f"expectations: {kind} must be a list")
        rows = []
        for item in items:
            if not isinstance(item, dict) or not str(item.get("text") or "").strip() or "at" not in item:
                raise BenchError(f"expectations: each {kind} item needs a text and an at time, got {item!r}")
            side = item.get("side")
            if side is not None and side not in SIDES:
                raise BenchError(f"expectations: side must be one of {SIDES}, got {side!r}")
            rows.append({"text": str(item["text"]), "at": _moment(item["at"]), "side": side})
        parsed[kind] = rows
    return parsed


def load_expectations(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise BenchError(f"expectations {path}: {error}") from None
    return parse_expectations(data)


def default_expectations(cfg, mid):
    if cfg.glossary_repo is None:
        return None
    path = Path(cfg.glossary_repo) / FIXTURES / f"{mid}.json"
    return path if path.is_file() else None


def default_out(cfg, mid, now):
    return cfg.data_dir / "bench" / "asr" / mid / now.strftime("%Y%m%d-%H%M%S")


def normalize(text):
    return " ".join(NOISE_RE.sub(" ", text.lower().replace("\u2019", "'")).split())


def contains(text, needle):
    return f" {normalize(needle)} " in f" {normalize(text)} "


def _window_texts(rows, item, window):
    low = item["at"] - timedelta(seconds=window)
    high = item["at"] + timedelta(seconds=window)
    texts = {}
    for row in rows:
        if row["end"] < low or row["start"] > high:
            continue
        if item["side"] and row["side"] != item["side"]:
            continue
        texts.setdefault(row["side"], []).append(row["text"])
    return [" ".join(parts) for parts in texts.values()]


def check_expectations(rows, expectations):
    window = expectations["window_seconds"]
    result = {}
    for kind in ("present", "absent"):
        result[kind] = [
            {
                "text": item["text"],
                "at": _clock(item["at"]),
                "side": item["side"],
                "found": any(contains(text, item["text"]) for text in _window_texts(rows, item, window)),
            }
            for item in expectations[kind]
        ]
    result["present_found"] = sum(item["found"] for item in result["present"])
    result["present_total"] = len(result["present"])
    result["absent_violated"] = sum(item["found"] for item in result["absent"])
    return result


def _stats(values):
    if not values:
        return {"total": 0.0, "mean": None, "p95": None, "max": None}
    ordered = sorted(values)
    rank = max(0, math.ceil(P95 * len(ordered)) - 1)
    return {
        "total": round(sum(ordered), 3),
        "mean": round(sum(ordered) / len(ordered), 3),
        "p95": round(ordered[rank], 3),
        "max": round(ordered[-1], 3),
    }


def _span_words(span, text):
    if span.words:
        return [(float(begin), float(end), word) for begin, end, word in span.words]
    stop = span.end if span.end is not None else span.offset
    return [(float(span.offset), float(stop), word) for word in text.split()]


def _transcribe(vcfg, variant, paths, prompt, run, timer):
    calls = []

    def counted(argv):
        if vcfg.whisper in argv:
            calls.append(argv)
        return run(argv)

    lines, spans, rejected, failed, seconds = [], [], [], [], []
    retries = cached = 0
    done = {}
    for path in paths:
        _, side, t0 = chunks.parse(path.name)
        said = asr.resolve_prompt(prompt, path, t0, side)
        hit = asr.cached(vcfg, path, said)
        before = len(calls)
        try:
            segments, elapsed = asr.transcribe_chunk(
                vcfg, path, side, said, counted, timer=timer, device=variant.device, threads=variant.threads,
            )
        except asr.AsrError as error:
            failed.append({"chunk": path.name, "error": str(error).strip()})
            continue
        if hit:
            cached += 1
        else:
            seconds.append(elapsed)
            retries += max(0, len(calls) - before - 1)
        segments = asr.seamed(vcfg, path, t0, said, segments, done)
        kept = filters.segments(vcfg, path, side, segments)
        if kept is not segments:
            rejected.extend(asr.rejected_rows(t0, side, segments, kept))
        for index, (begin, end, text, words) in enumerate(kept):
            following = kept[index + 1][0] if index + 1 < len(kept) else None
            lines.append((t0 + timedelta(seconds=begin), side, text))
            spans.append(asr.Span(path.name, begin, following, end, tuple(tuple(word) for word in words)))
    order = sorted(range(len(lines)), key=lambda index: (lines[index][0], lines[index][1]))
    return [lines[i] for i in order], [spans[i] for i in order], rejected, failed, seconds, retries, cached


def run_variant(cfg, variant, paths, prompt, out, run, timer, decode, expectations, mid=None):
    vcfg = variant.config(cfg, out)
    prompt = prompts.chunk_prompt(vcfg, prompt, mid)
    lines, spans, rejected, failed, seconds, retries, cached = _transcribe(vcfg, variant, paths, prompt, run, timer)
    lines, spans, dropped = filters.lines(vcfg, lines, spans, decode=decode)
    words = {side: 0 for side in SIDES}
    rows, by_chunk = [], {}
    for line, span in zip(lines, spans):
        words[line[1]] = words.get(line[1], 0) + len(line[2].split())
        t0 = chunks.parse(span.chunk)[2]
        stop = span.end if span.end is not None else span.offset
        rows.append({"start": line[0], "end": t0 + timedelta(seconds=float(stop)), "side": line[1], "text": line[2]})
        by_chunk.setdefault(span.chunk, []).extend(_span_words(span, line[2]))
    reasons = {}
    for item in rejected:
        reasons[item["reason"]] = reasons.get(item["reason"], 0) + 1
    timing = _stats(seconds)
    audio = len(seconds) * chunks.CHUNK_SECONDS
    threshold, pad = variant.vad
    (Path(out) / f"transcript-{variant.name}.txt").write_text(
        "".join(f"[{_clock(line[0])}] {line[1]} | {line[2]}\n" for line in lines), encoding="utf-8",
    )
    result = {
        "vad": {"threshold": threshold, "pad_ms": pad},
        "vadtag": vad.tag(vcfg),
        "overlap_s": variant.overlap,
        "model": Path(variant.model).name,
        "device": variant.device,
        "threads": variant.threads,
        "screen": variant.screen,
        "chunks": len(paths),
        "transcribed": len(seconds),
        "cached": cached,
        "failed": failed,
        "segments": len(lines),
        "words": words,
        "rejected": rejected,
        "rejected_by_reason": reasons,
        "mic_silent": dropped,
        "retries": retries,
        "seconds": timing,
        "audio_seconds": audio,
        "rtf": round(timing["total"] / audio, 4) if audio else None,
        "expectations": check_expectations(rows, expectations) if expectations else None,
    }
    return result, by_chunk


def _context(words, first, last):
    return " ".join(word[2] for word in words[max(0, first - CONTEXT_WORDS):last + CONTEXT_WORDS])


def diff(base_name, base_words, name, other_words, chunk_names):
    entries = []
    for chunk in chunk_names:
        _, side, t0 = chunks.parse(chunk)
        a, b = base_words.get(chunk, []), other_words.get(chunk, [])
        matcher = SequenceMatcher(None, [normalize(w[2]) for w in a], [normalize(w[2]) for w in b], autojunk=False)
        groups = []
        for tag, i1, i2, j1, j2 in matcher.get_opcodes():
            if tag == "equal":
                continue
            touched = a[i1:i2] + b[j1:j2]
            begin = min(word[0] for word in touched)
            end = max(word[1] for word in touched)
            if groups and begin - groups[-1]["end"] <= MERGE_SECONDS:
                groups[-1].update(end=max(groups[-1]["end"], end), i2=i2, j2=j2)
            else:
                groups.append({"begin": begin, "end": end, "i1": i1, "i2": i2, "j1": j1, "j2": j2})
        for group in groups:
            entries.append(
                {
                    "variant": name,
                    "chunk": chunk,
                    "side": side,
                    "at": _clock(t0 + timedelta(seconds=group["begin"])),
                    "begin": round(group["begin"], 3),
                    "end": round(group["end"], 3),
                    "texts": {base_name: _context(a, group["i1"], group["i2"]), name: _context(b, group["j1"], group["j2"])},
                }
            )
    return sorted(entries, key=lambda e: (chunks.parse(e["chunk"])[2] + timedelta(seconds=e["begin"]), e["side"]))


def speech_spans(text):
    return [(float(begin) / 100, float(end) / 100) for begin, end in SPEECH_RE.findall(text or "")]


def _chunk_at(paths, side, moment):
    for path in paths:
        _, chunk_side, t0 = chunks.parse(path.name)
        if chunk_side == side and t0 <= moment < t0 + timedelta(seconds=chunks.CHUNK_SECONDS):
            return path.name
    return None


def select_clips(mid, entries, expectations, results, paths, count):
    if count <= 0:
        return []
    picked = []
    if entries:
        rng = random.Random(mid)
        for index in sorted(rng.sample(range(len(entries)), min(count, len(entries)))):
            entry = entries[index]
            picked.append(
                {
                    "kind": "diff",
                    "chunk": entry["chunk"],
                    "side": entry["side"],
                    "at": entry["at"],
                    "begin": max(0.0, entry["begin"] - CLIP_MARGIN),
                    "end": min(float(chunks.CHUNK_SECONDS), entry["end"] + CLIP_MARGIN),
                    "label": f"{entry['variant']} differs",
                    "texts": entry["texts"],
                }
            )
    expected = {}
    for kind in ("present", "absent"):
        for position, item in enumerate((expectations or {}).get(kind, [])):
            for side in [item["side"]] if item["side"] else SIDES:
                chunk = _chunk_at(paths, side, item["at"])
                if chunk is None:
                    continue
                label = f"expected {kind}: {item['text']}"
                texts = {
                    name: "found" if result["expectations"][kind][position]["found"] else "not found"
                    for name, result in results.items()
                }
                clip = expected.get((chunk, side))
                if clip is not None:
                    clip["label"] += f"; {label}"
                    clip["texts"] = {name: f"{clip['texts'][name]}; {texts[name]}" for name in texts}
                    continue
                expected[(chunk, side)] = {
                    "kind": "expectation",
                    "chunk": chunk,
                    "side": side,
                    "at": _clock(item["at"]),
                    "begin": 0.0,
                    "end": float(chunks.CHUNK_SECONDS),
                    "label": label,
                    "texts": texts,
                }
    picked.extend(expected.values())
    return sorted(picked, key=lambda clip: (chunks.parse(clip["chunk"])[2] + timedelta(seconds=clip["begin"]), clip["side"]))


def _ffmpeg(run, argv):
    result = run(argv)
    if result.returncode != 0:
        raise BenchError(f"ffmpeg clip failed: {(result.stderr or '').strip()}")


def make_clips(cfg, found, clips, out, run):
    if not clips:
        return []
    folder = Path(out) / "clips"
    folder.mkdir(parents=True, exist_ok=True)
    made = []
    with tempfile.TemporaryDirectory(prefix="bench-asr-") as work:
        for number, clip in enumerate(clips, 1):
            wav = Path(work) / f"{number:02d}.wav"
            asr.prefilter(cfg, Path(cfg.audio_dir) / clip["chunk"], wav, run)
            begin, end = clip["begin"], clip["end"]
            stem = f"{number:02d}-{clip['at'].replace(':', '')}-{clip['side']}"
            files = {"raw": f"{stem}-raw.wav"}
            _ffmpeg(run, [
                cfg.ffmpeg, "-y", "-loglevel", "error", "-ss", f"{begin:.2f}", "-t", f"{end - begin:.2f}",
                "-i", str(wav), "-ac", "2", str(folder / files["raw"]),
            ])
            for variant in found:
                result = run(asr.vad_argv(variant.config(cfg, out), wav))
                if result.returncode != 0:
                    raise BenchError(f"whisper-vad-speech-segments failed: {(result.stderr or '').strip()}")
                kept = [
                    (max(low, begin), min(high, end))
                    for low, high in speech_spans((result.stdout or "") + (result.stderr or ""))
                    if high > begin and low < end
                ]
                if not kept:
                    files[variant.name] = None
                    continue
                select = "+".join(f"between(t,{low:.2f},{high:.2f})" for low, high in kept)
                files[variant.name] = f"{stem}-{variant.name}.wav"
                _ffmpeg(run, [
                    cfg.ffmpeg, "-y", "-loglevel", "error", "-i", str(wav),
                    "-af", f"aselect='{select}',asetpts=N/SR/TB", "-ac", "2", str(folder / files[variant.name]),
                ])
            made.append({**clip, "files": files})
    rows = []
    for clip in made:
        rows.append(f"{clip['files']['raw']}  {clip['at']} {clip['side']}  {clip['label']}")
        for variant in found:
            heard = clip["files"].get(variant.name) or "no speech kept"
            rows.append(f"  {variant.name}: {heard}  {clip['texts'].get(variant.name, '')}".rstrip())
    (folder / "index.txt").write_text("\n".join(rows) + "\n", encoding="utf-8")
    return made


def verdict(baseline, result):
    words = {side: result["words"].get(side, 0) >= baseline["words"].get(side, 0) for side in SIDES}
    rejected = len(result["rejected"]) <= len(baseline["rejected"])
    expected = True
    if result["expectations"] and baseline["expectations"]:
        expected = (
            result["expectations"]["present_found"] >= baseline["expectations"]["present_found"]
            and result["expectations"]["absent_violated"] == 0
        )
    base_seconds, seconds = baseline["seconds"]["total"], result["seconds"]["total"]
    ratio = round(seconds / base_seconds, 3) if base_seconds else None
    in_time = ratio is None or ratio <= SECONDS_RATIO_MAX
    return {
        "words": words,
        "rejected": rejected,
        "expectations": expected,
        "seconds_ratio": ratio,
        "seconds": in_time,
        "ok": all(words.values()) and rejected and expected and in_time,
    }


def _paths(cfg, mid, minutes):
    st = state.load(cfg.state_path)
    meeting = st["meetings"][mid]
    start, end = _parse_time(meeting["start"]), _parse_time(meeting["end"])
    paths = chunks.meeting_chunks(cfg.audio_dir, start, end, floor=state.previous_end(st, mid))
    if minutes is not None:
        cutoff = start + timedelta(minutes=minutes)
        paths = [path for path in paths if chunks.parse(path.name)[2] < cutoff]
    return paths


def within(expectations, paths):
    if not expectations:
        return expectations, 0
    starts = [chunks.parse(path.name)[2] for path in paths]
    low, high = min(starts), max(starts) + timedelta(seconds=chunks.CHUNK_SECONDS)
    kept = dict(expectations)
    outside = 0
    for kind in ("present", "absent"):
        kept[kind] = [item for item in expectations[kind] if low <= item["at"] <= high]
        outside += len(expectations[kind]) - len(kept[kind])
    return kept, outside


def compare(
    cfg, mid, found, out, expectations=None, minutes=None, clips=0, run=asr.default_run, timer=time.monotonic,
    decode=None, available=None, ocr=None,
):
    out = Path(out)
    for variant in found:
        if not (available or asr.available)(variant.config(cfg, out)):
            raise BenchError(f"variant {variant.name}: whisper, ffmpeg or a model file is missing")
    paths = _paths(cfg, mid, minutes)
    if not paths:
        raise BenchError(f"meeting {mid} has no chunk left in {cfg.audio_dir}")
    out.mkdir(parents=True, exist_ok=True)
    expectations, outside = within(expectations, paths)
    prompt = asr.asr_prompt(cfg)
    if any(variant.screen for variant in found):
        screen.process_all(cfg, mid, ocr or ocr_image)
    results, words = {}, {}
    for variant in found:
        results[variant.name], words[variant.name] = run_variant(
            cfg, variant, paths, prompt, out, run, timer, decode, expectations, mid,
        )
    base = found[0].name
    names = [path.name for path in paths]
    entries = [entry for variant in found[1:] for entry in diff(base, words[base], variant.name, words[variant.name], names)]
    picked = select_clips(mid, entries, expectations, results, paths, clips)
    report = {
        "meeting": mid,
        "baseline": base,
        "chunks": len(paths),
        "prompt": prompt,
        "expectations_outside": outside,
        "variants": results,
        "verdict": {variant.name: verdict(results[base], results[variant.name]) for variant in found[1:]},
        "diff": entries,
        "clips": make_clips(cfg, found, picked, out, run),
    }
    (out / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return report


def _cell(value, digits=1):
    if value is None:
        return "-"
    return f"{value:.{digits}f}" if isinstance(value, float) else str(value)


def table(report):
    header = (
        f"{'variant':<8} {'vadtag':<12} {'overlap':>7} {'model':<28} {'device':<10} {'words me/others':<16} {'rejected':>8} "
        f"{'mic-silent':>10} {'retries':>7} {'asr s':>8} {'p95 s':>6} {'rtf':>6} {'present':>8} {'absent':>7} verdict"
    )
    rows = [header]
    for name, result in report["variants"].items():
        device = result["device"] + (f"/{result['threads']}" if result["device"] == "cpu" else "")
        expected = result["expectations"]
        present = f"{expected['present_found']}/{expected['present_total']}" if expected else "-"
        absent = str(expected["absent_violated"]) if expected else "-"
        judged = report["verdict"].get(name)
        outcome = "baseline" if judged is None else ("ok" if judged["ok"] else "fail")
        if judged is not None and judged["seconds_ratio"] is not None:
            outcome += f" (x{judged['seconds_ratio']:.2f} time)"
        words = f"{result['words']['me']}/{result['words']['others']}"
        model = STORE_HASH_RE.sub("", result["model"])
        seam = f"{result['overlap_s']:g} s" if result["overlap_s"] else "off"
        rows.append(
            f"{name:<8} {result['vadtag']:<12} {seam:>7} {model:<28} {device:<10} {words:<16} "
            f"{len(result['rejected']):>8} {len(result['mic_silent']):>10} {result['retries']:>7} "
            f"{_cell(result['seconds']['total']):>8} {_cell(result['seconds']['p95']):>6} "
            f"{_cell(result['rtf'], 3):>6} {present:>8} {absent:>7} {outcome}"
        )
    rows.append(f"{len(report['diff'])} changed passages, {len(report['clips'])} clips")
    if report["expectations_outside"]:
        rows.append(f"{report['expectations_outside']} expectations outside the benched minutes, not counted")
    return rows


def service_config(cfg, env_file, environ):
    path = Path(env_file).expanduser() if env_file else cfg.data_dir / bench.SERVICE_ENV
    if not env_file and (cfg.model is not None or not path.is_file()):
        return cfg
    merged = dict(bench.load_service_env(path))
    merged.update({key: value for key, value in environ.items() if key.startswith("MEETING_NOTES_")})
    if environ.get("HOME"):
        merged["HOME"] = environ["HOME"]
    return Config.from_env(merged)


def main(cfg, args, run=asr.default_run, decode=None, timer=time.monotonic, now=None, environ=None):
    try:
        cfg = service_config(cfg, getattr(args, "env", None), os.environ if environ is None else environ)
    except (bench.BenchError, ValueError) as error:
        print(f"bench-asr: {error}", file=sys.stderr)
        return 2
    st = state.load(cfg.state_path)
    meeting = st["meetings"].get(args.id)
    if meeting is None:
        print(f"bench-asr: unknown meeting {args.id}", file=sys.stderr)
        return 1
    if not meeting.get("end"):
        print(f"bench-asr: meeting {args.id} has not ended", file=sys.stderr)
        return 1
    active = state.active_meeting(st)
    if active is not None:
        print(f"bench-asr: meeting {active['id']} is recording, run the bench on a free machine", file=sys.stderr)
        return 1
    try:
        found = variants(cfg, args.variant, args.device, args.threads)
        expect = args.expect or default_expectations(cfg, args.id)
        expectations = load_expectations(expect) if expect else None
    except BenchError as error:
        print(f"bench-asr: {error}", file=sys.stderr)
        return 2
    out = Path(args.out).expanduser() if args.out else default_out(cfg, args.id, now or datetime.now().astimezone())
    try:
        report = compare(
            cfg, args.id, found, out, expectations=expectations, minutes=args.minutes, clips=args.clips,
            run=run, timer=timer, decode=decode,
        )
    except (BenchError, asr.AsrError) as error:
        print(f"bench-asr: {error}", file=sys.stderr)
        return 1
    for row in table(report):
        print(row)
    print(f"report: {out / 'report.json'}")
    return 0
