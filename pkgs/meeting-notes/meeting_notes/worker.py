import dataclasses
import json
import logging
import os
import shutil
import signal
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import asr as asr_module
from . import chunks, filters, metrics, overlap, prompts, screen, state
from .detect import Client

LOG = logging.getLogger(__name__)
LOOP_SECONDS = 1.0
OCR_WAIT_SECONDS = 120
SHARED_FILES = ("glossary.md", "company")


def utcnow():
    return datetime.now(timezone.utc)


def _parse(text):
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def window_of(meeting):
    window = meeting.get("window")
    if not isinstance(window, dict) or not (window.get("stable_id") or window.get("address")):
        return None
    return Client(
        str(window.get("address") or ""), "", str(window.get("title") or ""), None, (0, 0), (0, 0),
        str(window.get("stable_id") or ""),
    )


def window_record(window):
    if window is None:
        return None
    return {"address": window.address, "stable_id": window.stable_id, "title": window.title}


class NoCapture:
    def follow(self, mid, app, window):
        pass

    def release(self, now):
        pass

    def start(self):
        pass

    def stop(self):
        pass


def _default_ocr(cfg, path):
    from . import fetch

    return fetch.ocr_image(cfg, path)


def _default_diarizer(cfg, mid, start, floor):
    from . import diarize, diarize_live

    if not cfg.live or not diarize.available(cfg):
        return None
    return diarize_live.Live(cfg, mid, start, floor)


