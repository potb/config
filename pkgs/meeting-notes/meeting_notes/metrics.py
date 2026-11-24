import json
import logging
import math
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import chunks, contracts, state

LOG = logging.getLogger(__name__)
STAMP_FORMAT = "%Y%m%d-%H%M%S"
CHUNK_SUFFIX = ".mp4"
EVENT_RE = re.compile(r"^(\d{2}):(\d{2}):(\d{2}) ")
NOTES_LOG_RE = re.compile(r"^(\d{8}-\d{6})-(?!fetch-|glossary-)[^/]+\.log$")


def record(cfg, mid, **fields):
    try:
        line = json.dumps(contracts.pipeline_record(**fields), ensure_ascii=False) + "\n"
        path = contracts.pipeline_log(cfg, mid)
        path.parent.mkdir(parents=True, exist_ok=True)
        handle = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
        try:
            os.write(handle, line.encode("utf-8"))
        finally:
            os.close(handle)
    except (OSError, ValueError) as error:
        LOG.warning("could not record pipeline metrics for %s: %s", mid, error)
        return False
    return True


def percentile(values, rank):
    ordered = sorted(values)
    if not ordered:
        return None
    return ordered[max(0, math.ceil(rank / 100 * len(ordered)) - 1)]


def lag_summary(values):
    values = list(values)
    return {
        "count": len(values),
        "p50": percentile(values, 50),
        "p95": percentile(values, 95),
        "max": max(values) if values else None,
    }


def _parse_iso(text):
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)


def _parse_stamp(text):
    return datetime.strptime(text, STAMP_FORMAT).replace(tzinfo=timezone.utc)


def _mtime(path):
    return datetime.fromtimestamp(path.stat().st_mtime, timezone.utc)


def _chunk_of(cache_name):
    head, found, _ = cache_name.partition(CHUNK_SUFFIX + ".")
    return head + CHUNK_SUFFIX if found else None


def _cache_times(cfg):
    directory = Path(cfg.cache_dir)
    if not directory.is_dir():
        return {}
    earliest = {}
    for entry in directory.iterdir():
        name = _chunk_of(entry.name)
        if name is None or not entry.name.endswith(".json") or not entry.is_file():
            continue
        moment = _mtime(entry)
        if name not in earliest or moment < earliest[name]:
            earliest[name] = moment
    return earliest


def _fetch(cfg, mid):
    runs = Path(cfg.runs_dir)
    logs = sorted(runs.glob(f"*-fetch-{mid}.log")) if runs.is_dir() else []
    if not logs:
        return None
    return {
        "start": _parse_stamp(logs[0].name[: len("YYYYmmdd-HHMMSS")]),
        "end": max(_mtime(log) for log in logs),
        "attempts": len(logs),
    }


def _first_event(text, stamp):
    for line in text.splitlines():
        match = EVENT_RE.match(line)
        if match:
            hour, minute, second = (int(part) for part in match.groups())
            moment = stamp.replace(hour=hour, minute=minute, second=second)
            return moment + timedelta(days=1) if moment < stamp else moment
    return stamp


def _notes(cfg, mid, end):
    runs = Path(cfg.runs_dir)
    if not runs.is_dir():
        return None
    for log in sorted(runs.glob("*.log")):
        match = NOTES_LOG_RE.match(log.name)
        if not match:
            continue
        stamp = _parse_stamp(match.group(1))
        if stamp < end:
            continue
        try:
            text = log.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if mid in text:
            return {"log": log.name, "start": _first_event(text, stamp)}
    return None


def _slack(processed):
    raw = (processed or {}).get("slack_ts")
    try:
        return datetime.fromtimestamp(float(raw), timezone.utc) if raw else None
    except (TypeError, ValueError):
        return None


def pipeline_summary(cfg, mid):
    path = contracts.pipeline_log(cfg, mid)
    if not path.is_file():
        return []
    groups = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        try:
            row = json.loads(raw)
        except ValueError:
            continue
        if row.get("kind") == "cue":
            continue
        group = groups.setdefault(
            (row.get("kind"), row.get("device")), {"seconds": [], "lags": [], "cached": 0, "skipped": 0},
        )
        if row.get("outcome") in ("cached", "skipped"):
            group[row["outcome"]] += 1
            continue
        group["seconds"].append(row.get("seconds") or 0.0)
        if row.get("lag_s") is not None:
            group["lags"].append(row["lag_s"])
    summary = []
    for (kind, device), group in sorted(groups.items(), key=lambda item: (str(item[0][0]), str(item[0][1]))):
        count = len(group["seconds"])
        total = round(sum(group["seconds"]), 3)
        row = {
            "kind": kind,
            "device": device,
            "count": count,
            "cached": group["cached"],
            "seconds_total": total,
            "seconds_mean": round(total / count, 3) if count else None,
            "lag": lag_summary(group["lags"]),
        }
        if group["skipped"]:
            row["skipped"] = group["skipped"]
        summary.append(row)
    return summary


