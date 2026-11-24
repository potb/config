import logging
import threading
import time
from datetime import datetime, timezone

from . import detect, gate, metrics, screen, slack, state
from . import notify as notify_module
from .recorder import screenshot

LOG = logging.getLogger(__name__)
NOTIFY_TITLE = "meeting-notes"
ALERT_SECONDS = 10
WATCH_SECONDS = 2
AWAY_SECONDS = 1
MIN_WAIT = 0.05
CLOSED = ""
OFF_MEET = (
    "La fenêtre capturée n'affiche plus Meet : mets Meet dans sa propre fenêtre "
    "(onglet détaché). Captures suspendues."
)
BACK_MEET = "La fenêtre capturée affiche de nouveau Meet : captures reprises."


def _utcnow():
    return datetime.now(timezone.utc)


def slack_dm(cfg, text):
    if not cfg.slack:
        return False
    try:
        slack.post_dm(cfg, text)
    except Exception as error:
        LOG.warning("Slack DM failed: %s", error)
        return False
    return True


class Capturer:
    def __init__(
        self,
        cfg,
        run=detect.run,
        environ=None,
        clock=_utcnow,
        notify=notify_module.send,
        dm=slack_dm,
        clients=None,
        grab=screenshot,
        keep=screen.keep,
        timer=time.monotonic,
    ):
        self.cfg = cfg
        self.run = run
        self.clock = clock
        self.notify = notify
        self.dm = dm
        self.clients = clients or (lambda: detect.clients(run, environ))
        self.grab = grab
        self.keep = keep
        self.timer = timer
        self.lock = threading.Lock()
        self.stopped = threading.Event()
        self.thread = None
        self.target = None
        self._reset()

    def _reset(self):
        self.last = None
        self.thumb = None
        self.off_since = None
        self.off_title = None
        self.alerted = False
        self.tracker = None

    def follow(self, mid, app, window):
        with self.lock:
            self.target = (mid, app, window)
            self._reset()
            if self.cfg.ocr_gate:
                self.tracker = gate.Tracker(self.cfg, mid)

    def release(self, now):
        with self.lock:
            if self.target is not None and self.off_since is not None:
                self._gap(self.target[0], now)
            self.target = None
            self._reset()

    def _locate(self, window):
        found = self.clients()
        if found is None:
            return window, None
        return detect.find_window(found, window), found

    def _moved(self, mid, app, window, found):
        if app != detect.MEET_APP:
            return None
        moved = detect.meet_window(found, window.title)
        if moved is None or detect.same_window(moved, window):
            return None
        LOG.info("the call moved to window %s (%r), captures follow it", moved.stable_id or moved.address, moved.title)
        self.target = (mid, app, moved)
        return moved

    def _off(self, app, current):
        if current is None:
            return CLOSED
        if app == detect.MEET_APP and not current.title.startswith(detect.MEET_PREFIX):
            return current.title
        return None

    def step(self, now=None):
        now = now or self.clock()
        with self.lock:
            if self.target is None:
                return False
            mid, app, window = self.target
            if window is None:
                return False
            current, found = self._locate(window)
            title = self._off(app, current)
            if title is not None:
                moved = self._moved(mid, app, window, found)
                if moved is not None:
                    current, title = moved, None
            if title is not None:
                self._away(app, now, title)
                return False
            if self.off_since is not None:
                self._back(mid, now)
            if self.last is not None and (now - self.last).total_seconds() < self.cfg.capture_seconds:
                return False
            self.last = now
            self._capture(mid, current, now)
            return True

    def _away(self, app, now, title):
        if self.off_since is None:
            self.off_since = now
            self.off_title = title
            LOG.warning("captured window no longer shows the call (%r), captures suspended", title)
        if self.alerted or app != detect.MEET_APP:
            return
        if (now - self.off_since).total_seconds() < ALERT_SECONDS:
            return
        self.alerted = True
        self.notify(NOTIFY_TITLE, OFF_MEET, self.run)
        seen = f" Titre vu : « {title} »." if title else " La fenêtre a disparu."
        self.dm(self.cfg, OFF_MEET + seen)

    def _back(self, mid, now):
        if self.alerted:
            self.notify(NOTIFY_TITLE, BACK_MEET, self.run)
        self._gap(mid, now)
        self.off_since = None
        self.off_title = None
        self.alerted = False

    def _gap(self, mid, now):
        gap = {"start": state.iso(self.off_since), "end": state.iso(now), "title": self.off_title}
        try:
            with state.locked(self.cfg.state_path) as st:
                meeting = st["meetings"].get(mid)
                if meeting is not None:
                    meeting.setdefault("screen_gaps", []).append(gap)
        except (OSError, ValueError) as error:
            LOG.warning("could not record the screen gap of %s: %s", mid, error)

    def _capture(self, mid, window, now):
        started = self.timer()
        data = self.grab(window)
        seconds = self.timer() - started
        metrics.record(
            self.cfg,
            mid,
            kind="capture",
            item=screen.capture_stem(now),
            started_at=now,
            done_at=self.clock(),
            seconds=seconds,
            outcome="ok" if data is not None else "failed",
        )
        if data is not None:
            extra = {} if self.tracker is None else {"gate": self.tracker}
            _, self.thumb = self.keep(self.cfg, mid, now, data, self.thumb, **extra)

    def wait_seconds(self, now):
        with self.lock:
            idle = self.target is None or self.target[2] is None
            last, away = self.last, self.off_since is not None
        if idle:
            return WATCH_SECONDS
        if away:
            return AWAY_SECONDS
        if last is None:
            return MIN_WAIT
        due = self.cfg.capture_seconds - (now - last).total_seconds()
        return max(MIN_WAIT, min(WATCH_SECONDS, due))

    def start(self):
        if self.thread is not None and self.thread.is_alive():
            return
        self.stopped.clear()
        self.thread = threading.Thread(target=self._loop, name="capture", daemon=True)
        self.thread.start()

    def _loop(self):
        while not self.stopped.wait(self.wait_seconds(self.clock())):
            try:
                self.step(self.clock())
            except Exception:
                LOG.exception("capture step failed")

    def stop(self):
        self.stopped.set()
