# Whisper models and tools

`pkgs/whisper-models/models.nix` fetches the speech models with fixed hashes.
The overlay exposes the set as `pkgs.whisper-models`, and keeps
`pkgs.meeting-notes-models` as an alias of it so `modules/dev/meeting-notes.nix`
does not change.

## Attributes

| Attribute             | File                                    | Used by                       |
| --------------------- | --------------------------------------- | ----------------------------- |
| `large-v3`            | `ggml-large-v3.bin`                     | `whisper-cli`, default model  |
| `large-v3-turbo`      | `ggml-large-v3-turbo.bin`               | `whisper-cli`, bench only     |
| `silero-vad`          | `ggml-silero-v5.1.2.bin`                | `whisper-cli --vad-model`     |
| `silero-vad-onnx`     | `silero_vad.onnx`                       | diarization, onnxruntime      |
| `wespeaker-resnet34`  | `wespeaker_en_voxceleb_resnet34.onnx`   | speaker embeddings            |

`silero-vad` is the ggml build and cannot be read by onnxruntime. The ONNX one
is `silero-vad-onnx`.

## Tools

`whisper-cli` and `whisper-vad-speech-segments` come from
`pkgs.whisper-cpp-vulkan` in nixpkgs, which already runs on its own. There is no
wrapper in this repository.

## Argv

`meeting_notes/asr.py` builds these command lines. A program that reproduces its
transcription must pass the same arguments.

Prefilter, run before whisper on every chunk:

```sh
ffmpeg -y -loglevel error -i <src> -ar 16000 -ac 1 -af highpass=f=80 <wav>
```

Transcription, with `<vt>` the VAD threshold (`0.6` by default) and `-vp <pad>`
present only when a speech pad is set:

```sh
whisper-cli -m <model> -f <wav> \
  --vad --vad-model <silero-vad> -vt <vt> [-vp <pad>] \
  --suppress-nst -bs 8 -bo 5 -l <language> \
  --prompt <prompt> -oj -ojf -of <prefix> -np
```

On the `cpu` device the arguments `-ng -t <threads>` are appended, with 4
threads when none is given. On `vulkan` nothing is appended.

Speech detection, which counts the segments of a chunk:

```sh
whisper-vad-speech-segments -vm <silero-vad> -vt <vt> [-vp <pad>] -np -f <wav>
```

Its output must contain `Detected <n> speech segments`.

Volume check before transcription:

```sh
ffmpeg -hide_banner -nostats -i <path> -af volumedetect -f null -
```

On Linux, background runs are prefixed with `ionice -c3 nice -n19`. See
[meeting-notes](meeting-notes.md#models) for the module options that pick the
model and the device.
