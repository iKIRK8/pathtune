#!/usr/bin/env python3
"""Screen checks that no action loses a saved build without a question (B25, B26, B28, B29, B31).

Starts its own server with a temporary home folder, so the user's real builds are never touched.
Usage: python tests/verify_no_lost_builds.py [path/to/pathtune-server]
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PORT = "1431"
URL = f"http://127.0.0.1:{PORT}"
GOOD = (ROOT / "engine/golden_builds/invoker_monk.xml").read_bytes()
OTHER = (ROOT / "engine/golden_builds/titan_warrior.xml").read_bytes()
FAKE_WINDOW = """
window.__destroyed = 0;
window.__TAURI__ = { window: { getCurrentWindow: () => ({
  onCloseRequested: (h) => { window.__close = h; return Promise.resolve(() => {}); },
  destroy: () => { window.__destroyed++; return Promise.resolve(); } }) } };
window.__clickX = () => { let stopped = false; window.__close({ preventDefault() { stopped = true; } }); return stopped; };
"""


def main() -> None:
    exe = sys.argv[1] if len(sys.argv) > 1 else str(ROOT / "target/release/pathtune-server")
    home = Path(tempfile.mkdtemp(prefix="pathtune_e2e_"))
    env = dict(os.environ, USERPROFILE=str(home), HOME=str(home), APPDATA=str(home / "roam"))
    env.update(PATHTUNE_ROOT=str(ROOT), PATHTUNE_PORT=PORT)
    builds = home / ("Documents/PathTune/Builds" if os.name == "nt" else ".local/share/pathtune/Builds")
    builds.mkdir(parents=True)
    files = {"Good.xml": GOOD, "Other.xml": OTHER, "Imported XML.xml": OTHER, "Cut.xml": GOOD[:9000]}
    now = time.time()
    for name, age in (("Other.xml", 40), ("Imported XML.xml", 30), ("Good.xml", 20), ("Cut.xml", 10)):
        (builds / name).write_bytes(files[name])
        os.utime(builds / name, (now - age, now - age))

    def intact() -> None:
        for name, body in files.items():
            assert (builds / name).read_bytes() == body, f"{name} was changed"

    server = subprocess.Popen([exe], env=env, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen(URL + "/api/health", timeout=2)
                break
            except OSError:
                time.sleep(0.5)
        with sync_playwright() as p:
            page = p.chromium.launch().new_page(viewport={"width": 1360, "height": 880})
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.add_init_script(FAKE_WINDOW)
            page.goto(URL, wait_until="networkidle")

            # B31: the damaged newest file is named, and the next good build is open
            notice = page.locator(".warn-strip", has_text="Could Not Be Opened")
            text = notice.inner_text()
            assert '"Cut"' in text and 'opened "Good"' in text, text
            page.click("#btn-startup-notice-close")
            assert notice.count() == 0
            print("OK: B31 start-up message")

            # B29: closing with nothing changed does not ask
            assert page.evaluate("window.__clickX()") is False

            # A change to the build opened at start-up is saved back to its own file, not to a copy
            page.fill("#char-level-input", "89")
            page.press("#char-level-input", "Tab")
            page.locator(".unsaved-dot").first.wait_for(timeout=20000)
            page.evaluate("window.__clickX()")
            page.click("#btn-guard-save")
            page.wait_for_function("window.__destroyed === 1", timeout=20000)
            assert not (builds / "Good (2).xml").exists()
            files["Good.xml"] = (builds / "Good.xml").read_bytes()
            assert b'level="89"' in files["Good.xml"]
            page.evaluate("window.__destroyed = 0")
            print("OK: start-up build saves to its own file")

            # B28: rename onto a taken name is refused with a reason
            page.click("#btn-my-builds")
            page.wait_for_selector("#dlg-library[open]")
            assert "Could not be read" in page.inner_text("#dlg-library")
            page.click('[data-lib-rename="Other.xml"]')
            page.fill(".lib-rename-input", "Good")
            page.click('.lib-rename-form button[type="submit"]')
            page.wait_for_selector("#dlg-library .warn-strip")
            assert "already exists" in page.inner_text("#dlg-library .warn-strip")
            intact()
            page.click('#dlg-library button[value="close"]')
            print("OK: B28 rename refused, both builds unchanged")

            # B26: a bad import gives the reason and keeps the pasted text, also for plain-text desktop errors
            page.click("#btn-import-export")
            for bad, core, reason in (
                ('<PathOfBuilding2><Build level="85"', "undefined", "not a valid Path of Building 2 build"),
                ("https://pobb.in/zzzz", '{ invoke: () => Promise.reject("plain desktop reason") }', "plain desktop reason"),
            ):
                page.evaluate(f"window.__TAURI__.core = {core}")
                page.fill("#ie-import-text", bad)
                page.click("#btn-do-import")
                page.locator("#dlg-import-export .warn-strip", has_text=reason).wait_for(timeout=20000)
                assert page.input_value("#ie-import-text") == bad
            page.evaluate("window.__TAURI__.core = undefined")
            print("OK: B26 reason shown and text kept")

            # B29: closing with a change asks; Cancel keeps the app open, Save keeps other builds
            page.fill("#ie-import-text", GOOD.decode("utf-8"))
            page.click("#btn-do-import")
            page.wait_for_selector("#dlg-import-export:not([open])", state="attached", timeout=20000)
            level = page.locator("#char-level-input")
            level.fill("91")
            level.press("Tab")
            page.locator(".unsaved-dot").first.wait_for(timeout=20000)
            assert page.evaluate("window.__clickX()") is True
            page.wait_for_selector("#dlg-unsaved-guard[open]")
            page.click("#btn-guard-cancel")
            assert page.evaluate("window.__destroyed") == 0
            page.evaluate("window.__clickX()")
            page.click("#btn-guard-save")
            page.wait_for_function("window.__destroyed === 1", timeout=20000)
            intact()
            saved = sorted(f.name for f in builds.glob("*.xml") if f.name not in files)
            assert len(saved) == 1, saved
            print(f"OK: B29 close asks, and the save went to a new file ({saved[0]})")
            assert not errors, errors
    finally:
        server.kill()
        server.wait()
        time.sleep(0.5)
        shutil.rmtree(home, ignore_errors=True)
    print("ALL NO-LOST-BUILDS CHECKS PASSED")


if __name__ == "__main__":
    main()
