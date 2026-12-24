#!/usr/bin/python3
"""Save or restore the MX Master 3S mappings in Logi Options+.

mouse.py dump > scripts/mouse.json
mouse.py load [file]    defaults to mouse.json beside this script
"""
import json
import os
import plistlib
import sqlite3
import subprocess
import sys
import time

DB = os.path.expanduser("~/Library/Application Support/LogiOptionsPlus/settings.db")
AGENT = "/Library/LaunchAgents/com.logi.optionsplus.plist"
MOUSE = "mx-master-3s-"
VOLATILE = {"lastRunTime", "processId", "sessionId"}


def read():
    # Not mode=ro: that cannot open a WAL database while the agent is stopped
    with sqlite3.connect(f"file:{DB}?mode=rw", uri=True) as db:
        return json.loads(db.execute("select file from data").fetchone()[0])


def wait_for_settings():
    # Right after installation the agent is still creating them
    for _ in range(60):
        try:
            if "profile_keys" in read():
                return
        except (sqlite3.OperationalError, TypeError):
            pass
        time.sleep(1)
    sys.exit("Options+ has no settings yet: open it once, then run this again")


def is_mouse(assignment):
    return assignment["slotId"].startswith(MOUSE)


def extract(settings):
    profiles = []
    for key in settings["profile_keys"]:
        profile = settings[key]
        mine = sorted(filter(is_mouse, profile["assignments"]), key=lambda a: a["slotId"])
        if mine:
            profiles.append({**profile, "assignments": mine})
    apps = [
        {k: v for k, v in a.items() if k not in VOLATILE}
        for a in settings["applications"]["applications"]
        if a.get("isCustom")
    ]
    # Options+ reorders both lists
    return {
        "applications": sorted(apps, key=lambda a: a["applicationId"]),
        "profiles": sorted(profiles, key=lambda p: p["id"]),
    }


def merge(settings, saved):
    ids = {a["applicationId"] for a in saved["applications"]}
    apps = settings["applications"]["applications"]
    settings["applications"]["applications"] = [
        a for a in apps if a["applicationId"] not in ids
    ] + saved["applications"]
    for profile in saved["profiles"]:
        key = "profile-" + profile["id"]
        others = [a for a in settings.get(key, {}).get("assignments", []) if not is_mouse(a)]
        settings[key] = {**profile, "assignments": others + profile["assignments"]}
        if key not in settings["profile_keys"]:
            settings["profile_keys"].append(key)


def load(path):
    with open(path) as f:
        saved = json.load(f)
    wait_for_settings()
    settings = read()
    current = extract(settings)
    merge(settings, saved)
    if extract(settings) == current:
        print("Mouse mappings already up to date")
        return
    with open(AGENT, "rb") as f:
        label = plistlib.load(f)["Label"]
    domain = f"gui/{os.getuid()}"

    # The agent keeps settings in memory and would write over the change
    subprocess.run(["launchctl", "bootout", f"{domain}/{label}"])
    try:
        for _ in range(50):
            if subprocess.run(["pgrep", "-x", "logioptionsplus_agent"], capture_output=True).returncode:
                break
            time.sleep(0.2)
        else:
            sys.exit("The Options+ agent did not stop, nothing was changed")
        backup = f"{DB}.{time.strftime('%Y%m%d-%H%M%S')}.bak"
        with sqlite3.connect(DB) as db, sqlite3.connect(backup) as copy:
            db.backup(copy)
        settings = read()
        merge(settings, saved)
        with sqlite3.connect(DB) as db:
            db.execute("update data set file = ?", (json.dumps(settings).encode(),))
        print("Backup:", backup)
    finally:
        # Right after a bootout, launchd can refuse the first attempts
        for _ in range(10):
            if not subprocess.run(["launchctl", "bootstrap", domain, AGENT]).returncode:
                break
            time.sleep(1)
        else:
            print("Could not restart the Options+ agent: log out and back in", file=sys.stderr)


if sys.argv[1:] == ["dump"]:
    print(json.dumps(extract(read()), indent=2, sort_keys=True))
elif sys.argv[1:2] == ["load"] and len(sys.argv) <= 3:
    load(sys.argv[2] if len(sys.argv) == 3 else os.path.join(os.path.dirname(__file__), "mouse.json"))
else:
    sys.exit(__doc__)
