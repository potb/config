import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

import screenpipe_url as su

CLEAR = "clear"
PRIVATE = "private"
UNKNOWN = "unknown"

HTTP_TIMEOUT_SECONDS = 3.0


class ScreenpipeError(Exception):
    pass


def chrome_windows(runner=su.run_command):
    try:
        clients = json.loads(runner(["hyprctl", "-j", "clients"]))
    except ValueError as error:
        raise su.AtspiError(f"hyprctl: {error}") from error
    return [client for client in clients if su.is_browser_class(client.get("class"))]


def accessible_frames(atspi):
    names = []
    for dest, path in atspi.children(su.REGISTRY, su.ROOT_PATH):
        try:
            name, _ = atspi.name_and_count(dest, path)
        except su.AtspiError:
            continue
        if not any(word in name.lower() for word in su.BROWSER_APP_NAMES):
            continue
        for child_dest, child in atspi.children(dest, path):
            if atspi.role(child_dest, child) == su.ROLE_FRAME:
                frame_name, _ = atspi.name_and_count(child_dest, child)
                names.append(frame_name)
    return names


def assess(atspi, runner=su.run_command):
    try:
        windows = chrome_windows(runner)
    except su.AtspiError:
        return UNKNOWN
    if not windows:
        return CLEAR
    if su.is_private(*(window.get("title") for window in windows)):
        return PRIVATE
    try:
        frames = accessible_frames(atspi)
    except su.AtspiError:
        return UNKNOWN
    if su.is_private(*frames):
        return PRIVATE
    if len(frames) < len(windows):
        return UNKNOWN
    return CLEAR


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def screenpipe_token(runner=subprocess.run):
    token = os.environ.get("SCREENPIPE_API_KEY")
    if token:
        return token
    try:
        result = runner(["screenpipe", "auth", "token"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ScreenpipeError(f"screenpipe auth token: {error}") from error
    lines = result.stdout.strip().splitlines()
    if result.returncode != 0 or not lines:
        raise ScreenpipeError(f"screenpipe auth token exited {result.returncode}")
    return lines[-1].strip()


class Screenpipe:
    def __init__(self, base_url, token_source=screenpipe_token, opener=urllib.request.urlopen):
        self.base_url = base_url.rstrip("/")
        self.token_source = token_source
        self.opener = opener
        self.token = None

    def request(self, method, path, body=None, retry=True):
        if self.token is None:
            self.token = self.token_source()
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base_url + path, data=data, method=method)
        request.add_header("Authorization", f"Bearer {self.token}")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with self.opener(request, timeout=HTTP_TIMEOUT_SECONDS) as response:
                return json.loads(response.read() or b"null")
        except urllib.error.HTTPError as error:
            if error.code == 401 and retry:
                self.token = None
                return self.request(method, path, body, retry=False)
            raise ScreenpipeError(f"{method} {path}: HTTP {error.code}") from error
        except (urllib.error.URLError, OSError, ValueError) as error:
            raise ScreenpipeError(f"{method} {path}: {error}") from error

    def monitors(self):
        return self.request("GET", "/vision/device/status") or []

    def stop(self, monitor_id):
        return self.request("POST", "/vision/device/stop", {"monitor_id": monitor_id})

    def start(self, monitor_id):
        return self.request("POST", "/vision/device/start", {"monitor_id": monitor_id})

    def purge(self, start, end):
        return self.request("POST", "/data/delete-range", {"start": iso(start), "end": iso(end), "local_only": True})


def load_paused(path):
    try:
        with open(path, encoding="utf-8") as handle:
            return set(json.load(handle).get("paused", []))
    except (OSError, ValueError, AttributeError):
        return set()


def save_paused(path, paused):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    temporary = path + ".tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump({"paused": sorted(paused)}, handle)
    os.replace(temporary, path)


class Guard:
    def __init__(self, screenpipe, state_path, lookback, late_purge, notify_delay=5, clock=time.time, stream=sys.stderr, notify=lambda summary, body: None):
        self.screenpipe = screenpipe
        self.state_path = state_path
        self.lookback = lookback
        self.late_purge = late_purge
        self.notify_delay = notify_delay
        self.clock = clock
        self.stream = stream
        self.notify = notify
        self.paused = load_paused(state_path)
        self.paused_since = clock() if self.paused else None
        self.pause_notified = False
        self.purges = []

    def say(self, message):
        print(f"private-guard: {message}", file=self.stream, flush=True)

    def apply(self, verdict):
        self.run_due_purges()
        if verdict == CLEAR:
            return self.resume()
        return self.pause(verdict)

    def pause(self, verdict):
        recording = [monitor["id"] for monitor in self.screenpipe.monitors() if monitor.get("active")]
        if recording:
            self.stop(recording, verdict)
        self.notify_long_pause(verdict)
        return "paused"

    def stop(self, recording, verdict):
        for monitor_id in recording:
            self.screenpipe.stop(monitor_id)
            self.paused.add(monitor_id)
        save_paused(self.state_path, self.paused)
        now = self.clock()
        if self.paused_since is None:
            self.paused_since = now
        start = now - self.lookback
        self.screenpipe.purge(start, now)
        self.purges.append((now + self.late_purge, start, now))
        self.say(f"paused monitors {sorted(recording)} ({verdict}), purged the last {self.lookback:g}s")

    def notify_long_pause(self, verdict):
        if self.pause_notified or self.paused_since is None:
            return
        if self.clock() - self.paused_since < self.notify_delay:
            return
        reason = "fenêtre privée ouverte" if verdict == PRIVATE else "fenêtre Chrome non vérifiable"
        self.notify("screenpipe en pause", f"Capture d'écran arrêtée : {reason}.")
        self.pause_notified = True

    def resume(self):
        if not self.paused:
            return "recording"
        known = {monitor["id"] for monitor in self.screenpipe.monitors()}
        for monitor_id in sorted(self.paused & known):
            self.screenpipe.start(monitor_id)
        self.say(f"resumed monitors {sorted(self.paused & known)}")
        self.paused = set()
        save_paused(self.state_path, self.paused)
        if self.pause_notified:
            self.notify("screenpipe reprend", "Capture d'écran relancée.")
        self.paused_since = None
        self.pause_notified = False
        return "recording"

    def run_due_purges(self):
        now = self.clock()
        due = [purge for purge in self.purges if purge[0] <= now]
        for purge in due:
            self.screenpipe.purge(purge[1], purge[2])
            self.purges.remove(purge)


def desktop_notify(summary, body, runner=su.run_command):
    try:
        runner(["notify-send", "--app-name=screenpipe", "--expire-time=4000", summary, body])
    except su.AtspiError:
        pass


def enable_accessibility(runner=su.run_command):
    runner(["busctl", "--user", "set-property", "org.a11y.Bus", "/org/a11y/bus", "org.a11y.Status", "IsEnabled", "b", "true"])


def settings(environ):
    state = environ.get("PRIVATE_GUARD_STATE") or os.path.expanduser("~/.local/state/screenpipe-url/private-guard.json")
    return {
        "state": state,
        "interval": float(environ.get("PRIVATE_GUARD_INTERVAL", "1")),
        "lookback": float(environ.get("PRIVATE_GUARD_LOOKBACK", "10")),
        "late_purge": float(environ.get("PRIVATE_GUARD_LATE_PURGE", "30")),
        "notify_delay": float(environ.get("PRIVATE_GUARD_NOTIFY_DELAY", "5")),
        "url": environ.get("PRIVATE_GUARD_SCREENPIPE_URL", "http://127.0.0.1:3030"),
    }


def guarded_tick(guard, atspi, log, runner=su.run_command):
    try:
        return guard.apply(assess(atspi, runner))
    except (ScreenpipeError, su.AtspiError, OSError) as error:
        log.error(str(error))
        return None


def main(argv):
    config = settings(os.environ)
    log = su.ThrottledLog()
    try:
        enable_accessibility()
    except su.AtspiError as error:
        log.error(f"could not enable the accessibility bus: {error}")
    guard = Guard(Screenpipe(config["url"]), config["state"], config["lookback"], config["late_purge"], config["notify_delay"], notify=desktop_notify)
    atspi = su.Atspi()
    while True:
        guarded_tick(guard, atspi, log)
        time.sleep(config["interval"])


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
