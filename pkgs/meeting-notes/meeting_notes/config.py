import math
import os
import re
import shlex
from dataclasses import dataclass
from pathlib import Path

from . import overlap as overlap_setting
from . import vad as vad_setting

BACKENDS = ("native", "screenpipe")
SLACK_DESTINATIONS = ("dm", "channel")
NEVER = "never"
CAPTURE_FORMATS = ("webp", "png")
OCR_ENGINES = ("tesseract", "rapidocr", "rapidocr-gpu")
LIVE_MODES = ("thread", "worker")
WHISPER_DEVICES = ("vulkan", "cpu")
SIDELOCK_MODES = ("block", "warn")
OFF = "off"
OCR_GATE_MODES = (OFF, "on")
SHARE_LABEL = r"(?im)\bpresenting\b|\bvous présentez\b|^.{1,60}\bprésente\s*$"
TRANSCRIPT_CUE = (
    r"(?i)\b(?:partag\w*|montr\w*|voi[rst]|voy\w*|see|share\w*|show\w*)(?:\W+\w+){0,3}?\W+(?:[ée]crans?|screens?)\b"
    r"|\b(?:[ée]crans?|screens?)(?:\W+\w+){0,3}?\W+(?:partag\w*|shared?|visible)\b"
)


def _flag(environ, name, default):
    raw = environ.get(name)
    if raw is None or raw == "":
        return default
    if raw not in ("0", "1"):
        raise ValueError(f"{name} must be 0 or 1, got {raw!r}")
    return raw == "1"


def _int(environ, name, default):
    raw = environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        return int(raw)
    except ValueError:
        raise ValueError(f"{name} must be an integer, got {raw!r}") from None


def _positive(environ, name, default):
    value = _int(environ, name, default)
    if value < 1:
        raise ValueError(f"{name} must be a positive integer, got {value!r}")
    return value


def _float(environ, name, default):
    raw = environ.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = float(raw)
    except ValueError:
        raise ValueError(f"{name} must be a number, got {raw!r}") from None
    if not math.isfinite(value):
        raise ValueError(f"{name} must be a finite number, got {raw!r}")
    return value


def _optional_float(environ, name, default):
    if environ.get(name) == OFF:
        return None
    return _float(environ, name, default)


def _choice(environ, name, default, choices):
    value = _str(environ, name, default)
    if value not in choices:
        raise ValueError(f"{name} must be one of {choices}, got {value!r}")
    return value


def _retention(environ, name, default):
    raw = environ.get(name)
    if raw is None or raw == "":
        return default
    if raw == NEVER:
        return None
    days = _int(environ, name, default)
    if days < 1:
        raise ValueError(f"{name} must be a positive number of days or {NEVER!r}, got {raw!r}")
    return days


def _str(environ, name, default):
    raw = environ.get(name)
    return raw if raw else default


def _str_or_file(environ, name):
    value = _str(environ, name, "")
    path = environ.get(f"{name}_FILE")
    if value or not path:
        return value
    try:
        return Path(path).read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def _argv(environ, name):
    try:
        return tuple(shlex.split(environ.get(name) or ""))
    except ValueError as error:
        raise ValueError(f"{name} is not a valid command line: {error}") from None


def _list(environ, name):
    raw = environ.get(name) or ""
    return tuple(item.strip().lower() for item in raw.split(",") if item.strip())


def _vad(environ):
    threshold = environ.get("MEETING_NOTES_VAD_THRESHOLD") or None
    pad = environ.get("MEETING_NOTES_VAD_PAD_MS")
    if threshold is None and not pad:
        return None
    try:
        threshold = vad_setting.parse_threshold(threshold or vad_setting.VAD_THRESHOLD)
    except ValueError as error:
        raise ValueError(f"MEETING_NOTES_VAD_THRESHOLD: {error}") from None
    try:
        pad = vad_setting.parse_pad(pad)
    except ValueError as error:
        raise ValueError(f"MEETING_NOTES_VAD_PAD_MS: {error}") from None
    return threshold, pad


def _overlap(environ):
    raw = environ.get("MEETING_NOTES_ASR_OVERLAP")
    if raw is None or raw == "":
        return None
    try:
        return overlap_setting.parse_seconds(raw)
    except ValueError as error:
        raise ValueError(f"MEETING_NOTES_ASR_OVERLAP: {error}") from None


