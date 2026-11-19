# screenpipe private guard

`screenpipe-private-guard` pauses screenpipe's screen capture while any private
Chrome window is open, and resumes it once the last one is closed. screenpipe
keeps running the whole time; only its monitors stop.

The script is `pkgs/screenpipe-url/private_guard.py`, shipped in the
`screenpipe-url` package as the `screenpipe-private-guard` program. It reuses
the AT-SPI client of `screenpipe_url.py`. The user service is declared in
`modules/agents/screenpipe-url.nix` and enabled on charon with
`services.screenpipe-url.privateGuard.enable`.

## Why screenpipe cannot filter it

On charon screenpipe captures the whole monitor through `grim`, so its frames
carry no app or window name and `--ignored-windows` has nothing to match. The
Hyprland title of a private Chrome window is the plain page title, with no
`Incognito` marker either. The only reliable marker is Chrome's accessible
frame name on the AT-SPI bus, which ends in `(Incognito)` (or
`(Navigation privée)` in a French UI).

## How it decides

Every `interval` seconds (1 by default):

1. `hyprctl -j clients` lists the Chrome and Chromium windows. With none open,
   the verdict is clear and nothing else is read.
2. A window title containing a private marker is enough for a private verdict.
3. Otherwise the guard lists the frames (role 23) of every Chrome application
   on the AT-SPI bus. A frame name with a private marker gives a private
   verdict.
4. When the bus fails, or lists fewer Chrome frames than Hyprland has Chrome
   windows, the verdict is unknown. Unknown is treated like private: a window
   the guard cannot see is never recorded.

## What it does

On a private or unknown verdict, the guard reads `GET /vision/device/status`
and, for every monitor still recording, calls `POST /vision/device/stop`. It
then deletes the last `lookback` seconds (10 by default) with
`POST /data/delete-range`, to remove frames taken between the window opening
and the pause, and runs the same deletion again `latePurge` seconds later (30
by default) for frames still in the OCR queue at pause time. A delete-range
call also drops `ui_events` and orphan audio chunk rows in that range.

On a clear verdict, it calls `POST /vision/device/start` only for the monitors
it paused itself, so a monitor turned off by hand stays off. The paused set is
kept in `~/.local/state/screenpipe-url/private-guard.json`, so a restart of the
guard still resumes them. If screenpipe restarts while a private window is
open, its monitors come back recording and the guard pauses them again on the
next tick.

The API key comes from `SCREENPIPE_API_KEY` when set, otherwise from
`screenpipe auth token`, and is fetched again after a 401.

The journal only records monitor ids and the verdict, never a window title.

A pause that lasts `notifyDelay` seconds (5 by default) sends one desktop
notification through `notify-send` (shown by dunst on charon), « screenpipe en
pause » with the reason, and its resume sends « screenpipe reprend ». Capture
still stops on the first tick; only the notification waits. A shorter pause,
typically a new Chrome window seen by Hyprland a moment before it reaches the
accessibility bus, sends nothing at all. A pause still in the state file when
the guard restarts counts from the restart. A failed `notify-send` never stops
the guard.

## Accessibility bus

Chrome joins the AT-SPI bus only when `org.a11y.Status IsEnabled` is true when
it starts. On charon the dconf key `toolkit-accessibility` is set, yet the bus
launcher reported `IsEnabled false`, which also stopped
[screenpipe-url](screenpipe-url.md) from finding any Chrome window. The guard
sets `IsEnabled` to true when it starts, but the property was seen false again
later without a known cause: a Chrome started at that moment never joined the
bus, and capture stayed paused for half a day. Setting `IsEnabled` back to true
afterwards does not help, and neither does `--force-renderer-accessibility`.

Chrome also joins the bus when `ACCESSIBILITY_ENABLED=1` is in its environment,
whatever `IsEnabled` says. The `google-chrome` entry of
`modules/lib/catalog.nix` wraps `google-chrome-stable` to set it by default, so
every Chrome launched through that package, including from its desktop files,
is visible to the guard. A Chrome still running from before that wrapper keeps
capture paused until it is restarted.

## Limits

- Chrome and Chromium only. A private window of another browser is recorded.
- The marker is matched in English and French (`Incognito`,
  `Navigation privée`, `InPrivate`).
- A frame captured in the second before the guard reacts is deleted, but it
  may already have reached a consumer that read screenpipe in that window. The
  Honcho export runs hourly, so in practice it never sees it.
- Any Chrome window missing from the bus pauses all capture, including when
  only regular windows are open.

## Testing

```sh
cd pkgs/screenpipe-url && python3 -B -m unittest -v test_private_guard
```

To check the live path, run the built program with a scratch state file, open
a private window with a unique word in it, and search screenpipe for that word
after `latePurge` seconds: it must return nothing, the journal line must say
`paused`, and closing the window must log `resumed`.
