#!/usr/bin/env python3
"""Full-stack Playwright E2E verifier for PathTune v1.3.0-beta desktop workbench."""

import json
import os
import tempfile
import urllib.request
from playwright.sync_api import sync_playwright

BASE_URL = "http://127.0.0.1:1420"
ARTIFACT_SCRATCH = os.environ.get("PATHTUNE_SHOTS") or os.path.join(tempfile.gettempdir(), "pathtune_shots")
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

        # 0. Verify fresh blank build UX & zero preset reference build dropdowns in UI
        api_json("/api/build/new", "POST", {"classId": 0, "name": "Current Build"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-dps", timeout=15000)
        assert page.locator("#golden-select").count() == 0, "Preset #golden-select must not exist in v1.2 UI"
        assert page.locator(".current-build-card").count() == 1, "Expected Current Build card in left rail"
        assert page.locator("#btn-toggle-sound").count() == 1, "Expected 1-click Sound toggle button"
        assert page.locator(".welcome-card").count() == 1, "Expected welcome card on fresh blank build"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_blank_welcome.png"), full_page=False)
        print("OK: Fresh Current Build startup & zero preset starter dropdowns verified")

        # Grab Deadeye share code for Compare test later, then load Invoker Monk via backend test API
        api_json("/api/build/load-golden", "POST", {"id": "deadeye_la"})
        deadeye_code = api_json("/api/build/export-code")["code"]

        # 1. Verify all 5 Golden Builds load via backend with distinct real non-zero DPS
        expected_titles = [
            ("invoker_monk", "Invoker Ice Strike Monk"),
            ("stormweaver_spark", "Stormweaver Spark Archmage"),
            ("deadeye_la", "Deadeye Lightning Arrow"),
            ("titan_warrior", "Titan Rolling Slam Warrior"),
            ("witchhunter_xbow", "Witchhunter Explosive Crossbow"),
        ]
        dps_values = {}
        for gid, _title in expected_titles:
            snap = api_json("/api/build/load-golden", "POST", {"id": gid})
            dps = snap["vitals"]["CombinedDPS"] or snap["vitals"]["TotalDPS"]
            assert dps > 0, f"{gid} had 0 DPS"
            dps_values[gid] = dps
            if gid in ("invoker_monk", "titan_warrior", "witchhunter_xbow"):
                # 2H main-hand builds must NOT flag Weapon 2 as empty in weakestSlots!
                w2_weak = [w for w in snap["weakestSlots"] if w["slotName"] == "Weapon 2"]
                assert len(w2_weak) == 0, f"{gid} falsely flagged 2H off-hand Weapon 2 in weakestSlots: {w2_weak}"
                w2_gear = next(g for g in snap["gear"] if g["slotName"] == "Weapon 2")
                assert w2_gear.get("occupiedBy2H") is True, f"{gid} expected occupiedBy2H on Weapon 2: {w2_gear}"
        assert len(set(dps_values.values())) == 5, f"Expected 5 distinct DPS values: {dps_values}"
        print("OK: 5 Golden Builds + 2H off-hand weakestSlots exclusion verified:", dps_values)

        # Load invoker_monk for full UI E2E checks
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-dps", timeout=15000)
        page.wait_for_timeout(250)

        # 2. Desktop Soft Paper Light Overview + Top Main Skill dropdown + Theme & Sound toggles
        overflow_dt = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        assert overflow_dt <= 0, f"Desktop horizontal overflow: {overflow_dt}px"
        assert page.locator("#header-main-skill-select").count() == 1, "Expected top header Main Skill dropdown"
        meta_initial = page.evaluate("document.querySelector('meta[name=\"color-scheme\"]').content")
        assert meta_initial == "light", f"Expected Soft Paper Light default, got {meta_initial}"
        bg_light = page.evaluate("getComputedStyle(document.body).backgroundColor")
        assert bg_light != "rgb(255, 255, 255)", f"Light theme must not be harsh pure white: {bg_light}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_light_overview.png"), full_page=False)

        page.click("#btn-toggle-sound")
        assert "Muted" in page.inner_text("#btn-toggle-sound")
        page.click("#btn-toggle-sound")
        assert "Sound: On" in page.inner_text("#btn-toggle-sound")

        page.click("#theme-toggle")
        page.wait_for_timeout(120)
        assert page.evaluate("document.querySelector('meta[name=\"color-scheme\"]').content") == "dark"
        page.click("#theme-toggle")
        page.wait_for_timeout(120)

        # 3. Smart Gem Level-Up & Mana Safety Advisor + Inline Gem Replace Picker (zero scroll jump)
        api_json("/api/skill", "POST", {"op": "set_gem_stats", "groupIndex": 1, "gemIndex": 1, "level": 8})
        page.reload(wait_until="networkidle")
        page.wait_for_selector(".gem-advisor-banner", timeout=10000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_overview_advisor.png"), full_page=False)

        page.click('[data-tab="skills"]')
        page.wait_for_selector(".btn-sk-level-safe", timeout=10000)
        # Scroll down a bit if scrollable and click Replace on a gem; assert inline picker opens inside table row
        page.wait_for_selector("[data-plan-lock]", timeout=30000)  # the supports panel fills in late
        page.evaluate("window.scrollTo(0, 120)")
        page.locator(".btn-sk-replace-gem").first.scroll_into_view_if_needed()
        scroll_before = page.evaluate("window.scrollY")
        with page.expect_response(lambda r: "/api/skills/gems-ranked" in r.url and r.status == 200):
            page.locator(".btn-sk-replace-gem").first.click()
        page.wait_for_selector("tr.inline-picker-row #gem-picker-panel .btn-pick-gem", timeout=15000)
        scroll_after = page.evaluate("window.scrollY")
        assert abs(scroll_after - scroll_before) <= 5, f"Gem Replace jumped scroll: {scroll_before} -> {scroll_after}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_skills_inline_replace.png"), full_page=False)
        page.click("#btn-picker-close")

        # Level the under-leveled gem back up via 1-click safe advisor button
        with page.expect_response(lambda r: "/api/skill" in r.url and r.status == 200):
            page.locator(".btn-sk-level-safe").first.click()
        page.wait_for_timeout(200)
        print("OK: Smart Gem Level-Up & Mana Advisor + zero-jump inline Replace picker verified")

        # 4. Gear tab: 2H off-hand label + Grouped PoE 2 Weapon Filters + Trade2 + Crafter + Cached Item Check
        page.click('[data-tab="gear"]')
        page.wait_for_selector(".slot-list", timeout=10000)
        slots_txt = page.inner_text(".slot-list")
        assert "(2H:" in slots_txt, f"Expected (2H: <Weapon>) on Weapon 2 for Quarterstaff monk, got: {slots_txt}"

        page.click('[data-gsub="uniques"]')
        optgroups = page.locator("#uniq-slot optgroup").all_inner_texts()
        assert len(optgroups) >= 5, "Expected grouped <optgroup> categories in #uniq-slot"
        uniq_labels = page.evaluate("Array.from(document.querySelectorAll('#uniq-slot optgroup')).map(g => g.label)")
        assert "1-Handed Weapons" in uniq_labels and "2-Handed Weapons" in uniq_labels and "Off-Hand" in uniq_labels, uniq_labels
        with page.expect_response(lambda r: "/api/items/uniques" in r.url and r.status == 200):
            page.select_option("#uniq-slot", "Quarterstaff")
        page.wait_for_selector(".btn-uniq-preview", timeout=15000)

        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.click('[data-gsub="crafter"]')
        page.wait_for_selector("#craft-slot", timeout=10000)
        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.select_option("#craft-slot", "Two Hand Mace")
        page.wait_for_selector("#btn-craft-equip", timeout=10000)
        assert "Weapon 1" in page.inner_text("#btn-craft-equip"), f"Expected Equip to Weapon 1, got {page.inner_text('#btn-craft-equip')}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_gear_crafter_types.png"), full_page=False)

        page.click('[data-gsub="equipped"]')
        page.click("#btn-gear-check")
        page.wait_for_selector("#dlg-item-check[open]")
        page.click("#btn-fill-sample-item")
        page.wait_for_selector("#item-preview-output .delta-grid", timeout=10000)
        page.click("#btn-run-item-preview")
        page.wait_for_timeout(200)
        assert "cached" in page.inner_text("#item-preview-output").lower()
        page.click('#dlg-item-check form[method="dialog"] button')
        print("OK: PoE 2 grouped weapon/off-hand filters, 2H slot label, Crafter & cached Item Check verified")

        # 5. Passive Tree: Prominent Upgrade Heatmap Pills + Beacons + 1-Click + Alloc + Live Auto-Refresh
        page.click('[data-tab="tree"]')
        page.wait_for_selector("#tree-canvas", timeout=10000)
        page.wait_for_timeout(350)
        assert page.locator('[data-heatmap-stat="CombinedDPS"]').count() == 1
        with page.expect_response(lambda r: "/api/tree/power-report" in r.url and r.status == 200):
            page.click('[data-heatmap-stat="CombinedDPS"]')
        page.wait_for_selector(".tree-heatmap-panel [data-alloc-heatmap]", timeout=15000)
        page.wait_for_timeout(300)
        top_before = page.locator(".tree-heatmap-panel .heatmap-row").first.inner_text()
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_tree_heatmap.png"), full_page=False)

        # Click + Alloc on #1 notable -> must allocate AND auto-refresh power-report!
        meta_pre = api_json("/api/build/snapshot")["meta"]
        pts_pre = meta_pre["pointsUsed"] + meta_pre["ascUsed"]
        with page.expect_response(lambda r: "/api/tree/power-report" in r.url and r.status == 200):
            page.locator(".tree-heatmap-panel [data-alloc-heatmap]").first.click()
        page.wait_for_timeout(250)
        meta_post = api_json("/api/build/snapshot")["meta"]
        pts_post = meta_post["pointsUsed"] + meta_post["ascUsed"]
        assert pts_post > pts_pre, f"Expected allocated points to increase after + Alloc: {pts_pre} -> {pts_post}"
        top_after = page.locator(".tree-heatmap-panel .heatmap-row").first.inner_text()
        assert top_after != top_before, f"Expected heatmap top notable to live-update after allocation: {top_before}"
        page.click('[data-heatmap-stat="off"]')
        print(f"OK: Prominent Upgrade Heatmap pills, beacons & live auto-update verified ({pts_pre} -> {pts_post} pts)")

        # 6. Duelist Master at Arms: Center Ascendancy Wheel + Choice Notables + Weapon Set III (Set I/II/III)
        tree_static = api_json("/api/tree/static")
        duelist_cls = next(
            (c for c in tree_static["classes"] if any(a["name"] == "Master at Arms" for a in c["ascendancies"])),
            None,
        )
        assert duelist_cls is not None, f"Master at Arms not found in tree classes: {[c['name'] for c in tree_static['classes']]}"
        maa_asc = next(a for a in duelist_cls["ascendancies"] if a["name"] == "Master at Arms")

        api_json("/api/build/new", "POST", {"classId": duelist_cls["id"], "name": "Duelist Master at Arms Test"})
        snap_maa = api_json(
            "/api/build/character",
            "POST",
            {"level": 69, "classId": duelist_cls["id"], "ascendClassId": maa_asc["id"]},
        )
        # Find Master at Arms notable that grants Weapon Set III (Weapon Master / 3rd weapon set) and choice notable
        maa_nodes = [n for n in tree_static["nodes"] if n.get("ascendancyName") == "Master at Arms"]
        assert len(maa_nodes) > 5, "Expected Master at Arms ascendancy nodes"
        ws3_node = next(
            (n for n in maa_nodes if any("weapon set" in s.lower() or "third" in s.lower() or "additional weapon" in s.lower() for s in (n.get("sd") or []))),
            None,
        )
        if ws3_node:
            snap_maa = api_json("/api/tree/toggle", "POST", {"nodeId": ws3_node["id"]})
        assert (snap_maa["meta"].get("weaponSetCount") or 2) == 3, f"Expected weaponSetCount == 3 on Master at Arms, got {snap_maa['meta']}"

        page.reload(wait_until="networkidle")
        page.click('[data-tab="tree"]')
        page.wait_for_selector("#tree-canvas", timeout=10000)
        page.wait_for_timeout(350)
        assert page.locator('[data-wset="3"]').count() == 1, "Expected Weapon Set III button in left rail"
        assert page.locator('[data-alloc-mode="3"]').count() == 1, "Expected Set III passive split-allocation button"
        assert "Wheel: Center" in page.inner_text("#tree-toggle-asc-pos"), "Expected Center Ascendancy wheel default"
        page.click("#tree-focus-asc")
        page.wait_for_timeout(350)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_master_at_arms_center.png"), full_page=False)

        # Verify hiddenNodes filters out stacked variant duplicates on Master at Arms
        hidden_count = len(snap_maa["tree"].get("hiddenNodes") or [])
        assert hidden_count >= 15, f"Expected >=15 hidden variant/locked nodes on Master at Arms, got {hidden_count}"

        # Switch to Weapon Set III and verify gear shows Weapon 1 Set 3 & Weapon 2 Set 3
        with page.expect_response(lambda r: "/api/weapon-set" in r.url and r.status == 200):
            page.click('[data-wset="3"]')
        page.click('[data-tab="gear"]')
        page.wait_for_selector(".slot-list", timeout=10000)
        gear_set3_txt = page.inner_text(".slot-list")
        assert "Weapon 1 Set 3" in gear_set3_txt and "Weapon 2 Set 3" in gear_set3_txt, gear_set3_txt
        print(f"OK: Duelist Master at Arms Center Wheel, {hidden_count} hidden variant duplicates, and Weapon Set III verified")

        # 7. Auto Main-Skill Selection on 0-DPS Unarmed Import
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        # Export XML, corrupt mainSocketGroup="99" so active group would be unarmed/invalid, re-import via load-xml
        raw_xml = api_json("/api/build/export-xml")["xml"]
        broken_xml = raw_xml.replace('mainSocketGroup="1"', 'mainSocketGroup="99"')
        fixed_snap = api_json("/api/build/load-xml", "POST", {"xml": broken_xml, "name": "AutoMainSkillCheck"})
        fixed_dps = fixed_snap["vitals"]["CombinedDPS"] or fixed_snap["vitals"]["TotalDPS"]
        assert fixed_dps > 1000, f"Expected autoSelectBestMainSkill to recover >0 DPS, got {fixed_dps}"
        print(f"OK: Auto Main-Skill DPS recovery verified ({fixed_dps:.1f} DPS)")

        # 8. Side-by-Side Build Compare (Zero Golden Presets in UI -> Share Code Compare)
        page.reload(wait_until="networkidle")
        page.click('[data-tab="compare"]')
        page.wait_for_selector("#cmp-source", timeout=10000)
        cmp_opts = page.evaluate("Array.from(document.querySelectorAll('#cmp-source option')).map(o => o.value)")
        assert "golden" not in cmp_opts, f"Compare dropdown must not expose golden presets: {cmp_opts}"
        page.select_option("#cmp-source", "code")
        page.fill("#cmp-text", deadeye_code)
        with page.expect_response(lambda r: "/api/compare/load" in r.url and r.status == 200):
            page.click("#btn-cmp-load")
        page.wait_for_selector("#cmp-summary-list li", timeout=20000)
        assert page.locator(".cmp-assumptions .assumptions-strip").count() == 2, "F04 Compare shows what both builds assume"
        page.wait_for_selector("#cmp-why h4", timeout=60000)
        page.click("#btn-cmp-tree-diff")
        page.wait_for_selector(".tree-diff-banner", timeout=10000)
        page.click("#btn-back-to-compare")
        page.wait_for_selector("#cmp-why h4", timeout=10000)
        page.click("#btn-cmp-tree-diff")
        page.click("#btn-clear-tree-diff")
        print("OK: Side-by-Side Build Compare (share code) & Tree Diff verified")

        # 8b. 2.2: damage page, Average, tips that can be put away
        page.click('[data-tab="calcs"]')
        page.wait_for_selector("#damage-sources .dmg-row", timeout=30000)
        page.click('[data-preset="average"]')
        page.wait_for_selector('[data-preset="average"][aria-pressed="true"]', timeout=30000)
        page.wait_for_selector("#average-details", timeout=10000)
        page.click('[data-tab="overview"]')
        if page.locator("[data-tip-hide]").count():
            shown = page.locator("[data-tip-hide]").count()
            page.locator("[data-tip-hide]").first.click()
            page.click("#btn-show-tips")
            assert page.locator("[data-tip-hide]").count() == shown, "a hidden tip comes back"
        print("OK: Damage page, Average and hidden tips verified")

        # 8c. 2.3: defences compared, a plan on the tree and back, the act guide
        page.click('[data-tab="plan"]')
        page.fill("#defence-refunds", "4")
        page.click("#btn-defence")
        page.wait_for_selector("#defence-result", timeout=60000)
        assert page.locator("tr[data-defence]").count() >= 3, "2.3 the build now, staying and another defence"
        if page.locator("[data-defence-tree]").count():
            page.locator("[data-defence-tree]").first.click()
            page.wait_for_selector(".tree-diff-banner", timeout=10000)
            page.click("#btn-back-to-plan")
            page.wait_for_selector("#defence-result", timeout=10000)
        page.click("#btn-act-guide")
        page.wait_for_selector("#act-guide-result", timeout=60000)
        assert page.locator(".act-card").count() == 7 and page.locator(".act-card[open]").count() == 1, "2.3 only the act you are in is open"
        page.click('[data-tab="skills"]')
        page.wait_for_selector("#plan-passives-on", timeout=10000)
        print("OK: Defence comparison, act guide and passives in the plan verified")

        # 8d. 2.3.1: no account sign-in, the notice, the credits, and a league typed by hand
        assert page.locator("#btn-header-connect, #btn-header-resync").count() == 0, "2.3.1 sign-in stays off"
        assert "isn't affiliated with or endorsed by Grinding Gear Games" in page.inner_text(".rail-legal")
        page.click("#btn-about")
        assert "Path of Building Community" in page.inner_text("#dlg-about[open]")
        page.evaluate("() => document.querySelector('[data-tab=\"skills\"]').click()")
        assert page.locator("#dlg-about[open]").count() == 1, "2.3.2 a redraw keeps About open"
        page.click('#dlg-about button[value="close"]')
        page.click('[data-tab="plan"]')
        page.select_option("#plan-league", "__other")
        page.fill("#plan-league", "My Private League")
        page.press("#plan-league", "Enter")
        assert page.input_value("select#plan-league") == "My Private League"
        print("OK: Sign-in off, notice, credits and typed league verified")

        # 9. Responsive Sticky Split-Screen (960x900 half-screen snap) & Narrow Mobile (390x844)
        page.set_viewport_size({"width": 960, "height": 900})
        page.click('[data-tab="overview"]')
        page.wait_for_timeout(200)
        page.evaluate("window.scrollTo(0, 350)")
        page.wait_for_timeout(100)
        rail_960 = page.evaluate(
            """() => {
              const r = document.querySelector('.rail');
              const cs = getComputedStyle(r);
              const rect = r.getBoundingClientRect();
              return { pos: cs.position, top: Math.round(rect.top), width: Math.round(rect.width), overflow: document.documentElement.scrollWidth - window.innerWidth };
            }"""
        )
        assert rail_960["pos"] == "sticky" and rail_960["top"] == 0 and rail_960["width"] >= 170, f"960px half-screen rail disappeared or unstuck: {rail_960}"
        assert rail_960["overflow"] <= 0, f"960px horizontal overflow: {rail_960}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_split_960.png"), full_page=False)
        print("OK: 960x900 Split-Screen sticky left rail verified:", rail_960)

        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(200)
        page.evaluate("window.scrollTo(0, 300)")
        page.wait_for_timeout(100)
        rail_390 = page.evaluate(
            """() => {
              const r = document.querySelector('.rail');
              const cs = getComputedStyle(r);
              const rect = r.getBoundingClientRect();
              return { pos: cs.position, top: Math.round(rect.top), height: Math.round(rect.height), overflow: document.documentElement.scrollWidth - window.innerWidth };
            }"""
        )
        assert rail_390["pos"] == "sticky" and rail_390["top"] == 0, f"390px top nav bar unstuck: {rail_390}"
        assert rail_390["overflow"] <= 0, f"390px horizontal overflow: {rail_390}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v12_mobile_390.png"), full_page=False)
        print("OK: 390x844 Narrow sticky top nav verified:", rail_390)

        # 10. PathTune v1.3.0 Checks (Desktop 1440x900)
        page.set_viewport_size({"width": 1440, "height": 900})
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-dps", timeout=15000)

        # 10a. Weapon 1 Trade2 Upgrade Finder + Buy Similar (non-empty weights, /trade2/search/poe2/)
        page.click('[data-tab="gear"]')
        page.wait_for_selector(".slot-pick-btn", timeout=10000)
        page.locator('.slot-pick-btn[data-slot="Weapon 1"]').click()
        with page.expect_response(lambda r: "/api/trade/query" in r.url and r.status == 200) as tr_resp:
            page.click("#btn-trade-gen")
        tr_data = tr_resp.value.json()
        assert tr_data["url"].startswith("https://www.pathofexile.com/trade2/search/poe2/"), tr_data["url"]
        assert len(tr_data["weights"]) > 0, f"Empty Weapon 1 trade weights: {tr_data}"
        assert all(not w["id"].startswith("pseudo.") for w in tr_data["weights"]), tr_data["weights"]
        page.wait_for_selector("#trade-result-box", timeout=10000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v13_trade_weapon1.png"), full_page=False)

        with page.expect_response(lambda r: "/api/trade/buy-similar" in r.url and r.status == 200) as bs_resp:
            page.click("#btn-trade-similar")
        bs_data = bs_resp.value.json()
        assert bs_data["url"].startswith("https://www.pathofexile.com/trade2/search/poe2/"), bs_data["url"]
        assert len(bs_data["weights"]) > 0, f"Empty Buy Similar weights: {bs_data}"
        print(f"OK: v1.3 Weapon 1 Trade2 ({len(tr_data['weights'])} weights) + Buy Similar ({len(bs_data['weights'])} weights) verified")

        # 10b. The Leviathan locked Lightning Res (calm pill, no false uncapped alert, 1-click Coach synergy)
        leviathan_raw = (
            "Item Class: Body Armours\n"
            "Rarity: Unique\n"
            "The Leviathan\n"
            "Chieftain Cuirass\n"
            "250% increased Armour\n"
            "+30 to Spirit\n"
            "+45% to Fire and Cold Resistances\n"
            "Gain 1 Leviathan Scale every 4 seconds\n"
            "Gain 3 Leviathan Scales for each Endurance Charge you consume\n"
            "You have no Lightning Resistance"
        )
        api_json("/api/item/equip", "POST", {"rawText": leviathan_raw, "slotName": "Body Armour"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#vital-res .res-locked", timeout=15000)
        page.wait_for_selector(".resist-lock-note", timeout=10000)
        note_text = page.locator(".resist-lock-note").inner_text()
        assert "The Leviathan" in note_text and "250%" in note_text, f"Unexpected Leviathan lock note: {note_text}"
        warn_text = page.locator(".warn-strip").inner_text() if page.locator(".warn-strip").count() else ""
        assert "Lightning Resistance is 0%" not in warn_text, f"False uncapped Lightning warning: {warn_text}"

        # Lower Leviathan Scales to 0 to verify the 1-click Coach hint boosts Armour & Lightning Max Hit back to 10x
        api_json("/api/config", "POST", {"key": "multiplierLeviathanScale", "value": 0})
        page.reload(wait_until="networkidle")
        page.wait_for_selector('[data-coach-var="multiplierLeviathanScale"]', timeout=10000)
        armour_before = api_json("/api/build/snapshot")["vitals"]["Armour"]
        l_max_before = api_json("/api/build/snapshot")["vitals"]["LightningMaximumHitTaken"]
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v13_leviathan_coach.png"), full_page=False)
        with page.expect_response(lambda r: "/api/config" in r.url and r.status == 200):
            page.click('[data-coach-var="multiplierLeviathanScale"]')
        page.wait_for_timeout(250)
        snap_after = api_json("/api/build/snapshot")
        assert snap_after["vitals"]["Armour"] > armour_before, (armour_before, snap_after["vitals"]["Armour"])
        assert snap_after["vitals"]["LightningMaximumHitTaken"] > l_max_before, (
            l_max_before,
            snap_after["vitals"]["LightningMaximumHitTaken"],
        )
        print(f"OK: v1.3 The Leviathan locked Lightning Res + 1-click Leviathan Scales Coach verified (Armour {armour_before} -> {snap_after['vitals']['Armour']}, LMax {l_max_before} -> {snap_after['vitals']['LightningMaximumHitTaken']})")

        # 10c. Unsaved-Changes Guard (mutating marks • Unsaved, New Blank triggers #dlg-unsaved-guard)
        assert page.locator(".unsaved-dot").count() == 1, "Expected • Unsaved indicator after Coach config change"
        orig_name = snap_after["meta"]["name"]
        page.click("#btn-my-builds")
        page.wait_for_selector("#dlg-library[open]", timeout=10000)
        page.click("#btn-lib-new-blank")
        page.fill("#lib-action-input", "Should Not Replace")
        page.click("#btn-lib-action-confirm")
        page.wait_for_selector("#dlg-unsaved-guard[open]", timeout=10000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v13_unsaved_guard.png"), full_page=False)
        page.click("#btn-guard-cancel")
        page.wait_for_timeout(150)
        assert api_json("/api/build/snapshot")["meta"]["name"] == orig_name, "Cancel must keep active build"
        print("OK: v1.3 Unsaved-Changes Guard verified")

        # 10d. Browse Meta Guides modal (B03: honest empty state with paste link option, no fake Patch Verified placeholder guides)
        page.click("#btn-my-builds")
        page.wait_for_selector("#dlg-library[open]", timeout=10000)
        with page.expect_response(lambda r: "/api/guides" in r.url and r.status == 200):
            page.click("#btn-lib-browse-guides")
        page.wait_for_selector("#dlg-guides[open]", timeout=15000)
        guides_txt = page.inner_text("#dlg-guides")
        assert "Patch Verified" not in guides_txt, f"B03 fake 'Patch Verified' badge must be removed: {guides_txt}"
        assert "pobb.in" in guides_txt or "paste" in guides_txt.lower(), f"B03 expected honest empty state inviting pasted link: {guides_txt}"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_guides_modal.png"), full_page=False)
        page.keyboard.press("Escape")
        page.wait_for_timeout(150)
        print("OK: v1.5 Browse Meta Guides honest empty state verified (B03)")

        # 10e. Multi-term Tree Search + Prev/Next + Jewel Socket Preview API
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.click('[data-tab="tree"]')
        page.wait_for_selector("#tree-search", timeout=10000)
        page.fill("#tree-search", "life spirit")
        page.wait_for_timeout(200)
        cnt_txt = page.inner_text("#tree-search-count").strip()
        assert cnt_txt != "", "Expected live search match counter for multi-term query"
        page.click("#tree-search-next")
        page.wait_for_timeout(200)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_tree_search.png"), full_page=False)
        jewels = api_json("/api/build/snapshot")["tree"]["jewels"]
        if jewels:
            jp = api_json("/api/tree/jewel-preview", "POST", {"nodeId": jewels[0]["nodeId"]})
            assert jp["nodeId"] == jewels[0]["nodeId"] and "candidates" in jp, jp
        print(f"OK: v1.5 Multi-term Tree Search ({cnt_txt}) & Jewel Preview API verified")

        # 11. PathTune Inline Side-by-Side "Compare & Replace" Slot Workspace + B10 Verdict Guard
        page.click('[data-tab="gear"]')
        page.wait_for_selector('.slot-pick-btn[data-slot="Helmet"]', timeout=10000)
        page.click('.slot-pick-btn[data-slot="Helmet"]')
        page.wait_for_selector("#slot-equipped-pane", timeout=10000)
        page.wait_for_selector("#slot-candidate-pane", timeout=10000)
        equipped_before = page.locator("#slot-equipped-pane h3").inner_text().strip()
        assert equipped_before != "" and equipped_before != "Empty Slot", f"Expected equipped Helmet on left pane, got: {equipped_before}"

        bare_stats = (
            "Requires: Level 95, 250 (unmet) Str\n"
            "[rune] +12% to Cold Resistance\n"
            "+185(170-200) to maximum Life\n"
            "+42% to Fire Resistance\n"
            "+34% to Chaos Resistance"
        )
        page.fill("#slot-cand-text", bare_stats)
        with page.expect_response(lambda r: "/api/item/preview" in r.url and r.status == 200):
            page.click("#btn-cand-compare")
        page.wait_for_selector("#slot-compare-verdict", timeout=10000)
        verdict_txt = page.inner_text("#slot-compare-verdict")
        verdict_up = verdict_txt.upper()
        assert "ATTACK" in verdict_up and "DEFENCE" in verdict_up and "RESISTANCES" in verdict_up, verdict_txt
        assert "Warning:" in verdict_txt and "Requires Level 95" in verdict_txt, f"Expected warning in verdict: {verdict_txt}"
        assert "Worth Buying / Equipping" not in verdict_txt, f"B10 must never headline a broken-req item as Worth Buying: {verdict_txt}"
        assert page.locator("#slot-equipped-pane").is_visible()
        assert equipped_before in page.inner_text("#slot-equipped-pane")
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_slot_compare_paste.png"), full_page=False)

        with page.expect_response(lambda r: "/api/items/bench" in r.url and r.status == 200):
            page.click("#btn-verdict-save-bench")
        page.wait_for_timeout(150)
        assert equipped_before in page.inner_text("#slot-equipped-pane")
        page.click("#cand-tab-bench")
        page.wait_for_selector(".btn-slot-bench-compare", timeout=10000)
        page.locator(".btn-slot-bench-compare").first.click()
        page.wait_for_selector("#slot-compare-verdict", timeout=10000)

        # 11c. Inline Type-to-Search Craft Replacement
        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.click("#cand-tab-craft")
        page.wait_for_selector("#inline-craft-prefix-search", timeout=10000)
        assert page.locator("#slot-equipped-pane").is_visible()
        assert equipped_before in page.inner_text("#slot-equipped-pane")
        page.fill("#inline-craft-prefix-search", "Life")
        page.wait_for_timeout(120)
        with page.expect_response(lambda r: "/api/items/crafter-build" in r.url and r.status == 200):
            page.locator("#inline-craft-prefix-list button[data-craft-add-group]:not([disabled])").first.click()
        page.wait_for_selector("#slot-compare-verdict", timeout=10000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_slot_compare_craft.png"), full_page=False)

        with page.expect_response(lambda r: "/api/item/equip" in r.url and r.status == 200):
            page.click("#btn-verdict-equip")
        page.wait_for_timeout(200)
        equipped_after = page.locator("#slot-equipped-pane h3").inner_text().strip()
        assert "Crafted Upgrade" in equipped_after, f"Expected Crafted Upgrade, got: {equipped_after}"
        print("OK: v1.5 Side-by-Side Compare & Replace + B10 guard + searchable inline Crafter verified")

        # 12. PathTune v1.5.0 Audit & UX verification sweep
        page.set_viewport_size({"width": 1360, "height": 900})
        page.wait_for_timeout(150)

        # 12a. Zero banned developer jargon across all player-facing tabs (B20)
        banned = ["GetMiscCalculator", "MAINOUTPUT KEY", "varControls", "Worker PID", "0.00% Verified", "removed-slot"]
        for tab_id in ["overview", "skills", "gear", "tree", "config", "calcs", "compare", "plan"]:
            page.click(f'[data-tab="{tab_id}"]')
            page.wait_for_timeout(180)
            body_txt = page.inner_text("body")
            for b in banned:
                assert b.lower() not in body_txt.lower(), f"B20 banned jargon '{b}' visible on tab '{tab_id}'"
        print("OK: B20 zero developer jargon across all 8 player tabs verified")

        # 12b. Assumptions strip (F04) + tab scroll-to-top reset (B23)
        page.click('[data-tab="overview"]')
        page.wait_for_selector("#assumptions-strip .assumption-chip", timeout=10000)
        page.evaluate("window.scrollTo(0, 520)")
        page.wait_for_timeout(250)
        page.click('[data-tab="gear"]')
        page.wait_for_timeout(200)
        sy = page.evaluate("window.scrollY")
        assert sy < 10, f"B23 switching tab must reset scrollY to 0, got {sy}"

        # 12c. Sticky Equipped Slots + 2-column side-by-side compare grid
        sticky_pos = page.evaluate("getComputedStyle(document.querySelector('.gear-slots-card')).position")
        assert sticky_pos == "sticky", f"Expected sticky .gear-slots-card, got {sticky_pos}"
        col_count = page.evaluate("getComputedStyle(document.querySelector('.slot-compare-grid')).gridTemplateColumns.split(' ').length")
        assert col_count == 2, f"Expected 2-column .slot-compare-grid at 1360px, got {col_count}"

        # 12d. Guided Trade Filter Builder (#guided-trade-card) + Floating Vitals HUD on scroll
        page.wait_for_selector("#guided-trade-card", timeout=15000)
        page.wait_for_selector(".trade-chip-row", timeout=15000)
        page.evaluate("window.scrollTo(0, 620)")
        page.wait_for_timeout(300)
        assert page.locator("#floating-vitals-hud.is-visible").count() == 1, "Expected #floating-vitals-hud.is-visible after scrolling past top vitals"
        assert page.locator("#fhud-undo").is_visible(), "Expected Undo button inside Floating Vitals HUD"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_guided_trade_hud.png"), full_page=False)

        # Manual filter mode toggle + link generation
        page.select_option("#trade-filter-mode", "manual")
        page.wait_for_timeout(120)
        page.locator('.trade-state-pill[data-tf-state="require"]').first.click()
        with page.expect_response(lambda r: "/api/trade/query" in r.url and r.status == 200):
            page.click("#btn-trade-gen")
        page.wait_for_selector("#trade-result-box", timeout=10000)

        # 12e. Full-Page Crafter base filtering (B21): Two Hand Sword excludes Minion/Spell; Boots includes Movement Speed
        page.click('[data-gsub="crafter"]')
        page.wait_for_selector("#craft-slot", timeout=10000)
        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.select_option("#craft-slot", "Two Hand Sword")
        page.wait_for_function("() => !/(Minion|Spell) Skills/.test(document.querySelector('#craft-prefix-list')?.innerText + document.querySelector('#craft-suffix-list')?.innerText)", timeout=10000)
        sw_txt = page.inner_text("#craft-prefix-list") + " " + page.inner_text("#craft-suffix-list")
        assert "Minion Skills" not in sw_txt and "Spell Skills" not in sw_txt, "B21 Greatsword crafter must exclude Minion/Spell skills"
        with page.expect_response(lambda r: "/api/items/crafter-catalog" in r.url and r.status == 200):
            page.select_option("#craft-slot", "Boots")
        page.wait_for_selector("#craft-prefix-search", timeout=10000)
        page.fill("#craft-prefix-search", "Movement")
        page.wait_for_timeout(120)
        assert "Movement Speed" in page.inner_text("#craft-prefix-list"), "B21 Boots crafter must find Movement Speed"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v15_crafter_boots.png"), full_page=False)
        print("OK: v1.5.0 B20/B21/B23/F04, Guided Trade, Sticky Slots & Floating Vitals HUD verified")

        # 13. v1.6: Ask box (B15), Survival Coach (F02), Upgrade Planner (F03), assumption presets (F04)
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#btn-open-survival", timeout=15000)

        def ask(question):
            page.fill("#ask-input", question)
            with page.expect_response(lambda r: "/api/ask" in r.url and r.status == 200):
                page.press("#ask-input", "Enter")
            page.wait_for_timeout(200)
            return page.inner_text("body")

        assert "Your Weakest Point" in ask("why do I die to bosses?")
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v16_ask.png"), full_page=False)
        assert "can't answer that question yet" in ask("is my setup good?")
        page.click('[data-tab="gear"]')
        page.wait_for_timeout(150)
        assert "can't answer that question yet" not in page.inner_text("body"), "B15 an answer must not follow you to another tab"
        print("OK: v1.6 B15 Ask box verified")

        page.click('[data-tab="overview"]')
        page.click("#btn-open-survival")
        page.wait_for_selector("#survival-coach .plan-hit", timeout=10000)
        assert page.locator("#survival-coach .plan-hit").count() == 5
        page.fill("#hit-amount", "1")
        assert "Survives" in page.inner_text("#hit-verdict")
        page.fill("#hit-amount", "99999999")
        assert "Dies" in page.inner_text("#hit-verdict")
        page.click("#btn-find-fixes")
        page.wait_for_selector("#survival-fixes", timeout=60000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v16_survival.png"), full_page=True)
        print("OK: v1.6 F02 Survival Coach verified")

        page.click('[data-plan-goal="damage"]')
        page.fill("#plan-budget", "10")
        page.select_option("#plan-currency", "divine")
        page.click("#btn-make-plan")
        page.wait_for_selector("#plan-results", timeout=60000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v16_planner.png"), full_page=True)
        apply_btn = page.locator("#plan-results [data-plan-apply]").first
        promised = apply_btn.locator("xpath=ancestor::div[contains(@class,'plan-step')]").locator(".plan-numbers strong").first.inner_text()
        apply_btn.click()
        page.wait_for_selector("#btn-make-plan:not([disabled])", timeout=30000)
        page.wait_for_function("() => !document.querySelector('#plan-results')", timeout=30000)
        weakest_now = page.locator("#survival-coach .plan-hit strong").first.inner_text()
        assert weakest_now == promised, f"F03 promised weakest hit {promised}, got {weakest_now}"
        with page.expect_response(lambda r: "/api/build/undo" in r.url, timeout=30000):
            page.click("#btn-undo")
        print("OK: v1.6 F03 Upgrade Planner verified")

        # The sample with Tailwind stacks, so that Best case has something to change
        api_json("/api/build/load-golden", "POST", {"id": "deadeye_la"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#btn-save-typical", timeout=10000)
        dps_text = page.inner_text("#vital-dps")
        page.click("#btn-save-typical")
        page.wait_for_selector('[data-preset="typical"][aria-pressed="true"]', timeout=10000)
        for preset in ["best", "worst", "typical"]:
            page.click(f'[data-preset="{preset}"]')
            page.wait_for_selector(f'[data-preset="{preset}"][aria-pressed="true"]', timeout=30000)
            page.wait_for_timeout(150)
        assert page.inner_text("#vital-dps") == dps_text, "F04 Typical must bring back the exact same damage"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v16_presets.png"), full_page=False)
        print("OK: v1.6 F04 presets verified")

        # 2.4: a skill that needs a parry. The two swords of the second weapon set grant the parry.
        duelist = next(c for c in api_json("/api/tree/static")["classes"] if c["name"] == "Duelist")
        api_json("/api/build/new", "POST", {"classId": duelist["id"], "name": "Parry Test"})
        api_json("/api/build/character", "POST", {"level": 90})
        for i, gems in enumerate([["Cyclone", "Heavy Swing"], ["Engage", "Charge Profusion I", "Heft"], ["Eviscerate"], ["War Banner", "Magnified Area I"], ["Berserk"]], 1):
            api_json("/api/skill", "POST", {"op": "create_group", "label": ""})
            for gem in gems:
                api_json("/api/skill", "POST", {"op": "add_gem", "groupIndex": i, "gemName": gem})
        attributes = "+200 to Strength\n+200 to Dexterity\n+200 to Intelligence\nGain 3 Rage on Melee Hit"
        api_json("/api/item/equip", "POST", {"rawText": f"Rarity: RARE\nRage Sword\nGreatsword\nImplicits: 0\nAdds 50 to 90 Physical Damage\n{attributes}", "slotName": "Weapon 1"})
        for slot in ["Weapon 1 Swap", "Weapon 2 Swap"]:
            api_json("/api/item/equip", "POST", {"rawText": "Rarity: RARE\nSmall Sword\nShortsword\nImplicits: 0\nAdds 50 to 90 Physical Damage", "slotName": slot})
        page.goto(BASE_URL, wait_until="networkidle")
        page.click('[data-tab="skills"]')
        page.wait_for_selector("[data-plan-skill] .plan-job", timeout=60000)
        jobs = {r.locator("strong").first.inner_text(): r.locator(".plan-job").inner_text() for r in page.locator("[data-plan-skill]").all()}
        assert len(jobs) == 5 and "Damage" in jobs["Cyclone (main)"] and "Feeds Eviscerate" in jobs["Engage"], jobs
        assert "Not recommended" not in page.inner_text("#support-optimizer")
        assert page.get_attribute("[data-plan-parry='10']", "aria-pressed") == "true", "2.4 starts at 10 seconds"

        def estimate():
            page.click("#btn-find-plan")
            page.wait_for_selector("#plan-whole", timeout=120000)
            return page.inner_text("#plan-whole strong")

        often = estimate()
        assert "cannot be measured" in page.locator("[data-plan-result]", has_text="War Banner").inner_text()
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v24_helpers.png"), full_page=True)
        page.click("[data-plan-parry='false']")
        assert page.locator("#support-plan").count() == 0, "2.4 a new answer clears the old plan"
        page.wait_for_function("() => document.activeElement?.getAttribute('data-plan-parry') === 'false'", timeout=10000)
        never = estimate()
        assert often != never, f"2.4 the answer counts: {often} {never}"
        print(f"OK: v2.4 helpers verified ({often} / never: {never})")

        # 14. v1.7: supports (F07), undo history (F06), points (F08), Try Changes (F11), party ticks (B23), tree keyboard
        api_json("/api/build/load-golden", "POST", {"id": "invoker_monk"})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#btn-open-survival", timeout=15000)

        def vitals():
            v = api_json("/api/build/snapshot")["vitals"]
            return {k: round(x, 6) for k, x in v.items() if isinstance(x, (int, float))}

        def wait_undo(text):
            page.wait_for_function(
                "(t) => document.querySelector('#btn-undo')?.textContent.startsWith(t)", arg=text, timeout=30000
            )

        def promised_dps(row):
            return row.locator(".plan-numbers strong").first.inner_text()

        start = vitals()

        # Optimize Supports (F12): the plan is what you get, one Undo takes it back, and untested gems ask first
        page.click('[data-tab="skills"]')
        page.wait_for_selector("[data-plan-lock]", timeout=30000)
        assert page.is_checked("[data-plan-use-res=mana]") and not page.is_checked("[data-plan-use-res=life]"), "F12 Life starts off when the build does not pay with it"
        # 2.4: every skill says what it does for the build, and a build without a parry is not asked about one
        rows = page.locator("[data-plan-skill]").count()
        assert rows and page.locator("[data-plan-skill] .plan-job").count() == rows, "2.4 every skill shows its job"
        assert "Not recommended" not in page.inner_text("#support-optimizer")
        assert page.locator("#plan-parry").count() == 0, "2.4 no parry choice without a parry"
        page.click("#btn-find-plan")
        page.wait_for_selector("#support-plan", timeout=120000)
        assert "Whole build (estimate)" in page.inner_text("#plan-whole")
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v21_supports.png"), full_page=True)
        assert vitals() == start, "F12 looking changes nothing"
        promised = page.locator("[data-plan-result]", has_text="(main)").locator(".plan-numbers strong").first.inner_text()
        page.click("#btn-plan-apply")
        if page.locator("#plan-ask").count():
            page.click("#btn-plan-back")
            assert vitals() == start, "F12 Go Back changes nothing"
            page.click("#btn-plan-apply")
            page.click("#btn-plan-anyway")
        wait_undo("Undo: optimized all supports")
        assert page.inner_text("#vital-dps").split()[0] == promised, f"F12 promised {promised}, got {page.inner_text('#vital-dps')}"
        page.click("#btn-undo")
        page.wait_for_function("() => document.querySelector('#btn-undo')?.disabled", timeout=30000)
        assert vitals() == start, "F12 one Undo must bring everything back"
        for res in ["mana", "rage"]:
            page.uncheck(f"[data-plan-use-res={res}]")
        page.click("#btn-find-plan")
        page.wait_for_selector("#support-plan", timeout=60000)
        assert page.inner_text("#support-plan") == "Switch on at least one resource."
        for res in ["mana", "rage"]:
            page.check(f"[data-plan-use-res={res}]")
        print("OK: v2.1 F12 Optimize Supports verified")

        page.click("[data-plan-scope=one]")
        page.click("#support-ideas summary")
        page.click("#btn-find-swaps")
        page.wait_for_selector("#support-swaps [data-support-swap]", timeout=60000)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v17_supports.png"), full_page=True)
        row = page.locator("[data-support-swap]").first
        promised = promised_dps(row)
        row.locator("[data-swap-apply]").click()
        wait_undo("Undo: ")
        assert page.inner_text("#vital-dps").split()[0] == promised, f"F07 promised {promised}, got {page.inner_text('#vital-dps')}"
        page.click("#btn-undo")
        page.wait_for_function("() => document.querySelector('#btn-undo')?.disabled", timeout=30000)
        assert vitals() == start, "F07 one Undo must bring everything back"
        print("OK: v1.7 F07 Support Swap Optimizer verified")

        # Any skill can be chosen, and every card shows the gem's own words
        page.click('[data-tab="skills"]')
        choices = page.locator("#swap-skill option")
        assert choices.count() > 1, "F11 every switched-on skill can be chosen"
        other = page.eval_on_selector_all("#swap-skill option", "o => o.find((x) => !x.textContent.includes('(main)')).value")
        page.select_option("#swap-skill", other)
        assert page.locator("#support-swaps").count() == 0, "F11 another skill clears the old answer"
        page.click("#plan-more summary")
        page.check("#swap-lineage")
        page.click("#btn-find-swaps")
        page.wait_for_selector("#support-swaps", timeout=60000)
        assert page.input_value("#swap-skill") == other
        page.select_option("#swap-skill", page.eval_on_selector_all("#swap-skill option", "o => o.find((x) => x.textContent.includes('(main)')).value"))
        page.click("#btn-find-swaps")
        page.wait_for_selector("[data-support-setup]", timeout=60000)
        setup = page.locator("[data-support-setup]").first
        assert "Try It Anyway" in setup.inner_text() and "if you could use it non-stop" in setup.inner_text()
        assert vitals() == start, "F11 looking at other skills changes nothing"
        print("OK: v2.0.1 supports for any skill verified")

        # Out-of-date notice: shown for a newer game patch, closed for good per patch, back for the next one
        def data_notice(game, state):
            status = {"dataPatch": "1.0.1", "gamePatch": game, "pobVersion": "0.28.1", "latestPob": "0.28.1", "state": state}
            page.unroute("**/api/app/update-check")
            page.route("**/api/app/update-check", lambda r: r.fulfill(json={"updateAvailable": False, "currentVersion": "2.0.1", "latestVersion": "2.0.1", "releaseTag": "", "dataStatus": status}))
            with page.expect_response("**/api/app/update-check"):
                page.goto(BASE_URL, wait_until="networkidle")
            page.wait_for_timeout(300)
            return page.locator("#data-notice")

        assert data_notice("1.0.1", "current").count() == 0
        assert "Patch 1.0.2" in data_notice("1.0.2", "new-patch").inner_text()
        page.click("#btn-data-notice-close")
        assert page.locator("#data-notice").count() == 0
        assert data_notice("1.0.2", "new-patch").count() == 0, "a closed notice stays closed"
        assert "Patch 1.1.0" in data_notice("1.1.0", "new-patch").inner_text()
        assert data_notice(None, "unknown").count() == 0, "offline says nothing"
        page.unroute("**/api/app/update-check")
        page.evaluate("() => localStorage.removeItem('pathtune.dataNoticeSeen')")
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_selector("#btn-open-survival", timeout=15000)
        print("OK: v2.0.1 out-of-date notice verified")

        page.click('[data-tab="tree"]')
        page.wait_for_selector("#tree-canvas", timeout=15000)
        top = page.evaluate("() => document.querySelector('.tree-wrap').getBoundingClientRect().top")
        assert top < 420, f"The tree must be in view when its tab opens, starts at {top}"
        page.click("#tree-planner summary")
        page.fill("#tree-points", "4")
        page.fill("#tree-refunds", "2")
        page.click("#btn-tree-plan")
        page.wait_for_selector("[data-tree-plan]", timeout=60000)
        plan = page.locator("[data-tree-plan]").first
        promised = promised_dps(plan)
        plan.locator("[data-plan-show]").click()
        assert "Nothing has changed yet" in page.inner_text("#main-content")
        assert vitals() == start, "F08 showing a plan must not change the build"
        page.wait_for_timeout(300)
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v17_points.png"), full_page=True)
        page.locator("[data-plan-use]").first.click()
        wait_undo("Undo: ")
        assert page.inner_text("#vital-dps").split()[0] == promised, f"F08 promised {promised}, got {page.inner_text('#vital-dps')}"
        page.click("#btn-undo")
        page.wait_for_function("() => document.querySelector('#btn-undo')?.disabled", timeout=30000)
        assert vitals() == start, "F08 one Undo must bring everything back"
        print("OK: v1.7 F08 Spend My Points verified")

        page.focus("#tree-canvas")
        page.keyboard.press("ArrowRight")
        page.wait_for_selector("#tree-tooltip:not([hidden])", timeout=10000)
        first_node = page.inner_text("#tree-tooltip")
        for _ in range(3):
            page.keyboard.press("ArrowRight")
        page.wait_for_timeout(200)
        assert page.inner_text("#tree-tooltip") != first_node, "Arrow keys must move between passives"
        print("OK: v1.7 tree keyboard verified")

        # Try Changes: discard brings back the exact build, Apply All becomes one undo step
        def set_level(value):
            page.fill("#char-level-input", str(value))
            with page.expect_response(lambda r: r.request.method == "POST" and r.status == 200):
                page.press("#char-level-input", "Tab")
            page.wait_for_timeout(500)

        level = int(page.input_value("#char-level-input"))
        for ending in ["discard", "apply"]:
            page.click("#btn-try")
            page.wait_for_selector("#try-bar", timeout=10000)
            assert page.locator("#btn-save-build").is_disabled(), "F11 Save must wait until the trial ends"
            set_level(level - 5)
            set_level(level - 10)
            assert "2 changes" in page.inner_text("#try-bar"), page.inner_text("#try-bar")
            if ending == "discard":
                page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v17_try.png"), full_page=False)
            page.click(f'#try-bar [data-sandbox="{ending}"]')
            page.wait_for_selector("#try-bar", state="detached", timeout=20000)
            assert (vitals() == start) == (ending == "discard"), f"F11 {ending} left the wrong build"
        page.click("#btn-undo")
        page.wait_for_function("() => document.querySelector('#btn-undo')?.disabled", timeout=30000)
        assert vitals() == start, "F11 one Undo must take back everything that was applied"
        print("OK: v1.7 F11 Try Changes verified")

        # Undo history: click the third change to go back three steps
        for step in [1, 2, 3]:
            set_level(level - step)
        page.click("#undo-history summary")
        assert page.locator("[data-undo-steps]").count() == 3
        page.click('[data-undo-steps="3"]')
        page.wait_for_function("() => document.querySelector('#btn-undo')?.disabled", timeout=30000)
        assert vitals() == start, "F06 going back three changes must give the first build"
        print("OK: v1.7 F06 undo history verified")

        page.click("#btn-open-party")
        page.wait_for_selector("#dlg-party[open] .party-common", timeout=10000)
        assert not page.locator("#party-curses").is_visible(), "B23 raw lines belong under Advanced"
        page.locator(".party-common").first.check()
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v17_party.png"), full_page=False)
        page.click("#btn-party-apply")
        wait_undo("Undo: ")
        page.click("#btn-open-party")
        page.wait_for_selector("#dlg-party[open]", timeout=10000)
        assert page.locator(".party-common").first.is_checked(), "B23 the tick must stay"
        page.click("#btn-party-clear")
        page.wait_for_timeout(800)
        assert vitals() == start, "B23 clearing the party must bring back the first numbers"
        print("OK: v1.7 B23 party ticks verified")

        # 15. v2.0: the guided new build (F09) and leveling stages (F10)
        def wizard_idle():
            page.wait_for_function("() => document.querySelector('#wz-close')?.disabled === false", timeout=60000)

        def wizard_step(n):
            assert f"Step {n} of 8" in page.inner_text("#wz-step"), page.inner_text("#wz-step")

        page.click("#btn-my-builds")
        page.wait_for_selector("#dlg-library[open]", timeout=15000)
        page.click("#btn-lib-wizard")
        page.wait_for_selector("#dlg-wizard[open], #dlg-unsaved-guard[open]", timeout=15000)
        if page.locator("#dlg-unsaved-guard[open]").count():
            page.click("#btn-guard-discard")
            page.wait_for_selector("#dlg-wizard[open]", timeout=15000)
        assert page.locator("#wz-next").is_disabled(), "F09 choose a play style first"
        # Skip works at every step, and the end says what is missing
        for n in [1, 2, 3, 5, 6, 7]:  # without a skill there is nothing to support, so step 4 is left out
            wizard_step(n)
            page.click("#wz-skip")
            page.wait_for_function("n => !document.querySelector('#wz-step').textContent.includes('Step ' + n)", arg=n, timeout=30000)
            wizard_idle()
        page.wait_for_selector("#wz-no-skill", timeout=30000)
        assert page.locator("#wz-legal").count() == 0, "F09 a build without a skill is not ready"
        for n in [7, 6, 5, 3, 2, 1]:
            page.click("#wz-back")
            wizard_idle()
            wizard_step(n)
        page.click('[data-wz-kind="spells"]')
        page.click("#wz-next")
        wizard_step(2)
        page.click("#wz-back")
        wizard_step(1)
        page.click("#wz-next")
        assert page.locator("[data-wz-class]").count() == 10
        page.locator("[data-wz-class]", has_text="Sorceress").click()
        page.locator("[data-wz-asc]", has_text="Stormweaver").click()
        page.click("#wz-next")
        page.wait_for_selector("[data-wz-skill]", timeout=30000)
        wizard_idle()
        wizard_step(3)
        page.locator("[data-wz-skill]").first.click()
        wizard_idle()
        page.click("#wz-next")
        page.click("#wz-next")
        wizard_idle()
        assert page.locator("#dlg-wizard .wizard-list li").count() == 5, "F09 five supports"
        page.click("#wz-next")
        page.click('[data-wz-goal="balanced"]')
        wizard_idle()
        page.click("#wz-next")
        page.click("#wz-next")
        wizard_idle()
        assert page.locator("#dlg-wizard .wizard-table tbody tr").count() >= 9, "F09 a target for each slot"
        # 2.5b: a build that runs dry gets a search for one that lasts, and the player can stop it
        page.wait_for_selector("#wz-fight-stop", timeout=10000)
        assert "Too short for your choice" in page.inner_text("#wz-lasts")
        page.click("#wz-fight-stop")
        assert page.locator("#wz-fight-stop").count() == 0, "2.5b the search stops"
        assert page.locator('[data-wz-length="boss"]').get_attribute("aria-pressed") == "true", "2.5b a boss fight is the default"
        page.click('[data-wz-length="forever"]')
        page.wait_for_selector("#wz-fight-stop", timeout=10000)
        assert "never runs out" in page.inner_text("#wz-fight"), "2.5b the search is for the chosen length"
        page.click("#wz-fight-stop")
        page.click("#wz-next")
        page.uncheck('[data-wz-level="5"]')
        page.uncheck('[data-wz-level="45"]')
        page.click("#wz-next")
        wizard_idle()
        assert page.locator("#wz-stages tbody tr").count() == 3, "F10 three stages"
        page.click("#wz-next")
        page.wait_for_selector("#wz-legal", timeout=30000)
        wizard_idle()
        wizard_step(8)
        with page.expect_download() as dl:
            page.click("#wz-planner")
        with open(dl.value.path(), encoding="utf-8") as fh:
            plan = json.load(fh)
        assert len({tuple(s["level_interval"]) for s in plan["skills"]}) >= 4, "F10 the planner file holds every stage"
        wizard_idle()
        page.click("#wz-save")
        page.wait_for_selector("#dlg-wizard >> text=Saved as", timeout=20000)
        wizard_idle()
        with page.expect_download():
            page.click("#wz-planner")
        wizard_idle()
        assert page.locator(".unsaved-dot").count() == 0, "F09 a download must not mark a saved build as changed"
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v20_wizard.png"), full_page=False)
        page.click("#wz-next")
        page.wait_for_selector("#dlg-wizard[open]", state="detached", timeout=10000)
        print("OK: v2.0 F09 guided new build verified")

        page.click("#btn-manage-stages")
        page.wait_for_selector("#dlg-stages[open]", timeout=10000)
        for box in page.locator('#stage-make-form input[name="level"]').all():
            box.set_checked(box.get_attribute("value") == "30")
        page.click("#btn-stage-make")
        page.wait_for_selector("#dlg-stages[open] #wz-stages", timeout=60000)
        assert page.locator("#wz-stages tbody tr").count() == 1
        page.screenshot(path=os.path.join(ARTIFACT_SCRATCH, "pathtune_v20_stages.png"), full_page=False)
        print("OK: v2.0 F10 leveling stages verified")

        browser.close()

    assert len(console_errors) == 0, f"Console errors: {console_errors}"
    assert len(page_errors) == 0, f"Page errors: {page_errors}"
    print("ALL PATHTUNE v2.4.0 LIVE E2E CHECKS PASSED (0 console errors, 0 page errors)")


if __name__ == "__main__":
    main()