def _models(environ, name):
    found = []
    for item in (environ.get(name) or "").split(","):
        if not item.strip():
            continue
        key, sep, value = item.partition("=")
        key, value = key.strip(), value.strip()
        if not sep or not key or not value:
            raise ValueError(f"{name} must be a comma-separated list of name=path, got {item.strip()!r}")
        found.append((key, Path(value)))
    return tuple(found)


def _path(environ, name, default):
    raw = environ.get(name)
    return Path(raw) if raw else default


def _runtime_dir(environ):
    raw = environ.get("XDG_RUNTIME_DIR")
    return Path(raw) if raw else Path(f"/run/user/{os.getuid()}")


def _share(environ, name, default):
    value = _float(environ, name, default)
    if not 0 <= value <= 1:
        raise ValueError(f"{name} must be between 0 and 1, got {value!r}")
    return value


def _pattern(environ, name, default):
    value = _str(environ, name, default)
    try:
        re.compile(value)
    except re.error as error:
        raise ValueError(f"{name} is not a valid regular expression: {error}") from None
    return value


def _crop(environ):
    top = _share(environ, "MEETING_NOTES_OCR_GATE_CROP_TOP", 0.085)
    bottom = _share(environ, "MEETING_NOTES_OCR_GATE_CROP_BOTTOM", 0.915)
    if top >= bottom:
        raise ValueError(f"MEETING_NOTES_OCR_GATE_CROP_TOP ({top}) must be below the bottom crop ({bottom})")
    return top, bottom


