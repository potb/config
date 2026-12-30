# screenpipe

screenpipe records the screen and audio on charon. The package lives in
`pkgs/screenpipe/package.nix` and the user service in
`hosts/charon/modules/screenpipe.nix`.

The service records the screen only, with `--disable-audio`. Audio is left to
`meeting-notes` (see [meeting-notes.md](meeting-notes.md)): on two 45 min
French calls, screenpipe's own transcription kept about half of what was said,
with English filler, shuffled segments and wrong names, where whisper large-v3
in `meeting-notes` kept over 90 %. `--language french --language english`
stays for the OCR language hint.

Screen capture pauses while a private Chrome window is open, see
[screenpipe private guard](screenpipe-private-guard.md).

## Version

The `screenpipe-cli` flake input is pinned to 0.4.58. From 0.4.59 on,
screenpipe runs OCR only when it knows the focused window sits on the
captured monitor, and it reads that window only on macOS and Windows: on
Linux `monitor_hosts_focused_window` always returns false, so `tesseract` is
never called and every frame is stored with empty text and no app name. On
charon this went unnoticed from 2026-12-08, when an input update moved from
0.4.58 to 0.4.59, until 2026-12-21.

0.4.58 reads the storage written by 0.4.59 to 0.4.61: their last schema
migration is one 0.4.58 already ships. Before raising the pin, run the new
version against a copy of `~/.screenpipe` (back up `index.sqlite` with
`sqlite3 .backup` first, then copy `payloads`, so every committed payload is
present) on another `--port` and `--data-dir`, and check that frames get OCR
text, for example from `read` lines in `journalctl --user -u meeting-notes-ocr`.

## OCR wrapper

On Linux, screenpipe runs the `tesseract` binary that ships next to its own
executable, once per captured frame, on the full 3840x2160 screenshot. Plain
tesseract takes 1.7s on a terminal frame and 5.3s on a busy Slack frame, uses
one core, and misses a lot of small UI text. Frames then queue up and
screenpipe drops them after 15s.

The package renames the bundled binary to `tesseract-real` and installs
`pkgs/ocrwrap/ocrwrap.py` as `tesseract` in its place. screenpipe calls it
with the same arguments and reads the same TSV output. The same script ships as
the standalone `ocrwrap` program, see [ocrwrap](ocrwrap.md). The wrapper:

1. Decodes the frame to grayscale and computes a Sobel edge map with one
   ffmpeg call.
2. Erases long single-row horizontal rules (terminal separators), because
   tesseract misreads text sitting on them.
3. Splits the frame into text boxes with a recursive XY cut: blank columns
   first, then blank rows. Columns that are inked over most of a region's
   height (pane borders) are ignored, and regions with no blank row are cut at
   their least-inked rows. Empty screen area is never sent to tesseract.
4. Inverts boxes whose most common gray value is dark, so light-on-dark text
   reads correctly.
5. Runs tesseract (`--psm 6`) on all boxes at native scale, batching many
   boxes per process through tesseract's image-list input so each process
   loads the model once, with one batch per CPU.
6. Retries boxes whose mean word confidence is below 80 at 2x scale, and keeps
   whichever attempt scores higher (confidence times alphanumeric characters).
7. Merges the per-box TSV back into frame coordinates.

Any failure falls back to running `tesseract-real` with the original
arguments. Calls that are not a `stdout ... tsv` OCR request, such as
`--version`, pass straight through.

The wrapper lowers its own priority to nice 10 so OCR bursts do not compete
with foreground work.

### On the GPU

When `services.meeting-notes.ocrEngine` is `rapidocr-gpu`, charon's screenpipe
service sets `OW_GPU_SOCKET=%t/meeting-notes/ocr.sock`, the socket of the
`meeting-notes-ocr` server (see
[meeting-notes](meeting-notes.md#the-gpu-ocr-server)). The wrapper then sends
the frame path there first and turns the answer into the same TSV: one block,
paragraph and line per detected text line, and one word row per word, the
line box split between its words in proportion to their length, with the
line score as confidence. Nothing runs on the CPU but the request. When the
socket is missing, the server is still compiling its shapes, or it does not
answer within `OW_GPU_TIMEOUT` seconds, the wrapper logs
`ocrwrap: gpu unavailable` or `ocrwrap: gpu refused` and runs the tesseract
pipeline above. charon sets the timeout to 180 seconds instead of the default
30: the server reads one image at a time, so behind a meeting's backlog a
request can wait longer than 30 seconds, and the tesseract fallback then takes
CPU from the server while the server still reads the abandoned image.

### Measured on charon (i9-14900K)

Recall is the share of visible words found, scored against a hand-transcribed
ground truth.

| Frame | Plain tesseract | Wrapper |
|---|---|---|
| Terminal (Ghostty, 4K) | 1.8s, 93.0% | 0.9s, 99.1% (every terminal word; misses are status-bar pills) |
| Slack plus herdr (4K) | 5.3s, 59.9% | 1.9s, 93.9% |

CPU time per frame is about 4s for the terminal frame and 20s for the Slack
frame, spread across all cores.

### Tuning

Environment variables on the screenpipe service override the defaults:

- `OW_CANDIDATES`: comma-separated `psm:scale` passes, tried in order on
  boxes still below the confidence threshold. Default `6:1,6:2`. `6:1` alone
  halves CPU at about 87% recall on busy UI frames. `6:1,6:2,11:2` reaches 96%
  on Slack at about 1.5x the CPU.
- `OW_ACCEPT`: mean word confidence that stops further passes. Default 80.
- `OW_LANG`: tesseract language string. Defaults to the `-l` value screenpipe
  passes. charon sets `eng+fra`: `eng` alone already reads most French accents
  but misses some (`coûts`, `Peïo`), `fra` alone drops English words in the
  terminal, and `eng+fra` keeps both at about 1.7x the CPU of `eng`. The
  package ships `fra.traineddata` from nixpkgs next to the bundled English
  model.
- `OW_NICE`: nice increment for the wrapper and its tesseract processes.
  Default 10.
- `OW_WORKERS`: number of parallel tesseract batches. Defaults to the CPU
  count.
- `OW_PROFILE=1`: logs per-stage timings to stderr.
