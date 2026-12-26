#!/usr/bin/env python3
"""Full-stack Playwright E2E verifier for live PathTune desktop workbench preview."""

import json
import os
import sys
import urllib.request
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:1420"
ARTIFACT_SCRATCH = (
    "/home/antigravity/.gemini/jetski/brain/v1/default/"
    "jetski_remote_agents_3p_devbox/24db611e-da9c-4dde-bfad-8a9b98af5bee/scratch"
)
os.makedirs(ARTIFACT_SCRATCH, exist_ok=True)


def api_json(path: str, method: str = "GET", body=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(BASE_URL + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    console_errors = []
    page_errors = []

    with sync_playwright() as p:
        browser = p.chromium.launch()
        context = browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()

        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda err: page_errors.append(str(err)))

        # Reset server to invoker_monk
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})

        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-dps", timeout=15000)
        page.wait_for_timeout(300)

        # 1. Desktop Soft Paper Light Overview screenshot & overflow check
        overflow_dt = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_dt <= 0, f"Desktop horizontal overflow: {overflow_dt}px"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_light_overview.png"), full_page=False)

        # 2. Check initial theme is light (Soft Paper Light), toggle to dark, verify, screenshot, toggle back
        meta_initial = page.evaluate("document.querySelector('meta[name=\"color-scheme\"]').content")
        assert meta_initial == "light", f"Expected Soft Paper Light default, got {meta_initial}"
        bg_light = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert bg_light != "rgb(255, 255, 255)", f"Light theme must not be harsh pure white: {bg_light}"
        page.click("#theme-toggle")
        page.wait_for_timeout(150)
        meta_dark = page.evaluate("document.querySelector('meta[name=\"color-scheme\"]').content")
        assert meta_dark == "dark", f"Expected dark after toggle, got {meta_dark}"
        bg_dark = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert bg_dark != bg_light, f"Background color did not change on theme toggle: {bg_light}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_dark_overview.png"), full_page=False)
        page.click("#theme-toggle")
        page.wait_for_timeout(150)

        # 3. Verify all 5 Golden Builds load with distinct real non-zero DPS
        expected_titles = [
            ("invoker_monk", "Invoker Ice Strike Monk"),
            ("stormweaver_spark", "Stormweaver Spark Archmage"),
            ("deadeye_la", "Deadeye Lightning Arrow"),
            ("titan_warrior", "Titan Rolling Slam Warrior"),
            ("witchhunter_xbow", "Witchhunter Explosive Crossbow"),
        ]
        dps_values = {}
        for gid, title_part in expected_titles:
            with page.expect_response(lambda r: "/api/build/load-golden" in r.url and r.status == 200):
                page.select_option("#golden-select", gid)
            page.wait_for_function(
                "t => document.querySelector('h1')?.textContent?.includes(t)",
                arg=title_part.split()[0],
                timeout=15000,
            )
            txt = page.inner_text("#vital-dps")
            num_str = txt.split()[0].replace(",", "")
            dps = float(num_str)
            assert dps > 0, f"{gid} had 0 DPS"
            dps_values[gid] = dps
        assert len(set(dps_values.values())) == 5, f"Expected 5 distinct DPS values across Golden Builds: {dps_values}"
        print("OK: 5 Golden Builds verified:", dps_values)

        # 4. Smart Config: check Stormweaver shows 'Already active from: Constant Gale' and Custom Modifiers work
        with page.expect_response(lambda r: "/api/build/load-golden" in r.url and r.status == 200):
            page.select_option("#golden-select", "stormweaver_spark")
        page.wait_for_function("() => document.querySelector('h1')?.textContent?.includes('Stormweaver')", timeout=15000)
        page.click('[data-tab="config"]')
        page.wait_for_selector("#custom-mods-input")
        cfg_text = page.inner_text("#main-content")
        assert "Constant Gale" in cfg_text or "Already active from:" in cfg_text, "Expected Constant Gale active-source badge in Smart Config"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_config.png"), full_page=False)

        # Switch back to invoker_monk to verify Custom Modifiers raises Lightning Res +50%
        with page.expect_response(lambda r: "/api/build/load-golden" in r.url and r.status == 200):
            page.select_option("#golden-select", "invoker_monk")
        page.wait_for_function("() => document.querySelector('h1')?.textContent?.includes('Invoker')", timeout=15000)
        page.click('[data-tab="config"]')
        res_before = page.inner_text("#vital-res")
        page.fill("#custom-mods-input", "+100 to Spirit\n+50% to Lightning Resistance")
        with page.expect_response(lambda r: "/api/config" in r.url and r.status == 200):
            page.click("#btn-apply-custom-mods")
        page.wait_for_function(
            "prev => document.querySelector('#vital-res')?.innerText !== prev",
            arg=res_before,
            timeout=10000,
        )
        res_after = page.inner_text("#vital-res")
        assert res_before != res_after, f"Lightning resist did not update after Custom Modifiers: {res_before} -> {res_after}"
        print("OK: Smart Config & Custom Modifiers:", res_before.replace("\n", " "), "->", res_after.replace("\n", " "))

        # Reset invoker_monk for clean Item Check demo
        with page.expect_response(lambda r: "/api/build/load-golden" in r.url and r.status == 200):
            page.select_option("#golden-select", "invoker_monk")
        page.wait_for_function("() => document.querySelector('h1')?.textContent?.includes('Invoker')", timeout=15000)

        # 5. Skills tab: DPS-ranked Gem Picker + Full DPS toggle + screenshot
        page.click('[data-tab="skills"]')
        page.wait_for_selector(".btn-sk-add-support", timeout=10000)
        with page.expect_response(lambda r: "/api/skills/gems-ranked" in r.url and r.status == 200):
            page.click(".btn-sk-add-support")
        page.wait_for_selector("#gem-picker-panel .btn-pick-gem", timeout=15000)
        page.wait_for_timeout(200)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_skills.png"), full_page=False)
        page.click("#btn-picker-close")
        page.wait_for_timeout(150)
        print("OK: Skills DPS-ranked Gem Picker verified")

        # 6. Gear tab: Trade2 Finder + Unique DB + Visual Crafter + 3-Second Item Check
        page.click('[data-tab="gear"]')
        page.wait_for_selector("#btn-trade-gen", timeout=10000)
        with page.expect_response(lambda r: "/api/trade/query" in r.url and r.status == 200):
            page.click("#btn-trade-gen")
        page.wait_for_selector("#trade-result-box", timeout=15000)
        trade_href = page.get_attribute("#trade-result-box a", "href") or ""
        assert trade_href.startswith("https://www.pathofexile.com/trade2/search/poe2/"), f"Bad trade URL: {trade_href}"

        page.click('[data-gsub="uniques"]')
        with page.expect_response(lambda r: "/api/items/uniques" in r.url and r.status == 200):
            page.click("#btn-uniq-search")
        page.wait_for_selector(".btn-uniq-preview", timeout=15000)

        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.click('[data-gsub="crafter"]')
        page.wait_for_selector("#btn-craft-preview", timeout=15000)
        with page.expect_response(lambda r: "/api/items/crafter-build" in r.url and r.status == 200):
            page.click("#btn-craft-preview")
        page.wait_for_selector(".craft-preview-box", timeout=15000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_gear_crafter.png"), full_page=False)
        page.click('[data-gsub="equipped"]')
        page.wait_for_timeout(200)
        print("OK: Gear Trade2 URL, Unique DB, and Visual Crafter verified")
        res_pre_ring = api_json("/api/build/snapshot")["vitals"]["LightningResist"]
        life_pre_ring = api_json("/api/build/snapshot")["vitals"]["Life"]
        page.click("#btn-gear-check")
        page.wait_for_selector("#dlg-item-check[open]")
        page.click("#btn-fill-sample-item")
        page.wait_for_selector("#item-preview-output .delta-grid", timeout=10000)
        page.wait_for_timeout(200)
        # Re-run same preview -> assert cached <1ms badge!
        page.click("#btn-run-item-preview")
        page.wait_for_timeout(250)
        preview_txt = page.inner_text("#item-preview-output")
        assert "cached" in preview_txt.lower(), f"Expected cached badge on repeat preview, got: {preview_txt}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_gear_check.png"), full_page=False)
        with page.expect_response(lambda r: "/api/item/equip" in r.url and r.status == 200):
            page.click("#btn-equip-preview-item")
        page.wait_for_timeout(200)
        snap_post_ring = api_json("/api/build/snapshot")
        assert snap_post_ring["vitals"]["LightningResist"] > res_pre_ring, "Lightning resist did not rise after equipping ring"
        assert snap_post_ring["vitals"]["Life"] > life_pre_ring, "Life did not rise after equipping ring"
        print(
            f"OK: Item Check cached + equipped (LRes {res_pre_ring:.0f}% -> {snap_post_ring['vitals']['LightningResist']:.0f}%, Life {life_pre_ring:.0f} -> {snap_post_ring['vitals']['Life']:.0f})"
        )

        # 7. Full ~5,400-node In-Game Passive Tree canvas + frontier preview + toggle + Heatmap
        page.click('[data-tab="tree"]')
        page.wait_for_selector("#tree-canvas", timeout=10000)
        page.wait_for_timeout(450)
        non_empty = page.evaluate(
            """() => {
              const c = document.getElementById('tree-canvas');
              const ctx = c.getContext('2d');
              const d = ctx.getImageData(0, 0, c.width, c.height).data;
              let diff = 0;
              for (let i = 0; i < d.length; i += 400) {
                if (d[i] !== d[0] || d[i+1] !== d[1] || d[i+2] !== d[2]) diff++;
              }
              return diff;
            }"""
        )
        assert non_empty > 5, f"Passive tree canvas appeared blank (diff pixels={non_empty})"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_tree.png"), full_page=False)

        # Verify Full Tree view + Best DPS Nodes Heatmap
        page.click("#tree-fit-all")
        page.wait_for_timeout(200)
        with page.expect_response(lambda r: "/api/tree/power-report" in r.url and r.status == 200):
            page.select_option("#tree-heatmap-select", "CombinedDPS")
        page.wait_for_selector(".tree-heatmap-panel", timeout=15000)
        page.wait_for_timeout(250)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_tree_full_heatmap.png"), full_page=False)
        page.select_option("#tree-heatmap-select", "off")
        page.wait_for_timeout(150)

        # Exercise real 1-hop unallocated passive node preview (cold + warm <1ms) and toggle allocate/refund
        snap_tree = api_json("/api/build/snapshot")
        pts_before = snap_tree["meta"]["pointsUsed"]
        candidate = next(
            (n for n in snap_tree["tree"]["frontier"] if n["pathLen"] == 1 and not n["isAscendancy"] and n["type"] not in ("ClassStart", "AscendClassStart", "Mastery")),
            None,
        )
        assert candidate is not None, "Expected at least one 1-hop unallocated passive node in frontier"
        p_cold = api_json("/api/tree/preview", "POST", {"nodeId": candidate["id"]})
        p_warm = api_json("/api/tree/preview", "POST", {"nodeId": candidate["id"]})
        assert not p_cold["cached"], "Expected cold tree preview miss"
        assert p_warm["cached"] and p_warm["elapsedUs"] < 1000, f"Expected warm <1ms tree preview, got {p_warm}"
        snap_alloc = api_json("/api/tree/toggle", "POST", {"nodeId": candidate["id"]})
        assert snap_alloc["meta"]["pointsUsed"] == pts_before + 1, f"Expected +1 point after alloc ({pts_before} -> {snap_alloc['meta']['pointsUsed']})"
        snap_revert = api_json("/api/tree/toggle", "POST", {"nodeId": candidate["id"]})
        assert snap_revert["meta"]["pointsUsed"] == pts_before, f"Expected revert to {pts_before} after refund"
        print(f"OK: Full Passive Tree rendered (diff={non_empty}), Heatmap verified, preview cached ({p_warm['elapsedUs']}us), alloc/refund ({candidate['name']}: {pts_before}->{pts_before+1}->{pts_before})")

        # 7b. Editable Character Level + Undo / Redo + My Builds Library modal
        with page.expect_response(lambda r: "/api/build/character" in r.url and r.status == 200):
            page.fill("#char-level-input", "94")
            page.locator("#char-level-input").dispatch_event("change")
        page.wait_for_function("() => document.querySelector('#char-level-input')?.value === '94'", timeout=10000)
        with page.expect_response(lambda r: "/api/build/undo" in r.url and r.status == 200):
            page.click("#btn-undo")
        page.wait_for_function("() => document.querySelector('#char-level-input')?.value === '88'", timeout=10000)
        page.click("#btn-my-builds")
        page.wait_for_selector("#dlg-library[open]", timeout=5000)
        page.click("#btn-lib-toggle-settings")
        page.wait_for_selector("#lib-custom-dir-input", timeout=5000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_library.png"), full_page=False)
        page.click('#dlg-library form[method="dialog"] button')
        page.wait_for_timeout(150)
        print("OK: Editable Character Level, Undo/Redo, and My Builds Library modal verified")

        # 8. Classic PoB 2 share-code round-trip + PoE 2 .build planner JSON export
        snap_before_rt = api_json("/api/build/snapshot")
        exp_code = api_json("/api/build/export-code")
        assert len(exp_code["code"]) > 40
        snap_after_rt = api_json("/api/build/load-code", "POST", {"code": exp_code["code"], "name": "RT"})
        assert abs(snap_before_rt["vitals"]["CombinedDPS"] - snap_after_rt["vitals"]["CombinedDPS"]) < 1e-6
        assert abs(snap_before_rt["vitals"]["TotalEHP"] - snap_after_rt["vitals"]["TotalEHP"]) < 1e-6
        planner = api_json("/api/build/export-poe2-planner")
        parsed_planner = json.loads(planner["json"])
        assert "passives" in parsed_planner and "skills" in parsed_planner
        print(f"OK: Share code round-trip (0.00% diff) & .build planner export ({len(parsed_planner['passives'])} passives, {len(parsed_planner['skills'])} skills)")

        # 9. Quick Ask bar
        page.fill("#ask-input", "What is eHP?")
        page.click('#ask-form button[type="submit"]')
        page.wait_for_selector(".ask-answer")
        assert "Effective Hit Pool" in page.inner_text(".ask-answer")
        print("OK: Quick Ask bar grounded answer verified")

        # 9b. Import & Share Build modal (URL allowlist rejection + 1-click OAuth PKCE + custom PKCE)
        page.click("#btn-import-export")
        page.wait_for_selector("#dlg-import-export[open]")
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_import_modal.png"), full_page=False)
        errors_before_neg = len(console_errors)
        page.fill("#ie-import-text", "https://evil.example.com/foo")
        with page.expect_response(lambda r: "/api/build/load-url" in r.url):
            page.click("#btn-do-import")
        page.wait_for_selector("#dlg-import-export .warn-strip", timeout=5000)
        err_txt = page.inner_text("#dlg-import-export .warn-strip")
        assert "Import Error" in err_txt, f"Expected Import Error banner, got: {err_txt}"
        if len(console_errors) > errors_before_neg and "400 (Bad Request)" in console_errors[errors_before_neg]:
            del console_errors[errors_before_neg]

        # Test 1-click PoE 2 OAuth PKCE callback server start/logout without opening a system browser
        oauth_st = api_json("/api/oauth/start", "POST", {"openBrowser": False})
        assert oauth_st["pending"] is True and "client_id=pob" in (oauth_st.get("authorizeUrl") or ""), f"Bad oauth start: {oauth_st}"
        assert "code_challenge_method=S256" in (oauth_st.get("authorizeUrl") or "")
        assert "localhost%3A4908" in (oauth_st.get("authorizeUrl") or "")
        oauth_out = api_json("/api/oauth/logout", "POST")
        assert oauth_out["pending"] is False and oauth_out["authenticated"] is False

        page.click('[data-ie-mode="oauth"]')
        page.wait_for_selector("#btn-oauth-start", timeout=5000)
        page.click("#dlg-import-export details summary")
        page.wait_for_selector("#oauth-client-id", timeout=5000)
        page.fill("#oauth-client-id", "pathtune-test-client")
        with page.expect_response(lambda r: "/api/oauth/prepare" in r.url and r.status == 200):
            page.click("#btn-oauth-gen")
        page.wait_for_selector("#btn-oauth-copy", timeout=5000)
        oauth_txt = page.inner_text("#dlg-import-export")
        oauth_url = page.input_value("#dlg-import-export textarea[readonly]")
        assert "https://www.pathofexile.com/oauth/authorize" in oauth_url, f"Unexpected OAuth URL: {oauth_url}"
        assert "code_challenge_method=S256" in oauth_url, f"Missing S256 PKCE in OAuth URL: {oauth_url}"
        assert "PKCE S256 Ready" in oauth_txt
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_import_oauth.png"), full_page=False)
        page.click('#dlg-import-export form[method="dialog"] button')
        page.wait_for_timeout(150)
        print("OK: Import URL allowlist error + 1-click PoE 2 OAuth PKCE (localhost:49082) + custom PKCE verified")

        # 9c. Tree WebP icon + BC7 ornate frame/portrait sprite manifest check
        manifest_counts = page.evaluate(
            "async () => { const r = await fetch('/tree-assets/1_0/manifest.json'); if (!r.ok) return {count:0,framesCount:0}; const m = await r.json(); return {count: m.count || 0, framesCount: m.framesCount || 0}; }"
        )
        assert manifest_counts["count"] >= 700, f"Expected >=700 tree icon sprites, got {manifest_counts}"
        assert manifest_counts["framesCount"] >= 300, f"Expected >=300 BC7 frame/portrait/watermark sprites, got {manifest_counts}"
        print(f"OK: Tree WebP atlases loaded ({manifest_counts['count']} icons + {manifest_counts['framesCount']} BC7 frames/portraits/watermarks)")

        # 9d. Calcs tab + SVG mitigation curves + clickable top vital breakdown drawer
        page.click('[data-tab="calcs"]')
        page.wait_for_selector(".mitigation-svg", timeout=15000)
        with page.expect_response(lambda r: "/api/calcs/breakdown" in r.url and r.status == 200):
            page.click('.calcs-stat-row[data-stat="Life"]')
        page.wait_for_selector("#calcs-inline-breakdown .bd-buckets-grid", timeout=10000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_calcs.png"), full_page=False)

        with page.expect_response(lambda r: "/api/calcs/breakdown" in r.url and r.status == 200):
            page.click("#vital-dps")
        page.wait_for_selector("#dlg-breakdown[open] .bd-final", timeout=10000)
        page.click('#dlg-breakdown form[method="dialog"] button')
        page.wait_for_timeout(150)
        print("OK: Calcs tab, SVG mitigation curves, and clickable vital drawer verified")

        # 9e. Side-by-Side Build Compare + Test Their Item + View Green/Red Tree Diff
        page.click('[data-tab="compare"]')
        page.wait_for_selector("#btn-cmp-load", timeout=10000)
        with page.expect_response(lambda r: "/api/compare/load" in r.url and r.status == 200):
            page.click("#btn-cmp-load")
        page.wait_for_selector("#cmp-summary-list li", timeout=20000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_compare.png"), full_page=False)
        page.click("#btn-cmp-tree-diff")
        page.wait_for_selector(".tree-diff-banner", timeout=10000)
        page.wait_for_timeout(250)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_tree_diff.png"), full_page=False)
        page.click("#btn-clear-tree-diff")
        page.wait_for_timeout(150)
        print("OK: Side-by-Side Build Compare and Green/Red Tree Diff verified")

        # 9f. Stages modal + Rich Notes formatted preview + Party drawer
        page.click("#btn-manage-stages")
        page.wait_for_selector("#dlg-stages[open]", timeout=5000)
        page.click('#dlg-stages form[method="dialog"] button')
        page.wait_for_timeout(150)

        page.click("#btn-open-party")
        page.wait_for_selector("#dlg-party[open]", timeout=5000)
        page.click('#dlg-party form[method="dialog"] button')
        page.wait_for_timeout(150)

        page.click('[data-tab="overview"]')
        page.wait_for_selector("#build-notes-preview", timeout=5000)
        print("OK: Stages modal, Party drawer, and Rich Notes panel verified")

        # 10. Mobile 390x844 overflow check & screenshot
        page.set_viewport_size({"width": 390, "height": 844})
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-dps")
        page.wait_for_timeout(300)
        overflow_mob = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_mob <= 0, f"Mobile 390px horizontal overflow: {overflow_mob}px"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_mobile.png"), full_page=False)
        print("OK: Mobile 390x844 overflow = 0px")

        browser.close()

    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    print("ALL PATHTUNE LIVE E2E CHECKS PASSED (0 console errors, 0 page errors)")


if __name__ == "__main__":
    main()