def timeline(cfg, mid):
    st = state.load(cfg.state_path)
    meeting = st["meetings"][mid]
    start, end = _parse_iso(meeting["start"]), _parse_iso(meeting["end"]) if meeting.get("end") else None
    floor = state.previous_end(st, mid)
    lower = start - timedelta(seconds=chunks.LEAD_SECONDS)
    if floor is not None and floor > lower:
        lower = floor
    fetch = _fetch(cfg, mid)
    boundary = fetch["start"] if fetch else end
    rows = []
    for name, moment in _cache_times(cfg).items():
        parsed = chunks.parse(name)
        if not parsed:
            continue
        _, side, t0 = parsed
        if t0 < lower or (end is not None and t0 > end):
            continue
        lag = (moment - (t0 + timedelta(seconds=chunks.CHUNK_SECONDS))).total_seconds()
        phase = "live" if boundary is None or moment < boundary else "fetch"
        rows.append({"chunk": name, "side": side, "t0": t0, "cached_at": moment, "lag_s": lag, "phase": phase})
    rows.sort(key=lambda row: (row["t0"], row["side"]))
    notes = _notes(cfg, mid, end) if end is not None else None
    slack = _slack(state.processed(st, mid))
    return {
        "id": mid,
        "start": start,
        "end": end,
        "chunks": rows,
        "lag": {
            "live": lag_summary(row["lag_s"] for row in rows if row["phase"] == "live"),
            "all": lag_summary(row["lag_s"] for row in rows),
        },
        "fetch": fetch,
        "notes": notes,
        "slack": slack,
        "end_to_slack_s": (slack - end).total_seconds() if slack and end else None,
        "pipeline": pipeline_summary(cfg, mid),
    }


def _clock(moment):
    return moment.astimezone().strftime("%H:%M:%S") if moment else "-"


def _span(seconds):
    minutes, rest = divmod(int(round(seconds)), 60)
    return f"{minutes} min {rest} s" if minutes else f"{rest} s"


def _seconds(value):
    return "-" if value is None else f"{value:.0f} s"


def _lag_line(label, summary):
    if not summary["count"]:
        return f"{label}: none"
    return (
        f"{label}: {summary['count']} chunks, p50 {_seconds(summary['p50'])}, "
        f"p95 {_seconds(summary['p95'])}, max {_seconds(summary['max'])}"
    )


def render(data, chunk_rows=False):
    out = [f"meeting {data['id']}: {_clock(data['start'])} to {_clock(data['end'])}"]
    out.append(_lag_line("live lag", data["lag"]["live"]))
    out.append(_lag_line("all chunks lag", data["lag"]["all"]))
    fetch = data["fetch"]
    if fetch:
        took = _span((fetch["end"] - fetch["start"]).total_seconds())
        out.append(f"fetch: {_clock(fetch['start'])} to {_clock(fetch['end'])} ({took}), {fetch['attempts']} attempt(s)")
    else:
        out.append("fetch: no log")
    notes = data["notes"]
    out.append(f"opencode: first event {_clock(notes['start'])} ({notes['log']})" if notes else "opencode: no notes log")
    if data["slack"]:
        after = data["end_to_slack_s"]
        tail = f", {_span(after)} after the call ended" if after is not None else ""
        out.append(f"slack: {_clock(data['slack'])}{tail}")
    else:
        out.append("slack: no slack post")
    out.extend(pipeline_lines(data["pipeline"]))
    if chunk_rows:
        for row in data["chunks"]:
            out.append(f"  {_clock(row['t0'])} {row['side']:<6} {row['phase']:<5} lag {_seconds(row['lag_s'])}  {row['chunk']}")
    return "\n".join(out) + "\n"


def pipeline_lines(rows):
    out = []
    for row in rows:
        mean = "-" if row["seconds_mean"] is None else f"{row['seconds_mean']:.1f} s"
        skipped = f"{row['skipped']} skipped, " if row.get("skipped") else ""
        out.append(
            f"pipeline {row['kind']} on {row['device'] or '-'}: {row['count']} done, {row['cached']} cached, "
            f"{skipped}{mean} each, " + _lag_line("lag", row["lag"])
        )
    return out


def jsonable(value):
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: jsonable(item) for key, item in value.items()}
    if isinstance(value, list):
        return [jsonable(item) for item in value]
    return value


def main(cfg, mid, as_json=False, chunk_rows=False, out=None):
    import sys

    out = out or sys.stdout
    try:
        data = timeline(cfg, mid)
    except KeyError:
        print(f"unknown meeting {mid}", file=sys.stderr)
        return 1
    if as_json:
        out.write(json.dumps(jsonable(data), indent=2, ensure_ascii=False) + "\n")
    else:
        out.write(render(data, chunk_rows))
    return 0
