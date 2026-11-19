import io
import json
import os
import tempfile
import unittest

import private_guard as pg
import screenpipe_url as su


class FakeAtspi:
    def __init__(self, apps, broken=False):
        self.apps = apps
        self.broken = broken

    def children(self, dest, path):
        if self.broken:
            raise su.AtspiError("bus down")
        if (dest, path) == (su.REGISTRY, su.ROOT_PATH):
            return [(name, "/app") for name in self.apps]
        return [(dest, f"/w{index}") for index, _ in enumerate(self.apps[dest])]

    def name_and_count(self, dest, path):
        if path == "/app":
            return dest, len(self.apps[dest])
        return self.apps[dest][int(path[2:])][0], 0

    def role(self, dest, path):
        return self.apps[dest][int(path[2:])][1]


def hyprctl(*titles):
    clients = [{"class": "google-chrome", "title": title} for title in titles]
    clients.append({"class": "kitty", "title": "shell"})
    return lambda argv, timeout=None: json.dumps(clients)


def chrome(*names, role=su.ROLE_FRAME):
    return FakeAtspi({"Google Chrome": [(name, role) for name in names], "waybar": []})


class Assess(unittest.TestCase):
    def test_no_chrome_window_is_clear(self):
        self.assertEqual(pg.assess(FakeAtspi({}, broken=True), hyprctl()), pg.CLEAR)

    def test_regular_windows_are_clear(self):
        atspi = chrome("Example - Google Chrome", "Docs - Google Chrome")
        self.assertEqual(pg.assess(atspi, hyprctl("Example - Google Chrome", "Docs - Google Chrome")), pg.CLEAR)

    def test_incognito_accessible_name_is_private(self):
        atspi = chrome("Example - Google Chrome", "Search - Google Chrome (Incognito)")
        self.assertEqual(pg.assess(atspi, hyprctl("Example - Google Chrome", "Search - Google Chrome")), pg.PRIVATE)

    def test_french_private_name_is_private(self):
        atspi = chrome("Recherche - Google Chrome (Navigation privée)")
        self.assertEqual(pg.assess(atspi, hyprctl("Recherche - Google Chrome")), pg.PRIVATE)

    def test_private_title_needs_no_bus(self):
        self.assertEqual(pg.assess(FakeAtspi({}, broken=True), hyprctl("New Incognito tab")), pg.PRIVATE)

    def test_window_missing_from_bus_is_unknown(self):
        atspi = chrome("Example - Google Chrome")
        self.assertEqual(pg.assess(atspi, hyprctl("Example - Google Chrome", "Other - Google Chrome")), pg.UNKNOWN)

    def test_non_frame_children_are_not_counted(self):
        atspi = chrome("menu", role=su.ROLE_PUSH_BUTTON)
        self.assertEqual(pg.assess(atspi, hyprctl("Example - Google Chrome")), pg.UNKNOWN)

    def test_bus_failure_with_chrome_open_is_unknown(self):
        self.assertEqual(pg.assess(FakeAtspi({}, broken=True), hyprctl("Example - Google Chrome")), pg.UNKNOWN)

    def test_hyprctl_failure_is_unknown(self):
        self.assertEqual(pg.assess(chrome(), lambda argv, timeout=None: "not json"), pg.UNKNOWN)


class FakeScreenpipe:
    def __init__(self, monitors):
        self.monitors_state = {monitor_id: True for monitor_id in monitors}
        self.calls = []

    def monitors(self):
        return [{"id": key, "active": value} for key, value in self.monitors_state.items()]

    def stop(self, monitor_id):
        self.calls.append(("stop", monitor_id))
        self.monitors_state[monitor_id] = False

    def start(self, monitor_id):
        self.calls.append(("start", monitor_id))
        self.monitors_state[monitor_id] = True

    def purge(self, start, end):
        self.calls.append(("purge", start, end))


class Clock:
    def __init__(self, now=1000.0):
        self.now = now

    def __call__(self):
        return self.now


class GuardTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.state = os.path.join(self.directory.name, "guard.json")
        self.clock = Clock()
        self.screenpipe = FakeScreenpipe([7, 8])
        self.log = io.StringIO()

    def tearDown(self):
        self.directory.cleanup()

    def guard(self):
        self.notifications = []
        return pg.Guard(
            self.screenpipe,
            self.state,
            lookback=10,
            late_purge=30,
            notify_delay=5,
            clock=self.clock,
            stream=self.log,
            notify=lambda summary, body: self.notifications.append(summary),
        )

    def test_notifies_once_on_a_long_pause_and_once_on_resume(self):
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        self.assertEqual(self.notifications, [])
        self.clock.now += 5
        guard.apply(pg.PRIVATE)
        self.clock.now += 5
        guard.apply(pg.PRIVATE)
        guard.apply(pg.CLEAR)
        guard.apply(pg.CLEAR)
        self.assertEqual(self.notifications, ["screenpipe en pause", "screenpipe reprend"])

    def test_short_pause_sends_no_notification(self):
        guard = self.guard()
        guard.apply(pg.UNKNOWN)
        self.clock.now += 4
        guard.apply(pg.UNKNOWN)
        guard.apply(pg.CLEAR)
        self.assertEqual(self.notifications, [])
        self.assertEqual(self.screenpipe.monitors_state, {7: True, 8: True})

    def test_short_pause_still_stops_capture_at_once(self):
        self.guard().apply(pg.UNKNOWN)
        self.assertEqual(self.screenpipe.monitors_state, {7: False, 8: False})

    def test_delay_restarts_after_a_resume(self):
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        self.clock.now += 10
        guard.apply(pg.CLEAR)
        self.clock.now += 100
        guard.apply(pg.PRIVATE)
        self.clock.now += 1
        guard.apply(pg.PRIVATE)
        self.assertEqual(self.notifications, [])

    def test_pause_loaded_from_state_is_notified_after_the_delay(self):
        self.guard().apply(pg.PRIVATE)
        restarted = self.guard()
        restarted.apply(pg.PRIVATE)
        self.clock.now += 5
        restarted.apply(pg.PRIVATE)
        self.assertEqual(self.notifications, ["screenpipe en pause"])

    def test_notification_failure_is_swallowed(self):
        def failing(argv, timeout=None):
            raise su.AtspiError("notify-send exited 1")

        pg.desktop_notify("a", "b", runner=failing)

    def test_private_pauses_every_monitor_and_purges_lookback(self):
        guard = self.guard()
        self.assertEqual(guard.apply(pg.PRIVATE), "paused")
        self.assertEqual(self.screenpipe.calls, [("stop", 7), ("stop", 8), ("purge", 990.0, 1000.0)])
        self.assertEqual(json.load(open(self.state))["paused"], [7, 8])

    def test_unknown_pauses_too(self):
        self.guard().apply(pg.UNKNOWN)
        self.assertEqual(self.screenpipe.monitors_state, {7: False, 8: False})

    def test_staying_private_does_nothing_more(self):
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        self.screenpipe.calls.clear()
        self.clock.now += 1
        guard.apply(pg.PRIVATE)
        self.assertEqual(self.screenpipe.calls, [])

    def test_late_purge_repeats_the_same_range(self):
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        self.screenpipe.calls.clear()
        self.clock.now += 31
        guard.apply(pg.PRIVATE)
        self.assertEqual(self.screenpipe.calls, [("purge", 990.0, 1000.0)])
        self.clock.now += 31
        guard.apply(pg.PRIVATE)
        self.assertEqual(self.screenpipe.calls, [("purge", 990.0, 1000.0)])

    def test_clear_resumes_only_what_the_guard_paused(self):
        self.screenpipe.monitors_state[8] = False
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        guard.apply(pg.CLEAR)
        self.assertEqual(self.screenpipe.monitors_state, {7: True, 8: False})
        self.assertEqual(json.load(open(self.state))["paused"], [])

    def test_clear_without_pause_touches_nothing(self):
        self.guard().apply(pg.CLEAR)
        self.assertEqual(self.screenpipe.calls, [])

    def test_restarted_screenpipe_is_paused_again(self):
        guard = self.guard()
        guard.apply(pg.PRIVATE)
        self.screenpipe.monitors_state = {7: True, 8: True}
        self.screenpipe.calls.clear()
        guard.apply(pg.PRIVATE)
        self.assertIn(("stop", 7), self.screenpipe.calls)

    def test_pause_survives_a_guard_restart(self):
        self.guard().apply(pg.PRIVATE)
        restarted = self.guard()
        restarted.apply(pg.CLEAR)
        self.assertEqual(self.screenpipe.monitors_state, {7: True, 8: True})

    def test_log_names_no_window(self):
        self.guard().apply(pg.PRIVATE)
        self.assertNotIn("Chrome", self.log.getvalue())


class FailingGuard:
    def apply(self, verdict):
        raise pg.ScreenpipeError("connection refused")


class Tick(unittest.TestCase):
    def test_errors_are_logged_not_raised(self):
        stream = io.StringIO()
        log = su.ThrottledLog(stream=stream)
        self.assertIsNone(pg.guarded_tick(FailingGuard(), chrome(), log, hyprctl()))
        self.assertIn("connection refused", stream.getvalue())


class Settings(unittest.TestCase):
    def test_defaults(self):
        config = pg.settings({})
        self.assertEqual((config["interval"], config["lookback"], config["late_purge"], config["notify_delay"]), (1.0, 10.0, 30.0, 5.0))

    def test_iso_is_utc(self):
        self.assertEqual(pg.iso(0), "1970-01-01T00:00:00Z")


if __name__ == "__main__":
    unittest.main()
