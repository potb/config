import bisect
import json
import logging
import os
import re
from collections import deque
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from . import contracts, metrics

LOG = logging.getLogger(__name__)
CONTENT, GRID = "content", "grid"
SAMPLED, LATCHED, TRANSCRIPT = "sampled", "latched", "transcript"
FRAMES = 3
NEEDED = 2
CUE_BEFORE = timedelta(seconds=60)
CUE_GRACE = timedelta(seconds=120)
CUE_CAP = timedelta(minutes=15)
CUE_MERGE = timedelta(seconds=30)
SCORE_DIGITS = 4


@lru_cache(maxsize=16)
def _compiled(pattern):
    return re.compile(pattern)


def is_cue(cfg, text):
    return bool(text) and _compiled(cfg.ocr_gate_transcript_cue).search(text) is not None


def is_share_label(cfg, text):
    return bool(text) and _compiled(cfg.ocr_gate_share_label).search(text) is not None


def is_hit(edge, white, edge_min, white_min):
    return edge >= edge_min or white >= white_min


def _iso(moment):
    return moment.astimezone(timezone.utc).isoformat(timespec="milliseconds")


def _append(path, rows):
    data = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows).encode("utf-8")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        try:
            os.write(handle, data)
        finally:
            os.close(handle)
    except OSError as error:
        LOG.warning("could not write the OCR gate log %s: %s", path, error)
        return False
    return True


class Tracker:
    def __init__(self, cfg, mid):
        self.cfg = cfg
        self.path = contracts.gate_log(cfg, mid)
        self.recent = deque(maxlen=FRAMES)
        self.state = GRID
        self.last_ocr = None

    def _promote(self):
        promoted = []
        for frame in list(self.recent)[:-1]:
            if frame["kept"] and frame["hit"] and frame["reason"] == GRID:
                frame["reason"] = CONTENT
                promoted.append({"frame": frame["stem"], "state": CONTENT, "reason": CONTENT})
                self.last_ocr = max(self.last_ocr or frame["at"], frame["at"])
        return promoted

    def observe(self, moment, stem, kept, edge, white):
        edge, white = round(float(edge), SCORE_DIGITS), round(float(white), SCORE_DIGITS)
        hit = is_hit(edge, white, self.cfg.ocr_gate_edge_min, self.cfg.ocr_gate_white_min)
        frame = {"stem": stem, "at": moment, "kept": kept, "hit": hit, "reason": GRID}
        self.recent.append(frame)
        hits = sum(1 for item in self.recent if item["hit"])
        promoted = []
        if self.state == GRID and hits >= NEEDED:
            self.state = CONTENT
            promoted = self._promote()
        elif self.state == CONTENT and len(self.recent) - hits >= NEEDED:
            self.state = GRID
        sample = timedelta(seconds=self.cfg.ocr_gate_sample_seconds)
        if self.state == CONTENT:
            frame["reason"] = CONTENT
        elif kept and (self.last_ocr is None or moment - self.last_ocr >= sample):
            frame["reason"] = SAMPLED
        if kept and frame["reason"] != GRID:
            self.last_ocr = moment
        row = {
            "frame": stem, "at": _iso(moment), "kept": kept, "edge": edge, "white": white,
            "state": self.state, "reason": frame["reason"],
        }
        _append(self.path, [row, *promoted])
        return {"edge_inner": edge, "white": white, "gate": self.state, "reason": frame["reason"]}


