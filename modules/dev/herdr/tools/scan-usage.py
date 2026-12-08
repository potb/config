import glob
import json
import os
import select
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

HOME = os.path.expanduser("~")
CACHE_DIR = os.path.join(HOME, ".config/herdr-app/data/usage")
FRESH_S = 240
WAIT_S = 20
REQUEST = {"type": "control_request", "request_id": "herdr-usage", "request": {"subtype": "get_usage", "skip_behaviors": True}}


def accounts():
    found = [{"key": "default", "dir": None, "config": os.path.join(HOME, ".claude.json")}]
    for d in sorted(glob.glob(os.path.join(HOME, ".claude-*"))):
        config = os.path.join(d, ".claude.json")
        if os.path.isdir(d) and os.path.isfile(config):
            found.append({"key": os.path.basename(d).lstrip("."), "dir": d, "config": config})
    for acc in found:
        acc["name"] = name_of(acc)
    return found


def name_of(acc):
    try:
        with open(acc["config"]) as f:
            email = (json.load(f).get("oauthAccount") or {}).get("emailAddress") or ""
        if email:
            return email
    except Exception:
        pass
    return acc["key"]


def cache_path(acc):
    return os.path.join(CACHE_DIR, f"usage-{acc['key']}.json")


def cached(acc):
    try:
        with open(cache_path(acc)) as f:
            return json.load(f)
    except Exception:
        return None


def result(acc, obj):
    obj["name"] = acc["name"]
    if "error" in obj:
        old = cached(acc)
        if old and old.get("limits"):
            old["staleError"] = obj["error"]
            old["name"] = acc["name"]
            return old
    obj["ts"] = int(time.time() * 1000)
    if "error" not in obj:
        os.makedirs(CACHE_DIR, exist_ok=True)
        path = cache_path(acc)
        with open(path + ".tmp", "w") as f:
            json.dump(obj, f)
        os.replace(path + ".tmp", path)
    return obj


def ask_claude(acc):
    claude = shutil.which("claude")
    if not claude:
        return None, "claude CLI not found"
    env = dict(os.environ)
    env.pop("CLAUDE_CONFIG_DIR", None)
    if acc["dir"]:
        env["CLAUDE_CONFIG_DIR"] = acc["dir"]
    proc = subprocess.Popen(
        [claude, "-p", "--safe-mode", "--no-session-persistence",
         "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, cwd="/tmp", env=env,
    )
    try:
        proc.stdin.write(json.dumps(REQUEST) + "\n")
        proc.stdin.flush()
        end = time.time() + WAIT_S
        while time.time() < end:
            ready, _, _ = select.select([proc.stdout], [], [], 0.5)
            if not ready:
                if proc.poll() is not None:
                    break
                continue
            line = proc.stdout.readline()
            if not line:
                break
            if '"control_response"' in line:
                msg = json.loads(line).get("response") or {}
                if msg.get("subtype") != "success":
                    return None, msg.get("error") or "claude refused"
                return msg.get("response") or {}, None
        return None, "no reply from claude"
    finally:
        proc.kill()
        proc.wait()


def scan(acc):
    old = cached(acc)
    if old and old.get("limits") and 0 <= time.time() * 1000 - old.get("ts", 0) < FRESH_S * 1000:
        old["name"] = acc["name"]
        return old
    resp, err = ask_claude(acc)
    if err:
        return result(acc, {"error": err})
    if not resp.get("rate_limits_available"):
        return result(acc, {"error": "no plan limits"})
    data = resp.get("rate_limits") or {}

    limits = []
    five = data.get("five_hour")
    if five and five.get("utilization") is not None:
        limits.append({"label": "Session", "percent": five["utilization"], "resetsAt": five.get("resets_at"), "windowH": 5})
    for lim in data.get("limits") or []:
        if lim.get("group") != "weekly":
            continue
        scope = ((lim.get("scope") or {}).get("model") or {}).get("display_name")
        limits.append({
            "label": scope or "Week",
            "percent": lim.get("percent") or 0,
            "resetsAt": lim.get("resets_at"),
            "windowH": 168,
            "severity": lim.get("severity"),
            "active": bool(lim.get("is_active")),
        })
    return result(acc, {"limits": limits})


def main():
    accs = accounts()
    with ThreadPoolExecutor(max_workers=len(accs)) as pool:
        found = list(pool.map(scan, accs))
    sys.stdout.write(json.dumps({"accounts": found}))


main()
