import argparse
import dataclasses
import json
import os
import shutil
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from . import fillers, sides, state
from .config import Config

FILLERS_LOG = "fillers.json"
TRANSCRIPT_MD = "transcript.md"
REFUSED = 2


class SidesRefused(Exception):
    pass


def _reason(text):
    return text.strip() or True


def _forced(text):
    if not text.strip():
        raise argparse.ArgumentTypeError("--allow-sides needs a reason")
    return text.strip()


def _parser():
    parser = argparse.ArgumentParser(prog="meeting-notes finish")
    parser.add_argument("--id", required=True)
    parser.add_argument("--title")
    parser.add_argument("--stage", choices=("notes", "transcript"))
    parser.add_argument("--notes")
    parser.add_argument("--transcript")
    parser.add_argument("--sensitive", nargs="?", const=True, type=_reason, metavar="REASON")
    parser.add_argument("--skip", nargs="?", const=True, type=_reason, metavar="REASON")
    parser.add_argument("--allow-sides", type=_forced, metavar="REASON")
    parser.add_argument("--dry-run", action="store_true")
    return parser


def _roots(cfg):
    return [Path(cfg.data_dir) / "meetings", Path(cfg.meetings_dir)]


def allowed_path(cfg, path):
    resolved = Path(path).resolve()
    for root in _roots(cfg):
        try:
            resolved.relative_to(root.resolve())
        except ValueError:
            continue
        return resolved
    raise SystemExit(f"{path} is outside the meetings folders")


def _check_paths(cfg, args):
    for path in (args.notes, args.transcript):
        if path:
            allowed_path(cfg, path)


def _sensitive(args, info):
    return bool(args.sensitive or info.get("sensitive"))


def _copy_transcript(cfg, args, info):
    if not args.transcript:
        return None
    source = Path(args.transcript)
    if not info.get("dir"):
        return source
    target = allowed_path(cfg, info["dir"]) / source.name
    if source.is_file() and source.resolve() != target.resolve():
        shutil.copy2(source, target)
    return target


def _clean_transcript(cfg, mid, path):
    if path is None or not path.is_file():
        return
    try:
        fillers.clean_file(path, cfg.meeting_dir(mid) / FILLERS_LOG)
    except Exception as error:
        print(f"{mid}: transcript kept verbatim, filler cleaning failed: {error}", file=sys.stderr)