class Gate:
    def __init__(self, cfg, mid):
        self.cfg = cfg
        self.mid = mid
        self.path = contracts.gate_log(cfg, mid)
        self.offset = 0
        self.frames = {}
        self.order = []
        self.times = []
        self.cues = []
        self.ends = {}
        self.seen = {}
        self.seen_times = []
        self.labels = []
        self.version = 0

    def refresh(self):
        try:
            with open(self.path, "rb") as source:
                source.seek(self.offset)
                data = source.read()
        except OSError:
            return
        end = data.rfind(b"\n")
        if end < 0:
            return
        self.offset += end + 1
        for raw in data[: end + 1].splitlines():
            try:
                self._apply(json.loads(raw))
            except (ValueError, KeyError, TypeError, AttributeError):
                continue

    def _apply(self, row):
        if "cue" in row:
            moment = datetime.fromisoformat(row["cue"])
            if not any(moment == cue for cue in self.cues):
                self.cues.append(moment)
                self.version += 1
            return
        stem = row["frame"]
        known = self.frames.get(stem)
        if known is not None:
            known.update(state=row["state"], reason=row["reason"])
            self.version += 1
            return
        frame = {
            "at": datetime.fromisoformat(row["at"]), "kept": bool(row["kept"]),
            "edge": float(row["edge"]), "white": float(row["white"]),
            "state": row["state"], "reason": row["reason"],
        }
        self.frames[stem] = frame
        position = bisect.bisect_right(self.times, frame["at"])
        self.times.insert(position, frame["at"])
        self.order.insert(position, frame)

    def decide(self, moment, stem):
        self.refresh()
        frame = self.frames.get(stem)
        if frame is None:
            return CONTENT
        if frame["reason"] in (CONTENT, SAMPLED):
            return frame["reason"]
        if self._latched(moment):
            return LATCHED
        if any(self._in_window(cue, moment) for cue in self.cues):
            return TRANSCRIPT
        return None

    def _latched(self, moment):
        before = bisect.bisect_left(self.seen_times, moment)
        if before and self.seen[self.seen_times[before - 1]]:
            return True
        label = bisect.bisect_right(self.labels, moment)
        hold = timedelta(seconds=self.cfg.ocr_gate_hold_seconds)
        return bool(label) and moment - self.labels[label - 1] <= hold

    def observe(self, moment, text):
        label = is_share_label(self.cfg, text)
        known = self.seen.get(moment)
        if known == label:
            return label
        if known is None:
            bisect.insort(self.seen_times, moment)
        self.seen[moment] = label
        if label:
            bisect.insort(self.labels, moment)
            self.version += 1
        elif known:
            self.labels.remove(moment)
        return label

    def _in_window(self, cue, moment):
        return cue - CUE_BEFORE <= moment < self._window_end(cue)

    def _window_end(self, cue):
        cached = self.ends.get(cue)
        if cached is not None and (cached[1] or cached[2] == len(self.order)):
            return cached[0]
        start, grace, cap = cue - CUE_BEFORE, cue + CUE_GRACE, cue + CUE_CAP
        recent = deque(maxlen=FRAMES)
        seen, end = False, None
        for frame in self.order[bisect.bisect_left(self.times, start):]:
            if frame["at"] > cap:
                end = cap
                break
            recent.append(is_hit(frame["edge"], frame["white"], self.cfg.ocr_gate_cue_edge_min, self.cfg.ocr_gate_white_min))
            if sum(recent) >= NEEDED:
                seen = True
            elif seen and len(recent) - sum(recent) >= NEEDED and frame["at"] > cue:
                end = frame["at"]
                break
            if not seen and frame["at"] > grace:
                end = grace
                break
        final = end is not None
        if end is None:
            end = cap if seen else grace
        self.ends[cue] = (end, final, len(self.order))
        return end

    def add_cue(self, moment, item):
        self.refresh()
        if any(abs(moment - cue) <= CUE_MERGE for cue in self.cues):
            return False
        if not _append(self.path, [{"cue": _iso(moment), "item": item}]):
            return False
        self.refresh()
        metrics.record(self.cfg, self.mid, kind="cue", item=item, started_at=moment, outcome="ok", reason=TRANSCRIPT)
        LOG.info("screen share announced at %s, OCR reopened from %s", _iso(moment), _iso(moment - CUE_BEFORE))
        return True

    def add_cues(self, rows, item):
        return [moment for moment, text in rows if is_cue(self.cfg, text) and self.add_cue(moment, item)]
