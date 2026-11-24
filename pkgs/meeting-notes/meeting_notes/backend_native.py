from datetime import datetime, timezone

from . import detect, state
from .capture import Capturer
from .recorder import Recorder


def _utcnow():
    return datetime.now(timezone.utc)


class NativeBackend:
    name = "native"

    def __init__(
        self,
        cfg,
        run=detect.run,
        clock=_utcnow,
        recorder=None,
        detector=None,
        environ=None,
        ppid=detect.read_ppid,
        capturer=None,
        threaded=True,
    ):
        self.cfg = cfg
        self.ppid = ppid
        self.run = run
        self.clock = clock
        self.environ = environ
        self.threaded = threaded
        self.recorder = recorder if recorder is not None else Recorder(cfg, run=run)
        self.detector = detector if detector is not None else detect.Detector()
        self.capturer = capturer if capturer is not None else Capturer(cfg, run=run, environ=environ, clock=clock)
        self.captures = cfg.live_mode != "worker"
        self.window = None
        self.meeting_id = None

    def _handle(self, events, now):
        for event in events:
            if event.kind == "start":
                self.recorder.start()
                self.window = event.window
                self.meeting_id = state.meeting_id(event.at)
                if self.captures:
                    self.capturer.follow(self.meeting_id, event.app, event.window)
                    if self.threaded:
                        self.capturer.start()
            elif event.kind == "end":
                self.recorder.stop()
                if self.captures:
                    self.capturer.release(now)
                self.window = None
                self.meeting_id = None
        return events

    def _refresh_window(self, clients):
        if self.window is None:
            return
        self.window = detect.find_window(clients, self.window) or self.window

    def _kept(self):
        active = self.detector.active
        if active is None or active[0] != detect.MEET_APP:
            return None
        return self.window

    def poll(self, now=None):
        now = now or self.clock()
        snap = detect.snapshot(self.run, self.environ)
        if snap is None:
            return []
        streams, clients = snap
        candidate = detect.match_call(
            streams, clients, self.recorder.pids(), self.cfg.ignore_apps, self.ppid, keep=self._kept()
        )
        events = self._handle(self.detector.feed(now, candidate), now)
        if self.detector.active is not None and not events:
            self._refresh_window(clients)
        return events

    def manual_start(self, app, title):
        now = self.clock()
        return self._handle(self.detector.force_start(app, title, now), now)

    def manual_stop(self):
        now = self.clock()
        return self._handle(self.detector.force_stop(now), now)

    def audio_sources(self):
        return self.recorder.sources

    def active(self):
        if self.detector.active is None:
            return None
        app, title, window = self.detector.active
        return {"app": app, "title": title, "window": window, "started_at": self.detector.started_at}

    def close(self):
        self.capturer.stop()
        self.recorder.stop()