def _meta(cfg, mid):
    try:
        return json.loads((cfg.meeting_dir(mid) / "meta.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _has_mic(meta):
    sources = meta.get("audio_sources")
    return not isinstance(sources, dict) or sources.get("me") is not None


def _record_sidelock(cfg, mid, entry):
    path = cfg.meeting_dir(mid) / "meta.json"
    meta = _meta(cfg, mid)
    meta.setdefault("sidelock", []).append(entry)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(meta, indent=2, sort_keys=True, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def _sidelock(cfg, args, mid, stage, transcript):
    raw = cfg.meeting_dir(mid) / "transcript.txt"
    if transcript is None or not raw.is_file() or not Path(transcript).is_file():
        return
    started = time.monotonic()
    result = sides.check(
        raw.read_text(encoding="utf-8"),
        Path(transcript).read_text(encoding="utf-8"),
        cfg.owner,
        mic=_has_mic(_meta(cfg, mid)),
    )
    seconds = round(time.monotonic() - started, 3)
    if result.errors and args.allow_sides:
        outcome = "forced"
    elif result.errors and cfg.sidelock == "warn":
        outcome = "warned"
    elif result.errors:
        outcome = "refused"
    else:
        outcome = "passed"
    if result.errors or result.warnings:
        print(f"{mid}: me/others lock, {len(result.errors)} error(s), {len(result.warnings)} warning(s)", file=sys.stderr)
        print(sides.report(result), file=sys.stderr)
    entry = {
        "stage": stage,
        "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "outcome": outcome,
        "seconds": seconds,
        "errors": [finding.message for finding in result.errors],
        "warnings": [finding.message for finding in result.warnings],
    }
    if outcome == "forced":
        entry["reason"] = args.allow_sides
        print(f"{mid}: me/others lock forced: {args.allow_sides}", file=sys.stderr)
    if not args.dry_run:
        _record_sidelock(cfg, mid, entry)
    if outcome == "refused":
        raise SidesRefused(
            f"{mid}: refused, fix the attribution of these lines in {TRANSCRIPT_MD} and the notes, then run finish again"
        )


def _notes_transcript(args):
    return Path(args.notes).parent / TRANSCRIPT_MD if args.notes else None


def _info_thread(info):
    return {
        "slack_ts": info.get("slack_ts"),
        "slack_channel": info.get("slack_channel"),
        "slack_files": list(info.get("slack_files", [])),
    }


def _reusable(cfg, record, sensitive):
    from . import slack

    if not record or not record.get("slack_ts") or not record.get("slack_channel"):
        return False
    return not sensitive or slack.is_dm(cfg, record["slack_channel"])


def _open_thread(cfg, st, mid, info, title, meeting, sensitive):
    from . import slack

    pending = state.thread(st, mid)
    if _reusable(cfg, pending, sensitive):
        return dict(pending), False
    stored = _info_thread(info)
    if _reusable(cfg, stored, sensitive):
        state.save_thread(cfg.state_path, st, mid, stored)
        return stored, True
    ts, channel = slack.post_header(cfg, title, meeting, sensitive)
    record = {"slack_ts": ts, "slack_channel": channel, "slack_files": []}
    state.save_thread(cfg.state_path, st, mid, record)
    return record, False


def _upload(cfg, st, mid, record, kind, path, title):
    from . import slack

    if not path or kind in record["slack_files"]:
        return
    slack.upload(
        cfg, record["slack_channel"], record["slack_ts"], path, slack.file_title(title, kind.capitalize())
    )
    record["slack_files"].append(kind)
    state.save_thread(cfg.state_path, st, mid, record)


def _post_notes(cfg, args, st, mid, title, meeting, sensitive):
    record, _ = _open_thread(cfg, st, mid, {}, title, meeting, sensitive)
    _upload(cfg, st, mid, record, "notes", args.notes, title)
    return record


def _post_transcript(cfg, path, st, mid, info, title, meeting, sensitive):
    record, adopted = _open_thread(cfg, st, mid, info, title, meeting, sensitive)
    _upload(cfg, st, mid, record, "transcript", path, title)
    return state.POSTED if adopted else state.DM_ONLY


def _slack_allowed(cfg, sensitive):
    from . import slack

    return slack.allowed(cfg, bool(sensitive))


def _stage_notes(cfg, args, st, mid, info, title, meeting):
    if info.get("status") in state.TERMINAL | state.RESUME_TRANSCRIPT:
        return f"{mid}: notes already {info['status']}"
    _sidelock(cfg, args, mid, "notes", _notes_transcript(args))
    extra = {"dir": str(Path(args.notes).parent) if args.notes else None}
    if args.sensitive:
        extra["sensitive"] = args.sensitive
    if _slack_allowed(cfg, args.sensitive):
        record = _post_notes(cfg, args, st, mid, title, meeting, args.sensitive)
        extra.update(
            slack_ts=record["slack_ts"],
            slack_channel=record["slack_channel"],
            slack_files=record["slack_files"],
        )
        status = state.NOTES_POSTED
    else:
        status = state.NOTES_SAVED
    state.set_processed(st, mid, status=status, **extra)
    state.clear_thread(st, mid)
    return f"{mid}: {status}"


def _stage_transcript(cfg, args, st, mid, info, title, meeting):
    status = info.get("status")
    if status in state.TERMINAL:
        return f"{mid}: transcript already {status}"
    if status not in state.RESUME_TRANSCRIPT:
        raise SystemExit(f"{mid}: transcript stage needs notes_saved, found {status}")
    path = Path(args.transcript) if args.transcript else None
    _sidelock(cfg, args, mid, "transcript", path)
    if not args.dry_run:
        path = _copy_transcript(cfg, args, info)
        _clean_transcript(cfg, mid, path)
    sensitive = _sensitive(args, info)
    post = path is not None and _slack_allowed(cfg, sensitive)
    final = (
        _post_transcript(cfg, path, st, mid, info, title, meeting, sensitive) if post else state.DONE
    )
    kept = {k: v for k, v in info.items() if k not in ("status", "at")}
    if args.sensitive and not kept.get("sensitive"):
        kept["sensitive"] = args.sensitive
    state.set_processed(st, mid, status=final, **kept)
    state.clear_thread(st, mid)
    return f"{mid}: {final}"


def _whole(cfg, args, st, mid, info, title, meeting):
    if info.get("status") in state.TERMINAL:
        return f"{mid}: already {info['status']}"
    _sidelock(cfg, args, mid, "whole", _notes_transcript(args))
    extra = {"dir": str(Path(args.notes).parent) if args.notes else None}
    if args.sensitive:
        extra["sensitive"] = args.sensitive
    status = state.DONE
    if _slack_allowed(cfg, args.sensitive):
        _post_notes(cfg, args, st, mid, title, meeting, args.sensitive)
        status = state.POSTED
    state.set_processed(st, mid, status=status, **extra)
    state.clear_thread(st, mid)
    return f"{mid}: {status}"


def main(argv=None, cfg=None):
    args = _parser().parse_args(argv)
    cfg = cfg or Config.from_env()
    if args.dry_run:
        cfg = dataclasses.replace(cfg, slack=False)
    try:
        _check_paths(cfg, args)
        with state.locked(cfg.state_path) as st:
            meeting = st["meetings"].get(args.id)
            if meeting is None:
                print(f"unknown meeting {args.id}", file=sys.stderr)
                return 1
            info = state.processed(st, args.id) or {}
            title = args.title or meeting.get("title") or args.id
            snapshot = dict(info)
            if args.skip:
                if info.get("status") in state.TERMINAL:
                    message = f"{args.id}: already {info['status']}"
                else:
                    reason = {} if args.skip is True else {"skip_reason": args.skip}
                    state.set_processed(st, args.id, status=state.SKIPPED, **reason)
                    if not args.dry_run:
                        state.clear_thread(st, args.id)
                    message = f"{args.id}: {state.SKIPPED}"
            elif args.stage == "notes":
                message = _stage_notes(cfg, args, st, args.id, info, title, meeting)
            elif args.stage == "transcript":
                message = _stage_transcript(cfg, args, st, args.id, info, title, meeting)
            else:
                message = _whole(cfg, args, st, args.id, info, title, meeting)
            if args.dry_run:
                st["processed"].pop(args.id, None)
                if snapshot:
                    st["processed"][args.id] = snapshot
                message = f"dry-run {message}"
    except SidesRefused as error:
        print(error, file=sys.stderr)
        return REFUSED
    except SystemExit as error:
        print(error.code, file=sys.stderr)
        return 1
    except Exception as error:
        print(f"{args.id}: {error}", file=sys.stderr)
        return 1
    print(message)
    return 0
