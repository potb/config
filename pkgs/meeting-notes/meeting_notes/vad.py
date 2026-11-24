import math

VAD_THRESHOLD = "0.6"
VAD_PAD_MS = None
HISTORICAL = ("0.6", None)
NO_PAD = ("", "none", "off")


def parse_threshold(raw):
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise ValueError(f"VAD threshold must be a number, got {raw!r}") from None
    if not math.isfinite(value) or not 0 < value < 1:
        raise ValueError(f"VAD threshold must be between 0 and 1, got {raw!r}")
    return f"{value:g}"


def parse_pad(raw):
    if raw is None or str(raw).strip().lower() in NO_PAD:
        return None
    try:
        value = int(str(raw).strip())
    except ValueError:
        raise ValueError(f"VAD speech pad must be whole milliseconds or 'none', got {raw!r}") from None
    if value < 0:
        raise ValueError(f"VAD speech pad must not be negative, got {raw!r}")
    return value


def setting(cfg=None):
    override = getattr(cfg, "vad", None)
    if override is not None:
        return override
    return VAD_THRESHOLD, VAD_PAD_MS


def argv(cfg=None):
    threshold, pad = setting(cfg)
    return ["-vt", threshold, *(["-vp", str(pad)] if pad is not None else [])]


def tag(cfg=None):
    threshold, pad = setting(cfg)
    return f"vt{threshold}" + (f"-vp{pad}" if pad is not None else "")


def historical(cfg=None):
    return setting(cfg) == HISTORICAL
