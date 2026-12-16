# ocrwrap

`pkgs/ocrwrap/` packages `ocrwrap.py` as a standalone program. It is a front
end for tesseract that cuts a large screenshot into text boxes, recognises each
box and merges the result into one TSV. How the cutting works is described in
[screenpipe](screenpipe.md#ocr-wrapper), which installs the same script as its bundled
`tesseract`.

## Package

`pkgs/ocrwrap/package.nix` installs:

- `$out/libexec/ocrwrap/ocrwrap.py`, byte for byte the file in the repository.
- `$out/bin/ocrwrap`, a wrapper that runs `python3 -I` on that script with
  `REAL_TESSERACT` set to `tesseract5` built with the `eng` and `fra`
  languages, `ffmpeg` on `PATH` and `OW_LANG` defaulting to `eng+fra`.

The overlay exposes it as `pkgs.ocrwrap`:

```sh
nix build .#nixosConfigurations.charon.pkgs.ocrwrap
```

## Calls

`ocrwrap <image> stdout -l eng+fra tsv` prints tesseract TSV on stdout. The
frame is cut into boxes first, so the boxes carry the coordinates of the whole
image.

Any other call goes to tesseract unchanged: a first argument that starts with
`-`, a second argument other than `stdout`, or no `tsv` among the arguments.
The same happens when the pipeline fails, after a line on stderr starting with
`ocrwrap: fallback`.

`-l` picks the language of the call. `OW_LANG`, when set, wins over it.

With `OW_GPU_SOCKET` set, a TSV call first asks the GPU OCR server of
meeting-notes on that socket and prints its lines as TSV; the tesseract
pipeline only runs when the server is missing, compiling or too slow. See
[screenpipe](screenpipe.md#on-the-gpu).

## Variables

| Variable          | Default   | Meaning                                                            |
| ----------------- | --------- | ------------------------------------------------------------------ |
| `REAL_TESSERACT`  | set       | tesseract to call; without it the script looks for a sibling or `PATH` |
| `OW_LANG`         | `eng+fra` | tesseract languages, overrides `-l`                                |
| `OW_CANDIDATES`   | `6:1,6:2` | `psm:scale` attempts in order, a box is retried while unconfident  |
| `OW_ACCEPT`       | `80`      | mean confidence that stops the retries                             |
| `OW_SMALLTEXT`    | `0`       | line height in pixels under which a box is scaled up, 0 disables   |
| `OW_SMALLSCALE`   | `2`       | scale for small text                                               |
| `OW_NICE`         | `10`      | niceness of the process, 0 disables                                |
| `OW_WORKERS`      | CPU count | parallel tesseract processes                                       |
| `OW_BAND`         | `80`      | tallest box in pixels before it is cut by rows                     |
| `OW_PAD`          | `6`       | padding around each box                                            |
| `OW_THRESH`       | `24`      | edge strength that counts as ink                                   |
| `OW_LINEFRAC`     | `0.5`     | share of a column or region height that makes it a border          |
| `OW_MINROW`       | `3`       | ink pixels that make a row part of a text line                     |
| `OW_COLGAP`       | `60`      | blank columns that separate two boxes                              |
| `OW_MINCOL`       | `3`       | ink pixels that make a column part of a box                        |
| `OW_INVERT`       | `auto`    | `0`, `1` or `auto` to invert dark boxes                            |
| `OW_RULE`         | `200`     | length of a horizontal rule to erase, 0 disables                   |
| `OW_EXTRA`        |           | extra tesseract arguments, split on spaces                         |
| `OW_PROFILE`      |           | when set, prints stage timings on stderr                           |
| `OW_GPU_SOCKET`   |           | GPU OCR server socket to try before tesseract                      |
| `OW_GPU_TIMEOUT`  | `30`      | seconds to wait for the GPU OCR server                             |

## Smoke test

Draw a word with ffmpeg and read it back:

```sh
ffmpeg -f lavfi -i color=c=white:s=800x200 \
  -vf "drawtext=fontfile=<font.ttf>:text=HELLO:fontsize=72:x=40:y=60" \
  -frames:v 1 img.png
ocrwrap img.png stdout -l eng+fra tsv | awk -F'\t' '$12 != "" {print $12}'
```

The output contains `HELLO`.
