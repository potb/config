import json
import logging
import os
from datetime import timedelta
from pathlib import Path

from . import chunks, diarize, state

LOG = logging.getLogger(__name__)

CACHE = "diarize-live.npz"
VERSION = 1
OPEN_SECONDS = 1.0


def key(begin, end):
    return f"{begin!r} {end!r}"


class Stream:
    def __init__(self, vad):
        import numpy as np

        self.vad = vad
        self.consumed = []
        self.pieces = []
        self.skipped = []
        self.cursor = 0
        self.previous_end = None
        self.probs = []
        self.tail = np.zeros(0, dtype=np.float32)
        self.tail_offset = 0
        self.vectors = {}

    @property
    def total(self):
        return self.cursor / diarize.SAMPLE_RATE

    def add(self, t0, path, samples):
        import numpy as np

        name = Path(path).name
        self.consumed.append(name)
        if samples is None:
            LOG.warning("diarization skips unreadable chunk %s", name)
            self.skipped.append(name)
            return
        if self.previous_end is not None:
            silence = (t0 - self.previous_end).total_seconds()
            if silence > diarize.GAP_SECONDS:
                self._append(np.zeros(int(round(silence * diarize.SAMPLE_RATE)), dtype=np.float32))
        seconds = samples.size / diarize.SAMPLE_RATE
        self.pieces.append(diarize.Piece(name, t0, self.cursor / diarize.SAMPLE_RATE, seconds))
        self._append(samples.astype(np.float32, copy=False))
        self.previous_end = t0 + timedelta(seconds=seconds)

    def _append(self, samples):
        import numpy as np

        self.probs.extend(self.vad.feed(samples))
        self.tail = np.concatenate([self.tail, samples])
        self.cursor += samples.size

    def segment(self, begin, end):
        rate = diarize.SAMPLE_RATE
        return self.tail[int(begin * rate) - self.tail_offset:int(end * rate) - self.tail_offset]

    def vector(self, begin, end):
        return self.vectors.get(key(begin, end))

    def embed_closed(self, embed):
        rate = diarize.SAMPLE_RATE
        heard = len(self.probs) * diarize.VAD_FRAME / rate
        keep = max(0, int((heard - diarize.REGION_PAD - OPEN_SECONDS) * rate))
        added = 0
        for begin, end in diarize.speech_regions(self.probs, self.total):
            if end > self.total - OPEN_SECONDS:
                keep = min(keep, int(begin * rate))
                break
            for span in diarize.windows([(begin, end)]):
                if key(*span) not in self.vectors:
                    self.vectors[key(*span)] = embed(self.segment(*span))
                    added += 1
        if keep > self.tail_offset:
            self.tail = self.tail[keep - self.tail_offset:]
            self.tail_offset = keep
        return added

    def save(self, path):
        import numpy as np

        keys = sorted(self.vectors)
        meta = {
            "version": VERSION,
            "consumed": self.consumed,
            "skipped": self.skipped,
            "pieces": [[p.name, state.iso(p.start), p.offset, p.seconds] for p in self.pieces],
            "cursor": self.cursor,
            "previous_end": state.iso(self.previous_end) if self.previous_end else None,
            "tail_offset": self.tail_offset,
        }
        vectors = np.stack([self.vectors[k] for k in keys]).astype(np.float32) if keys else np.zeros((0, 0), np.float32)
        tmp = path.with_name(path.name + ".tmp.npz")
        np.savez(
            tmp,
            meta=np.array(json.dumps(meta)),
            probs=np.array(self.probs, dtype=np.float32),
            tail=self.tail,
            hidden=self.vad.hidden,
            context=self.vad.context,
            rest=self.vad.rest,
            keys=np.array(keys, dtype=str),
            vectors=vectors,
        )
        os.replace(tmp, path)


def load(path, session):
    import numpy as np

    try:
        with np.load(path, allow_pickle=False) as data:
            meta = json.loads(str(data["meta"]))
            if meta.get("version") != VERSION:
                return None
            stream = Stream(diarize.VadStream(session, data["hidden"], data["context"], data["rest"]))
            stream.probs = [float(value) for value in data["probs"]]
            stream.tail = data["tail"].astype(np.float32)
            stream.vectors = dict(zip((str(k) for k in data["keys"]), data["vectors"]))
    except (OSError, KeyError, ValueError) as error:
        LOG.warning("live diarization cache %s unreadable, starting over: %s", path, error)
        return None
    stream.consumed = list(meta["consumed"])
    stream.skipped = list(meta["skipped"])
    stream.pieces = [
        diarize.Piece(name, diarize._parse(start), offset, seconds) for name, start, offset, seconds in meta["pieces"]
    ]
    stream.cursor = int(meta["cursor"])
    stream.previous_end = diarize._parse(meta["previous_end"]) if meta["previous_end"] else None
    stream.tail_offset = int(meta["tail_offset"])
    return stream


def cache_path(cfg, mid):
    return cfg.meeting_dir(mid) / CACHE


def resume(cfg, mid, items, session):
    path = cache_path(cfg, mid)
    if not path.is_file():
        return None
    stream = load(path, session)
    if stream is None:
        return None
    names = [Path(item[1]).name for item in items]
    if names[: len(stream.consumed)] != stream.consumed:
        LOG.warning("live diarization cache of %s does not match its chunks, diarizing from scratch", mid)
        return None
    return stream


class Live:
    def __init__(self, cfg, mid, start, floor, decode=None, session=None, embed=None):
        self.cfg = cfg
        self.mid = mid
        self.start = start
        self.floor = floor
        self.decode = decode or (lambda path: diarize.decode_chunk(cfg, path))
        self.session = session
        self.embed = embed
        self.stream = None

    def _ready(self):
        if self.session is None:
            self.session = diarize._session(self.cfg.speech_vad_model, self.cfg.diarization_threads)
        if self.embed is None:
            self.embed = diarize.wespeaker_embedder(self.cfg.speaker_model, self.cfg.diarization_threads)
        if self.stream is None:
            path = cache_path(self.cfg, self.mid)
            self.stream = (load(path, self.session) if path.is_file() else None) or Stream(diarize.VadStream(self.session))

    def next_chunk(self, now):
        self._ready()
        done = len(self.stream.consumed)
        items = diarize.others_chunks(self.cfg.audio_dir, self.start, now, floor=self.floor)
        if [Path(p).name for _, p in items[:done]] != self.stream.consumed:
            return None
        if len(items) <= done:
            return None
        t0, path = items[done]
        try:
            complete = chunks.is_complete(t0, path, now)
        except OSError:
            return None
        return (t0, path) if complete else None

    def step(self, t0, path):
        self.stream.add(t0, path, self.decode(path))
        added = self.stream.embed_closed(self.embed)
        out = cache_path(self.cfg, self.mid)
        out.parent.mkdir(parents=True, exist_ok=True)
        self.stream.save(out)
        return added