class Worker:
    def __init__(
        self, cfg, clock=utcnow, capturer=None, ocr=_default_ocr, run=asr_module.default_run, asr=asr_module,
        diarizer=_default_diarizer,
    ):
        self.cfg = cfg
        self.clock = clock
        if capturer is None:
            from .capture import Capturer

            capturer = Capturer(cfg, clock=clock)
        self.capturer = capturer
        self.ocr = ocr
        self.run = run
        self.asr = asr
        self.make_diarizer = diarizer
        self.mid = None
        self.last = None
        self._forget()

    def _forget(self):
        self.seen = set()
        self.failed = set()
        self.transcribed = set()
        self.skipped = set()
        self.previous = None
        self.gate = None
        self.gate_version = None
        self.diarizer = None

    def sync(self, now):
        st = state.load(self.cfg.state_path)
        meeting = state.active_meeting(st)
        mid = meeting["id"] if meeting else None
        if mid == self.mid:
            return meeting
        if self.mid is not None:
            self.capturer.release(now)
            LOG.info("meeting %s ended, the fetch takes over its remaining work", self.mid)
        self.mid = mid
        self._forget()
        if meeting is not None:
            self.gate = screen.open_gate(self.cfg, mid)
            self.diarizer = self.make_diarizer(self.cfg, mid, _parse(meeting["start"]), state.previous_end(st, mid))
            self.capturer.follow(mid, meeting.get("app"), window_of(meeting))
            LOG.info("following meeting %s", mid)
        return meeting

    def _gate_changed(self):
        if self.gate is None:
            return False
        self.gate.refresh()
        changed = self.gate.version != self.gate_version
        self.gate_version = self.gate.version
        return changed

    def pending_captures(self, mid):
        directory = self.cfg.screens_dir(mid)
        if not directory.is_dir():
            return []
        recheck = self._gate_changed()
        pending = []
        for moment, capture in screen.captures(directory):
            name = capture.name
            if name in self.skipped:
                if recheck and screen.reopen(capture, self.gate):
                    self.skipped.discard(name)
                    pending.append((moment, capture))
                continue
            if name in self.seen or name in self.failed:
                continue
            kind, text = screen.witness(capture)
            if kind == "skipped":
                if not screen.reopen(capture, self.gate):
                    self.skipped.add(name)
                    continue
                kind = None
            if kind is None:
                pending.append((moment, capture))
                continue
            self.seen.add(name)
            screen.latch(self.gate, moment, kind, text, self.previous)
            if not pending and kind == "text" and screen.has_text(text):
                self.previous = (capture, text)
        return pending

    def _covered(self, t0, now, pending):
        if not self.cfg.screen_terms:
            return True
        high = t0 + timedelta(seconds=prompts.WINDOW_AFTER)
        return now >= high and not any(moment <= high for moment, _ in pending)

    def pending_chunks(self, meeting, now, complete=True):
        if not self.cfg.live:
            return []
        mid = meeting["id"]
        prompt = prompts.chunk_prompt(self.cfg, self.asr.asr_prompt(self.cfg), mid)
        found = []
        for path in chunks.meeting_chunks(self.cfg.audio_dir, _parse(meeting["start"]), now):
            name = path.name
            if name in self.transcribed or name in self.failed:
                continue
            parsed = chunks.parse(name)
            if not parsed:
                continue
            _, side, t0 = parsed
            try:
                ready = chunks.is_complete(t0, path, now) and overlap.settled(self.cfg, path, t0, now)
            except OSError:
                continue
            if complete and not ready:
                continue
            text = self.asr.resolve_prompt(prompt, path, t0, side)
            if self.asr.cached(self.cfg, path, text, now):
                self.transcribed.add(name)
                continue
            found.append((t0, side, path, text))
        return found

    def next_job(self, meeting, now):
        mid = meeting["id"]
        captures = self.pending_captures(mid)
        overdue, ready = [], []
        for item in self.pending_chunks(meeting, now):
            waited = (now - item[0]).total_seconds() - chunks.CHUNK_SECONDS
            if waited >= OCR_WAIT_SECONDS:
                overdue.append(item)
            elif self._covered(item[0], now, captures):
                ready.append(item)
        if overdue:
            return self._asr_job(mid, *overdue[0])
        if captures:
            moment, capture = captures[0]
            return "ocr", capture.name, lambda: self._ocr(mid, moment, capture)
        if ready:
            return self._asr_job(mid, *ready[0])
        return self._diarize_job(now)

    def _diarize_job(self, now):
        if self.diarizer is None:
            return None
        try:
            found = self.diarizer.next_chunk(now)
        except Exception:
            LOG.exception("live diarization stopped for meeting %s, the fetch diarizes it in full", self.mid)
            self.diarizer = None
            return None
        if found is None:
            return None
        t0, path = found
        return "diarize", path.name, lambda: self._diarize(t0, path)

    def _diarize(self, t0, path):
        try:
            self.diarizer.step(t0, path)
        except Exception:
            LOG.exception("live diarization stopped at %s, the fetch diarizes the rest", path.name)
            self.diarizer = None

    def _asr_job(self, mid, t0, side, path, text):
        return "asr", path.name, lambda: self._transcribe(mid, path, side, text)

    def _transcribe(self, mid, path, side, text):
        try:
            segments, _ = self.asr.transcribe_chunk(
                self.cfg, path, side, text, self.run, low=True,
                device=self.cfg.live_device, threads=self.cfg.live_threads, mid=mid, clock=self.clock,
                now=self.clock(),
            )
        except self.asr.AsrError as error:
            LOG.warning("live transcription of %s failed: %s", path.name, error)
            self.failed.add(path.name)
            return
        self.transcribed.add(path.name)
        parsed = chunks.parse(path.name)
        if self.gate is not None and parsed:
            t0 = parsed[2]
            kept = filters.segments(self.cfg, path, side, segments)
            self.gate.add_cues([(t0 + timedelta(seconds=segment[0]), segment[2]) for segment in kept], path.name)

    def _earlier(self, moment):
        if self.previous is None:
            return None
        before = screen.capture_time(self.previous[0])
        return self.previous if before is None or before < moment else None

    def _ocr(self, mid, moment, capture):
        previous = self._earlier(moment)
        kind, text = screen.process(
            self.cfg, capture, self.ocr, previous, mid, clock=self.clock, queued_at=moment, gate=self.gate,
        )
        if kind == "skipped":
            self.skipped.add(capture.name)
            return
        self.seen.add(capture.name)
        screen.latch(self.gate, moment, kind, text, previous)
        if kind == "text" and screen.has_text(text) and previous is self.previous:
            self.previous = (capture, text)

    def step(self, now=None):
        now = now or self.clock()
        meeting = self.sync(now)
        if meeting is None:
            return False
        job = self.next_job(meeting, now)
        if job is None:
            return False
        kind, name, work = job
        self.last = (kind, name)
        try:
            work()
        except Exception:
            LOG.exception("%s of %s failed", kind, name)
            self.failed.add(name)
        return True

    def backlog(self, meeting, now):
        return {
            "asr": len(self.pending_chunks(meeting, now, complete=False)),
            "ocr": len(self.pending_captures(meeting["id"])),
        }

    def loop(self, stop, idle=LOOP_SECONDS):
        while not stop.is_set():
            try:
                worked = self.step(self.clock())
            except Exception:
                LOG.exception("worker step failed")
                worked = False
            if not worked:
                stop.wait(idle)


def serve(cfg, stop, make=Worker):
    worker = make(cfg)
    worker.capturer.start()
    LOG.info(
        "worker running, live %s on %s, capture every %s s",
        "on" if cfg.live else "off", cfg.live_device, cfg.capture_seconds,
    )
    try:
        worker.loop(stop)
    finally:
        worker.capturer.stop()
        if worker.mid is not None:
            worker.capturer.release(worker.clock())
    return 0


def replay_config(cfg, out):
    data = Path(out) / "data"
    return dataclasses.replace(
        cfg, data_dir=data, audio_dir=data / "audio", meetings_dir=Path(out) / "Meetings",
        slack=False, asr_cache_dir=None,
    )


