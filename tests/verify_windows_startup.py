#!/usr/bin/env python3
"""Starts the real PathTune.exe with awkward build files and checks that it stays open.

Usage: python tests/verify_windows_startup.py path/to/pathtune-desktop.exe path/to/resources

Every case runs in its own temporary home folder. The user's real builds are never touched.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

GOOD = (Path(__file__).resolve().parent.parent / "engine/golden_builds/invoker_monk.xml").read_bytes()
HEAD = b'<PathOfBuilding2><Build level="77" className="Monk"/><Notes>'
ACCENT = HEAD + b"a" * (2047 - len(HEAD)) + "é".encode() + b"</Notes></PathOfBuilding2>"
assert (ACCENT[2048] & 0xC0) == 0x80, "byte 2048 must sit inside the letter"

CASES = {
    "no builds": {},
    "good build": {"Good.xml": GOOD},
    "accented letter": {"Good.xml": GOOD, "Accent.xml": ACCENT},
    "cut-off file": {"Good.xml": GOOD, "Cut.xml": GOOD[: len(GOOD) // 2]},
    "empty file": {"Good.xml": GOOD, "Empty.xml": b""},
    "only a damaged file": {"NotText.xml": b"\xff\xfe\x00\x80"},
}
STAY_OPEN_SECONDS = 15


def start(exe: Path, resources: Path, home: Path, files: dict) -> subprocess.Popen:
    builds = home / "Documents" / "PathTune" / "Builds"
    builds.mkdir(parents=True)
    now = time.time()
    for i, (name, body) in enumerate(files.items()):
        (builds / name).write_bytes(body)
        os.utime(builds / name, (now + i * 5, now + i * 5))  # the last file is the newest
    env = dict(os.environ, USERPROFILE=str(home), HOME=str(home), PATHTUNE_ROOT=str(resources))
    for key in ("APPDATA", "LOCALAPPDATA", "TEMP", "TMP"):
        env[key] = str(home / key)
        os.makedirs(env[key], exist_ok=True)
    env["WEBVIEW2_USER_DATA_FOLDER"] = str(home / "webview")
    return subprocess.Popen([str(exe)], env=env, cwd=str(resources))


def main() -> int:
    exe, resources = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    base = Path(tempfile.mkdtemp(prefix="pathtune_startup_"))
    running = {}
    failed = []
    try:
        for i, (label, files) in enumerate(CASES.items()):
            running[label] = start(exe, resources, base / str(i), files)
        time.sleep(STAY_OPEN_SECONDS)
        for i, (label, files) in enumerate(CASES.items()):
            code = running[label].poll()
            builds = base / str(i) / "Documents" / "PathTune" / "Builds"
            intact = all((builds / n).read_bytes() == b for n, b in files.items())
            ok = code is None and intact
            print(f"{'OK  ' if ok else 'FAIL'} {label}: {'open' if code is None else f'exited with {code}'}, files {'unchanged' if intact else 'CHANGED'}")
            if not ok:
                failed.append(label)
    finally:
        for proc in running.values():
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True)
        time.sleep(1)
        shutil.rmtree(base, ignore_errors=True)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