@dataclass(frozen=True)
class Config:
    data_dir: Path
    meetings_dir: Path
    backend: str
    live: bool
    language: str
    owner: str
    whisper: str
    model: Path | None
    vad_model: Path | None
    ffmpeg: str
    opencode: str
    notes_model: str
    tesseract: str
    ocr_languages: str
    retention_days: int | None
    min_minutes: int
    slack: bool
    slack_post_to: str
    slack_channel: str
    slack_user: str
    slack_token_file: Path | None
    screenpipe: str
    screenpipe_url: str
    audio_dir: Path
    ignore_apps: tuple[str, ...] = ()
    diarization: bool = False
    diarization_threads: int = 4
    diarization_max_delay: int = 180
    speaker_model: Path | None = None
    speech_vad_model: Path | None = None
    voices_dir: Path | None = None
    vad_bin: str = "whisper-vad-speech-segments"
    mic_source: str = ""
    monitor_source: str = ""
    glossary_repo: Path | None = None
    capture_seconds: int = 300
    capture_format: str = "webp"
    cwebp: str = "cwebp"
    ocr_engine: str = "tesseract"
    rapidocr_python: str = "python3"
    ocr_socket: Path | None = None
    ocr_threads: int = 4
    screen_terms: bool = False
    live_mode: str = "thread"
    live_device: str = "vulkan"
    live_threads: int = 4
    asr_device: str = "vulkan"
    asr_threads: int = 4
    mic_floor_db: float = -42.0
    diarization_weak_margin: float | None = 0.05
    sidelock: str = "block"
    vad: tuple[str, int | None] | None = None
    asr_overlap: float | None = None
    models: tuple[tuple[str, Path], ...] = ()
    asr_cache_dir: Path | None = None
    ocr_gate: bool = False
    ocr_gate_edge_min: float = 0.085
    ocr_gate_cue_edge_min: float = 0.05
    ocr_gate_white_min: float = 0.25
    ocr_gate_crop: tuple[float, float] = (0.085, 0.915)
    ocr_gate_sample_seconds: int = 30
    ocr_gate_hold_seconds: int = 20
    ocr_gate_share_label: str = SHARE_LABEL
    ocr_gate_transcript_cue: str = TRANSCRIPT_CUE
    context_command: str = ""
    finished_command: tuple[str, ...] = ()

    @classmethod
    def from_env(cls, environ=os.environ):
        home = Path(environ.get("HOME") or Path.home())
        data_dir = _path(environ, "MEETING_NOTES_DATA_DIR", home / ".local/share/meeting-notes")
        backend = _str(environ, "MEETING_NOTES_BACKEND", "native")
        if backend not in BACKENDS:
            raise ValueError(f"MEETING_NOTES_BACKEND must be one of {BACKENDS}, got {backend!r}")
        slack_post_to = _str(environ, "MEETING_NOTES_SLACK_POST_TO", "dm")
        if slack_post_to not in SLACK_DESTINATIONS:
            raise ValueError(
                f"MEETING_NOTES_SLACK_POST_TO must be one of {SLACK_DESTINATIONS}, got {slack_post_to!r}"
            )
        default_audio = data_dir / "audio" if backend == "native" else home / ".screenpipe/data"
        model = environ.get("MEETING_NOTES_MODEL")
        vad_model = environ.get("MEETING_NOTES_VAD_MODEL")
        whisper = _str(environ, "MEETING_NOTES_WHISPER", "whisper-cli")
        sibling = Path(whisper).parent / "whisper-vad-speech-segments" if "/" in whisper else None
        return cls(
            data_dir=data_dir,
            meetings_dir=_path(environ, "MEETING_NOTES_MEETINGS_DIR", home / "Meetings"),
            backend=backend,
            live=_flag(environ, "MEETING_NOTES_LIVE", False),
            language=_str(environ, "MEETING_NOTES_LANGUAGE", "fr"),
            owner=_str(environ, "MEETING_NOTES_OWNER", "Peïo"),
            whisper=whisper,
            model=Path(model) if model else None,
            vad_model=Path(vad_model) if vad_model else None,
            ffmpeg=_str(environ, "MEETING_NOTES_FFMPEG", "ffmpeg"),
            opencode=_str(environ, "MEETING_NOTES_OPENCODE", "opencode"),
            notes_model=_str(environ, "MEETING_NOTES_NOTES_MODEL", "claude-agent/sonnet"),
            context_command=_str(environ, "MEETING_NOTES_CONTEXT_COMMAND", ""),
            finished_command=_argv(environ, "MEETING_NOTES_FINISHED_COMMAND"),
            tesseract=_str(environ, "MEETING_NOTES_TESSERACT", "tesseract"),
            ocr_languages=_str(environ, "MEETING_NOTES_OCR_LANGUAGES", "eng+fra"),
            retention_days=_retention(environ, "MEETING_NOTES_RETENTION_DAYS", 7),
            min_minutes=_int(environ, "MEETING_NOTES_MIN_MINUTES", 5),
            slack=_flag(environ, "MEETING_NOTES_SLACK", False),
            slack_post_to=slack_post_to,
            slack_channel=_str_or_file(environ, "MEETING_NOTES_SLACK_CHANNEL"),
            slack_user=_str_or_file(environ, "MEETING_NOTES_SLACK_USER"),
            slack_token_file=_path(environ, "MEETING_NOTES_SLACK_TOKEN_FILE", None),
            screenpipe=_str(environ, "MEETING_NOTES_SCREENPIPE", "screenpipe"),
            screenpipe_url=_str(environ, "MEETING_NOTES_SCREENPIPE_URL", "http://127.0.0.1:3030"),
            audio_dir=_path(environ, "MEETING_NOTES_AUDIO_DIR", default_audio),
            ignore_apps=_list(environ, "MEETING_NOTES_IGNORE_APPS"),
            diarization=_flag(environ, "MEETING_NOTES_DIARIZATION", False),
            diarization_threads=_int(environ, "MEETING_NOTES_DIARIZATION_THREADS", 4),
            diarization_max_delay=_int(environ, "MEETING_NOTES_DIARIZATION_MAX_DELAY", 180),
            speaker_model=_path(environ, "MEETING_NOTES_SPEAKER_MODEL", None),
            speech_vad_model=_path(environ, "MEETING_NOTES_DIARIZATION_VAD_MODEL", None),
            voices_dir=_path(environ, "MEETING_NOTES_VOICES_DIR", data_dir / "voices"),
            vad_bin=_str(environ, "MEETING_NOTES_VAD_BIN", str(sibling) if sibling else "whisper-vad-speech-segments"),
            mic_source=_str(environ, "MEETING_NOTES_MIC_SOURCE", ""),
            monitor_source=_str(environ, "MEETING_NOTES_MONITOR_SOURCE", ""),
            glossary_repo=_path(environ, "MEETING_NOTES_GLOSSARY_REPO", None),
            capture_seconds=_positive(environ, "MEETING_NOTES_CAPTURE_SECONDS", 300),
            capture_format=_choice(environ, "MEETING_NOTES_CAPTURE_FORMAT", "webp", CAPTURE_FORMATS),
            cwebp=_str(environ, "MEETING_NOTES_CWEBP", "cwebp"),
            ocr_engine=_choice(environ, "MEETING_NOTES_OCR_ENGINE", "tesseract", OCR_ENGINES),
            rapidocr_python=_str(environ, "MEETING_NOTES_RAPIDOCR_PYTHON", "python3"),
            ocr_socket=_path(environ, "MEETING_NOTES_OCR_SOCKET", _runtime_dir(environ) / "meeting-notes/ocr.sock"),
            ocr_threads=_positive(environ, "MEETING_NOTES_OCR_THREADS", 4),
            screen_terms=_flag(environ, "MEETING_NOTES_SCREEN_TERMS", False),
            live_mode=_choice(environ, "MEETING_NOTES_LIVE_MODE", "thread", LIVE_MODES),
            live_device=_choice(environ, "MEETING_NOTES_LIVE_DEVICE", "vulkan", WHISPER_DEVICES),
            live_threads=_positive(environ, "MEETING_NOTES_LIVE_THREADS", 4),
            asr_device=_choice(environ, "MEETING_NOTES_ASR_DEVICE", "vulkan", WHISPER_DEVICES),
            asr_threads=_positive(environ, "MEETING_NOTES_ASR_THREADS", 4),
            mic_floor_db=_float(environ, "MEETING_NOTES_MIC_FLOOR_DB", -42.0),
            diarization_weak_margin=_optional_float(environ, "MEETING_NOTES_DIARIZATION_WEAK_MARGIN", 0.05),
            sidelock=_choice(environ, "MEETING_NOTES_SIDELOCK", "block", SIDELOCK_MODES),
            vad=_vad(environ),
            asr_overlap=_overlap(environ),
            models=_models(environ, "MEETING_NOTES_MODELS"),
            ocr_gate=_choice(environ, "MEETING_NOTES_OCR_GATE", OFF, OCR_GATE_MODES) != OFF,
            ocr_gate_edge_min=_share(environ, "MEETING_NOTES_OCR_GATE_EDGE_MIN", 0.085),
            ocr_gate_cue_edge_min=_share(environ, "MEETING_NOTES_OCR_GATE_CUE_EDGE_MIN", 0.05),
            ocr_gate_white_min=_share(environ, "MEETING_NOTES_OCR_GATE_WHITE_MIN", 0.25),
            ocr_gate_crop=_crop(environ),
            ocr_gate_sample_seconds=_positive(environ, "MEETING_NOTES_OCR_GATE_SAMPLE_SECONDS", 30),
            ocr_gate_hold_seconds=_positive(environ, "MEETING_NOTES_OCR_GATE_HOLD_SECONDS", 20),
            ocr_gate_share_label=_pattern(environ, "MEETING_NOTES_OCR_GATE_SHARE_LABEL", SHARE_LABEL),
            ocr_gate_transcript_cue=_pattern(environ, "MEETING_NOTES_OCR_GATE_TRANSCRIPT_CUE", TRANSCRIPT_CUE),
        )

    @property
    def state_path(self):
        return self.data_dir / "state.json"

    @property
    def control_dir(self):
        return self.data_dir / "control"

    @property
    def work_dir(self):
        return self.data_dir / "work"

    @property
    def cache_dir(self):
        return self.asr_cache_dir or self.work_dir / "asr-cache"

    @property
    def runs_dir(self):
        return self.data_dir / "runs"

    @property
    def key_path(self):
        return self.data_dir / "screenpipe.key"

    @property
    def pipe_md(self):
        return self.data_dir / "pipe.md"

    @property
    def glossary(self):
        return self.data_dir / "glossary.md"

    @property
    def company(self):
        try:
            return " ".join((self.data_dir / "company").read_text(encoding="utf-8").split())
        except OSError:
            return ""

    def meeting_dir(self, meeting_id):
        return self.work_dir / meeting_id

    def screens_dir(self, meeting_id):
        return self.meeting_dir(meeting_id) / "screens"
