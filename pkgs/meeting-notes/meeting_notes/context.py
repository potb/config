import logging
import time
from string import Template

LOG = logging.getLogger(__name__)

AGENT = "meeting-notes-context"
TIMEOUT = 900
WAIT_SECONDS = 100
WAIT_STEP = 2
FILE = "context.md"
FAILED = "context.failed"
RUNNING = "context.running"

PROMPT = Template("""You prepare the context brief of one meeting recorded for $owner.

Follow context.md in the current directory for the meeting work/$meeting/. The watcher has \
already fetched it: read work/$meeting/meta.json, work/$meeting/transcript.txt, \
work/$meeting/screen.txt and glossary.md, and write only work/$meeting/context.md. Never open \
the captures in work/$meeting/screens/.

The shell runs only the index command `$command` followed by its arguments, as a command of \
its own: any other command, and any chained command (`;`, `&&`, `|`), is refused. Use the \
read, glob and grep tools for files. Never write anywhere but work/$meeting/context.md. \
Never read, print or source .env or any other credentials file.""")


def configured(cfg):
    return bool(cfg.context_command.strip())


def path(cfg, mid):
    return cfg.meeting_dir(mid) / FILE


def exists(cfg, mid):
    try:
        return path(cfg, mid).stat().st_size > 0
    except OSError:
        return False


def marker(cfg, mid, name):
    return cfg.meeting_dir(mid) / name


def failed(cfg, mid):
    return marker(cfg, mid, FAILED).exists()


def mark_failed(cfg, mid):
    marker(cfg, mid, FAILED).write_text("")
    path(cfg, mid).unlink(missing_ok=True)


def begin(cfg, mid):
    marker(cfg, mid, RUNNING).write_text("")


def finish(cfg, mid):
    marker(cfg, mid, RUNNING).unlink(missing_ok=True)


def interrupted(cfg, mid):
    return marker(cfg, mid, RUNNING).exists()


def discard(cfg, mid):
    path(cfg, mid).unlink(missing_ok=True)
    finish(cfg, mid)


def wait(cfg, mid, timeout=WAIT_SECONDS, clock=time.monotonic, sleep=time.sleep):
    deadline = clock() + timeout
    while True:
        if failed(cfg, mid):
            return "failed"
        if not interrupted(cfg, mid):
            return "ready" if exists(cfg, mid) else "missing"
        if clock() >= deadline:
            return "running"
        sleep(WAIT_STEP)


def render(cfg, mid):
    return PROMPT.substitute(command=cfg.context_command.strip(), meeting=mid, owner=cfg.owner)