def _sources(cfg, mid, start, end):
    found = []
    for path in chunks.meeting_chunks(cfg.audio_dir, start, end):
        parsed = chunks.parse(path.name)
        if parsed and parsed[2] < end:
            found.append((parsed[2] + timedelta(seconds=chunks.CHUNK_SECONDS), "chunk", path))
    directory = cfg.screens_dir(mid)
    if directory.is_dir():
        found.extend((moment, "capture", path) for moment, path in screen.captures(directory) if moment < end)
    return sorted(found, key=lambda item: (item[0], item[2].name))


def _place(rcfg, mid, kind, path, due):
    directory = rcfg.audio_dir if kind == "chunk" else rcfg.screens_dir(mid)
    directory.mkdir(parents=True, exist_ok=True)
    scratch = directory / f".{path.name}.tmp"
    shutil.copyfile(path, scratch)
    os.utime(scratch, (due.timestamp(), due.timestamp()))
    os.replace(scratch, directory / path.name)


def replay(
    cfg, mid, out, speed=1.0, minutes=None, tail=0, ocr=_default_ocr, run=asr_module.default_run,
    timer=time.monotonic, sleep=time.sleep,
):
    meeting = dict(state.load(cfg.state_path)["meetings"][mid])
    start, end = _parse(meeting["start"]), _parse(meeting["end"])
    if minutes is not None:
        end = min(end, start + timedelta(minutes=minutes))
    rcfg = replay_config(cfg, out)
    rcfg.data_dir.mkdir(parents=True, exist_ok=True)
    for name in SHARED_FILES:
        if (cfg.data_dir / name).is_file():
            shutil.copyfile(cfg.data_dir / name, rcfg.data_dir / name)
    record = {**meeting, "end": None, "live": "worker"}
    record.pop("window", None)
    with state.locked(rcfg.state_path) as st:
        st["meetings"][mid] = record
    origin = timer()

    def clock():
        return start + timedelta(seconds=(timer() - origin) * speed)

    worker = Worker(rcfg, clock=clock, capturer=NoCapture(), ocr=ocr, run=run)
    pending = _sources(cfg, mid, start, end)
    counts = {"chunk": 0, "capture": 0}
    for _, kind, _ in pending:
        counts[kind] += 1
    stop_at = end + timedelta(seconds=tail)

    def feed(now):
        while pending and pending[0][0] <= now:
            due, kind, path = pending.pop(0)
            _place(rcfg, mid, kind, path, due)

    while True:
        now = clock()
        feed(now)
        if now >= stop_at:
            break
        if not worker.step(now):
            sleep(LOOP_SECONDS)
    feed(stop_at)
    backlog = worker.backlog(record, stop_at)
    with state.locked(rcfg.state_path) as st:
        st["meetings"][mid]["end"] = state.iso(end)
    return {
        "cfg": rcfg,
        "out": Path(out),
        "chunks": counts["chunk"],
        "captures": counts["capture"],
        "speed": speed,
        "end": end,
        "stop_at": stop_at,
        "backlog": backlog,
        "pipeline": metrics.pipeline_summary(rcfg, mid),
    }


def replay_lines(mid, result):
    backlog = result["backlog"]
    lines = [
        f"replay of {mid} at x{result['speed']:g}: {result['chunks']} chunks and {result['captures']} captures, "
        f"data in {result['out']}",
        f"backlog at {result['stop_at'].astimezone():%H:%M:%S}: "
        f"{backlog['asr']} chunk(s) and {backlog['ocr']} capture(s) left to the fetch",
    ]
    lines.extend(metrics.pipeline_lines(result["pipeline"]))
    return lines


def _replay_main(cfg, args, environ=None):
    from . import bench, bench_asr

    try:
        cfg = bench_asr.service_config(cfg, args.env, os.environ if environ is None else environ)
    except (bench.BenchError, ValueError) as error:
        print(f"worker: {error}", file=sys.stderr)
        return 2
    st = state.load(cfg.state_path)
    meeting = st["meetings"].get(args.replay)
    if meeting is None or not meeting.get("end"):
        print(f"worker: {args.replay} is not a finished meeting", file=sys.stderr)
        return 1
    active = state.active_meeting(st)
    if active is not None:
        print(f"worker: meeting {active['id']} is recording, replay on a free machine", file=sys.stderr)
        return 1
    stamp = datetime.now().astimezone().strftime("%Y%m%d-%H%M%S")
    out = Path(args.out).expanduser() if args.out else cfg.data_dir / "bench" / "replay" / args.replay / stamp
    result = replay(cfg, args.replay, out, speed=args.speed, minutes=args.minutes, tail=args.tail)
    for line in replay_lines(args.replay, result):
        print(line)
    summary = {key: value for key, value in result.items() if key not in ("cfg", "out")}
    (out / "replay.json").write_text(json.dumps(metrics.jsonable(summary), indent=2, ensure_ascii=False) + "\n")
    return 0


def main(cfg, args):
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if getattr(args, "replay", None):
        return _replay_main(cfg, args)
    stop = threading.Event()

    def _stop(signum, frame):
        stop.set()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    return serve(cfg, stop)
