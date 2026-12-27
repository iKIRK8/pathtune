# Gemini Neon Production Handoff Blueprint — Phase 5 (`v1.2.0-beta` → `v1.3.0`)

This specification is the authoritative file-by-file engineering blueprint for **Gemini Neon** (running solo or orchestrating **Gemini Helium** UI/test workers) to build, verify, and ship **PathTune `v1.3.0`** (`PathTune_1.3.0_x64-setup.exe`).

It combines:
1. **Two live playtest bugfixes reported on `v1.2.0-beta`** (the **Official PoE 2 Trade Upgrade Finder** returning empty weights / wrong URL format / blocked Tauri external link on `Weapon 1`, and **Unique Fixed-Resistance false warnings** when wearing items like **The Leviathan** that lock Lightning Resistance at `0%`).
2. **All Phase 5 (`v1.3.0`) feature upgrades** (Freshness-Gated **Browse Meta / Community Guides** that never serves stale builds, **Selective PoE 2 Account Re-Sync** + Unsaved-Changes Guard, **Click-to-Socket Canvas Jewels** + Multi-Term Search + 1-Click Patch Migration, **"Fix My Build" Bottleneck Coach**, and **In-App Update Checker**).

---

## 1. Hard Invariants (Never Violate)

1. **Unmodified PoB 2 Engine (`0.0000%` Drift):**
   - **NEVER edit any file inside `vendor/PathOfBuilding-PoE2/`** (pinned at commit `cce19dded62c037ef570ebbcb7080dc18adb83cb`; LuaJIT 2.1 pinned at `2460b3ff93a1c955de3d62cfc825de7d68dc272e`).
   - Every calculation, modifier check, resistance override check, and trade stat hash **must** come from unmodified PoB 2 data/modules (`env.player.modDB`, `Data/TradeSiteStats.lua`, `Classes/TradeHelpers.lua`, `Classes/CompareBuySimilar.lua`).
2. **Preserve Soft Paper Light Default + Dark Neutral Toggle & 3-Layer Progressive Disclosure:**
   - Keep **Soft Paper Light** (`--bg-canvas: #e1e4e9`, `--bg-surface: #ebedf1`, `--text-primary: #21252e`) as default alongside **Dark Neutral**, and keep Layer 1 focused on the user's **`Current Build`**.
3. **Dual Transport Parity (Axum HTTP + Tauri v2 Native IPC):**
   - Wire every new/updated Rust engine command into **both** `crates/pathtune-server/src/main.rs` and `src-tauri/src/lib.rs`, with matching TypeScript wrappers in `ui/src/api.ts`.

---

## 2. Recommended Model Split (If Using Orchestrator)

- **Gemini Neon (`High` thinking):**
  - Owns `engine/pathtune_worker.lua` (`resistState` / `OVERRIDE` inspection, `trade_generate_query` + `trade_buy_similar` via `TradeHelpers` & `CompareBuySimilar`, `"Fix My Build"` bottleneck simulations, `ConvertToVersion` tree migration).
  - Owns Rust `crates/pathtune-engine` (`oauth.rs` selective merge & league persistence, `guides.rs` remote catalog + patch-freshness validator, `ask.rs` override-aware answers, `src-tauri/src/lib.rs` `open_external_url` & `check_app_update`).
- **Gemini Helium:**
  - Fast parallel execution on UI modals/drawers (`ui/src/guidesModal.ts`, `ui/src/gearCrafter.ts`, `ui/src/treeCanvas.ts` inline jewel socket popover & multi-term search, `ui/src/main.ts` Unsaved-Changes modal & selective Re-Sync popover) and expanding `tests/verify_pathtune_live.py`.

---

## 3. Detailed Workstreams & Exact Technical Fixes

### Workstream 1 (CRITICAL BUGFIX): Official PoE 2 Trade Upgrade Finder & `Buy Similar` Overhaul

#### Root Causes Diagnosed on Live `v1.2.0-beta` (`SoloDuelists` — `Weapon 1: Sable Edge, Covetous Blade`)
Inspecting `engine/pathtune_worker.lua:3218-3316`, `ui/src/gearCrafter.ts:290-335`, and `vendor/PathOfBuilding-PoE2/src/Classes/{TradeQueryGenerator,TradeHelpers,CompareBuySimilar,TradeQuery}.lua` revealed **4 bugs** causing empty stat tables and non-working Trade2 links:

1. **Empty Weights Table (`0` rows) when a slot already has a strong item equipped:**
   - `pathtune_worker.lua:3234-3240` built a 1-mod blank rare (`probeItem`) and passed `{ repSlotName = slotName, repItem = probeItem }` to `calcFunc`, then compared `outWith` against `baseOut` (**which still had the user's 350% Phys +3 Melee Skills `Sable Edge` sword equipped!**). Every probe stat produced `-85% DPS`, so `perUnit < 0` for all stats and `topStats` returned `[]`!
   - **Exact Fix in `engine/pathtune_worker.lua`:**
     - Compute marginal stat sensitivity against a **neutral baseline** (`baselineOut`):
       - For **Armour / Jewellery / Off-Hand / Jewel** slots: compute `emptyBaseItem` (`"Rarity: RARE\nBaseline\n" .. baseItemText .. "\nImplicits: 0"`) and `baselineOut = calcFunc({ repSlotName = slotName, repItem = emptyBaseItem })`, then compare `probeItem` (`emptyBaseItem + spec.test`) against `baselineOut`! (Alternatively, clone `curItem` when Rare/Non-Unique or append `{custom}` global test mods when evaluating non-local stats, and for **Martial Weapons** include local weapon probes on a clean current-tier weapon base: `#% increased Physical Damage`, `Adds # to # Physical Damage`, `Adds # to # Fire/Cold/Lightning Damage`, `#% increased Attack Speed`, `#% increased Critical Hit Chance`, `+# to Level of all Melee Skills`, `+# to Level of all Projectile Skills`, `+# to Level of all Spell Skills`, `#% increased Elemental Damage with Attacks`).
     - **Skip Locked/Ignored Resistances in Trade Weights:** If `resistState[elem].locked` or `resistState[elem].ignored` is `true` (e.g. **The Leviathan** sets `LightningResist` `OVERRIDE = 0`), force that element's trade stat weight to `0` so Trade never wastes budget buying useless Lightning Resistance!
2. **Invalid Official `pathofexile.com/trade2` Query JSON & Stat IDs (`4` schema mismatches vs. PoB 2):**
   - Look at `vendor/PathOfBuilding-PoE2/src/Classes/TradeQueryGenerator.lua:1043-1120` & `CompareBuySimilar.lua:192-205`:
     - **Stat IDs:** `TradeQueryGenerator.lua:1076` explicitly notes **`pseudo` stats are disabled in PoE 2**! Replace all PoE 1 `pseudo.pseudo_*` IDs in `TRADE_STAT_SPECS` with real PoE 2 `explicit.stat_*` hashes verified against `vendor/PathOfBuilding-PoE2/src/Data/TradeSiteStats.lua`!
     - **Weight filter entry shape (`TradeQueryGenerator.lua:1103`):** Each entry inside `stats[1].filters` MUST be `{ id = "explicit.stat_...", value = { weight = w } }` — **NOT** `{ id = "...", weight = w }`!
     - **Category filter string (`TradeHelpers.lua:317-368`):** Call `LoadModule("Classes/TradeHelpers").getTradeCategory(slotName, curItem)` so `Two Hand Sword` emits `"weapon.twosword"` (and fallback empty `Weapon 1` uses the active main skill's weapon type or `"weapon.one"` / `"weapon"`), instead of `"weapon"` for everything.
     - **Encoded JSON payload & URL path (`TradeQuery.lua:1414`, `CompareBuySimilar.lua:193-204`):**
       - Official PC PoE 2 Trade URL is:
         `https://www.pathofexile.com/trade2/search/poe2/<EncodedLeague>/<B64GzipJson>`
         (keep `/poe2/` path segment matching live PoE 2 Trade links and `CompareBuySimilar.lua:27`).
       - Use `LoadModule("Classes/TradeHelpers").B64GzipEncode(dkjson.encode(queryTable))` where `queryTable` encodes `{ status = { option = "securable" }, stats = ..., filters = ... }` directly at the top level (verified against `CompareBuySimilar.lua:60-204` and `TradeQueryRequests.lua:480-516`).
       - Default trade status option to `"securable"` (*Instant Buyout / Currency Exchange / Async Trade* or `"online"` toggle in UI, matching `TradeQueryGenerator.lua:1033`).
3. **Real `Buy Similar` via `Classes/CompareBuySimilar.lua`:**
   - For `cmd == "trade_buy_similar"`, load `local buySimilar = LoadModule("Classes/CompareBuySimilar")` and use its real mod-matching pipeline (`prepareBuySimilarPopup` / `addModEntries` / `buildTradeUrl`) on `curItem` so clicking **Buy Similar** generates an exact PoE 2 Trade search matching the equipped item's real affixes!
4. **Native System Browser Opener in Tauri v2 + Character League Auto-Detection:**
   - In Tauri v2 WebView2 on Windows, `<a href="https://www.pathofexile.com/..." target="_blank">` is blocked or trapped inside the webview!
   - Expose `open_external_url(url: String)` in `crates/pathtune-engine` + `src-tauri/src/lib.rs` (reusing the proven `cmd /C start` / `xdg-open` / `open` browser launcher in `crates/pathtune-engine/src/oauth.rs`, strictly allowlisting `https://www.pathofexile.com/trade2/`, `https://pobb.in/`, `https://maxroll.gg/`, and `https://github.com/iKIRK8/pathtune/releases/`). Replace the raw `<a>` tag on **`Open Trade2 ↗`** with a button calling `api.openExternalUrl(url)` (with `window.open` fallback in browser dev mode).
   - Persist `last_league: Option<String>` in `poe_oauth.json` (`oauth.rs`) and `snapshot.meta.league` whenever a character is imported via GGG OAuth or JSON, and auto-populate `#trade-league` with the character's actual PoE 2 league instead of `"Standard"`.

---

### Workstream 2 (CRITICAL BUGFIX): Fixed-Resistance Uniques (`The Leviathan`, `Veil of the Night`, `Doryani`) & Dynamic `ResistMax`

#### Root Cause Diagnosed on Live `v1.2.0-beta` (`SoloDuelists` wearing `The Leviathan, Chieftain Cuirass`)
- **The Leviathan** applies `"You have no Lightning Resistance"` → `mod("LightningResist", "OVERRIDE", 0)` and `"Gain 1 Leviathan Scale every 4 seconds"` → `mod("ArmourAppliesToLightningDamageTaken", "BASE", 25, { type = "Multiplier", var = "LeviathanScale", limit = 10 })` (`ModParser.lua:5379-5383`).
- Previously, `ui/src/main.ts` (`lines 367-369, 412, 608-611, 840-842`) and `crates/pathtune-engine/src/ask.rs` (`lines 124-126, 151-165`) hardcoded `< 75` checks on `FireResist`, `ColdResist`, and `LightningResist`. That falsely flagged `L 0%` in red as `"1 elemental below 75%"` and told the player `"Lightning needs +75% (now 0%). Fixing a Ring or Belt slot via Check Item is usually the fastest upgrade"`—even though adding `+Lightning Resistance` on Rings/Belts does **nothing** while `OVERRIDE = 0` is active!

#### Required Implementation
1. **`engine/pathtune_worker.lua` (`extractVitals` / `extractSnapshot`):**
   - Export `FireResistMax`, `ColdResistMax`, `LightningResistMax`, `ChaosResistMax` in `vitals` (defaulting to `75` if nil).
   - Inspect `local modDB = build.calcsTab and build.calcsTab.mainEnv and build.calcsTab.mainEnv.player and build.calcsTab.mainEnv.player.modDB` for each `elem` in `{ "Fire", "Cold", "Lightning", "Chaos" }`:
     - Check `local overrideVal = modDB and modDB:Override(nil, elem .. "Resist")`
     - Extract `lockSource` by scanning `modDB:Tabulate("OVERRIDE", nil, elem .. "Resist")` (resolving item/node/skill name cleanly, e.g. `"The Leviathan, Chieftain Cuirass"` or `"Veil of the Night"`).
     - Check `local ignored = modDB and modDB:Flag(nil, "SelfIgnore" .. elem .. "Resistance") or false`
     - Check `local armourAppliesPct = modDB and modDB:Sum("BASE", nil, "ArmourAppliesTo" .. elem .. "DamageTaken") or 0`
   - Export `snapshot.resistState` with per-element `{ value, max, overCap, locked: overrideVal ~= nil, lockedValue: overrideVal, lockSource, ignored, armourAppliesPct }`.
2. **UI & Quick Ask Updates (`ui/src/types.ts`, `ui/src/main.ts`, `crates/pathtune-engine/src/ask.rs`):**
   - An elemental resistance is only considered **uncapped** when `not state.locked and not state.ignored and state.value < state.max`.
   - In the **Top Vitals Ledger**:
     - If `state.locked` or `state.ignored`, style `L 0%` in a calm neutral/info lock style (`res-locked`, e.g. `L 0% 🔒`) instead of red danger text, with subtitle `"Locked by The Leviathan"` (or `"All cap-able resists capped"`) and tooltip explaining `"Locked at 0% by <lockSource>"` (+ `"Armour applies to Lightning Damage"` when `armourAppliesPct > 0` or `The Leviathan` is equipped).
     - When `state.max ~= 75` (e.g. `78%` max res), compare against `state.max` and display `76%/78%` if uncapped!
   - In **Overview Active Alerts** & **Sidebar Badge Count**: Do **not** emit a false uncapped-resistance alert for locked/ignored resistances; optionally show a helpful green/info mechanic note (`"Lightning Resistance is intentionally locked at 0% by The Leviathan — set # of Leviathan Scales in Smart Config to model Armour mitigation against Lightning hits"`).
   - In **`crates/pathtune-engine/src/ask.rs`** (`answer_question` for `"resist"` / `"warn"`): Read `snapshot.resistState` so `"Why is my resist low?"` accurately explains locked resistances and never tells a Leviathan wearer to buy Lightning Resist rings!
   - Verify **Smart Config** surfaces `multiplierLeviathanScale` (`"# of Leviathan Scales:"`, `ConfigOptions.lua:787`) under **Relevant Only** whenever `The Leviathan` is equipped!

---

### Workstream 3: Freshness-Gated "Browse Meta / Community Guides" Modal (Never Out-of-Date)

#### Why Classic PoB 2's `PoBArchivesProvider` Must NOT Be Used Directly
- `pobarchives.com` is an old PoE 1 feed behind Cloudflare (classic PoB 2 disabled it with `if false then` in `Modules/BuildList.lua:81-103`).
- Baking static community builds into the `.exe` installer would go stale the moment a new PoE 2 league or passive tree patch ships!

#### Required 3-Layer Freshness Architecture (`crates/pathtune-engine/src/guides.rs` + `guides/catalog.json` + `ui/src/guidesModal.ts`)
1. **Live Remote Catalog (`guides/catalog.json` in repo, fetched live over HTTPS from `https://raw.githubusercontent.com/iKIRK8/pathtune/main/guides/catalog.json` with 6-hour local disk cache + bundled fallback):**
   - Updating or adding meta guides on league launch requires **zero `.exe` reinstall**—just updating `guides/catalog.json` on `main`!
   - Schema per guide entry:
     ```json
     {
       "id": "duelist-master-at-arms-cyclone",
       "title": "Master at Arms — Bleed / Leech Cyclone",
       "author": "PathTune Meta Curated",
       "className": "Duelist",
       "ascendClassName": "Master at Arms",
       "mainSkill": "Cyclone",
       "playstyle": "Melee · Leech & Armour",
       "gamePatch": "0.4.0",
       "treeVersion": "1_0",
       "verifiedAt": "2026-12-27",
       "sourceType": "url_or_xml",
       "sourceUrl": "https://maxroll.gg/poe2/pob/...",
       "bundledXmlPath": "guides/archetypes/master_at_arms.xml"
     }
     ```
   - Seed `guides/catalog.json` + `guides/archetypes/*.xml` with clean, engine-verified `treeVersion = "1_0"` PoE 2 archetype reference builds covering each active PoE 2 Class & Ascendancy (all validated through the real unmodified PoB 2 worker so every single guide loads with `> 0` DPS, valid `1_0` passive paths, and `0` Lua warnings!).
2. **Strict Engine Patch-Freshness Gate (`treeVersion == latestTreeVersion`):**
   - Query the live PoB 2 worker's `latestTreeVersion` (currently `"1_0"`).
   - **Default Filter ON (`"Current Patch Only"`):** Any guide whose `treeVersion ~= latestTreeVersion` is **hidden by default** so players never accidentally open an outdated build!
   - Every visible guide displays a **`✓ Patch Verified (Tree 1.0)`** badge + `verifiedAt` date, and its **DPS / eHP** are calculated live by PathTune's PoB 2 engine (never stale hardcoded marketing numbers).
   - **"Pinned Creator Links" (User-Saved Live Guide URLs):** Allow users to pin any `maxroll.gg/poe2/pob/...`, `pobb.in/...`, or `poe.ninja/poe2/pob/...` link into *"My Pinned Guides"* with a 1-click **`Refresh from Creator Link`** button that re-fetches the author's latest updated build from the source URL and verifies its `treeVersion`!
3. **Zero Sidebar Clutter & Non-Destructive Default Action:**
   - **Do NOT put a guide dropdown on the main left sidebar** (keep `Current Build` clean!).
   - Place **"Browse Guides"** buttons inside **My Builds** and at the top of the **Compare** tab, auto-preselected to the user's current **Class & Ascendancy** (`"Matches My Character"` tab + `"All Classes & Ascendancies"` filter pills).
   - **Primary Button on Every Guide Card — `Compare With My Build`:** Loads the guide strictly into `CompareManager` (right-hand reference slot) and switches to the **Compare** tab—leaving the user's `Current Build` 100% untouched while showing plain-English top differences, Green/Red Passive Tree diff overlay, and 1-click `"Test Their Item on My Build"`.
   - **Secondary Button — `Open as Separate Copy`:** Auto-saves any dirty changes on the user's current build (or prompts first), then opens the guide saved under `[Guide] <Title>` so it is unmistakably labeled as a guide copy.

---

### Workstream 4: Selective PoE 2 Account Re-Sync + Unsaved-Changes Guard

1. **Selective Re-Sync Popover (`Re-sync ▾` on Top-Right PoE 2 Pill):**
   - Clicking `Re-sync` opens a fast 3-choice action menu (with 1-click default):
     - **`Sync Gear & Jewels Only` (Safe Default for Theorycrafters):** Updates equipped items, flasks/charms, and socketed jewels from live GGG PoE 2 character JSON **while preserving** the user's planned Passive Tree, Progression Stages, Smart Config, and Notes!
     - **`Sync Gear & Skills`:** Updates equipped items + socket groups/gem levels while preserving the planned Passive Tree and Stages.
     - **`Full Character Overwrite`:** Replaces Tree + Gear + Skills from live in-game state (creating an automatic `Undo` snapshot first so `Ctrl+Z` can revert even a full sync!).
   - Implementation in `engine/pathtune_worker.lua`: Add `cmd == "merge_character_json"` accepting `{ charJson, syncTree: bool, syncItems: bool, syncSkills: bool }` using `build.importTab` selective import routines (`ImportPassiveTreeAndJewels` vs `ImportItemsAndSkills`, matching classic PoB 2's two separate import buttons in `Classes/ImportTab.lua`!).
2. **Unsaved-Changes Guard (`isDirty`):**
   - Track `isDirty` in `ui/src/main.ts` whenever mutating actions (`tree_action`, `skill_action`, `equip_item`, `set_config`, `set_character`, etc.) occur after the last `Save` / `Open`.
   - Show a subtle `• Unsaved` dot next to `Saved` in the left-rail `Current Build` card, and if `isDirty` is true when clicking `New Blank Build`, opening another build from `My Builds`, or importing a different build, show an inline WebView2-safe 3-button confirmation modal: **`Save & Switch`** | **`Discard Changes`** | **`Cancel`**.

---

### Workstream 5: Click-to-Socket Canvas Jewels, Multi-Term Tree Search & 1-Click Patch Migration

1. **Click Allocated Jewel Sockets Directly on the Passive Tree Canvas (`ui/src/treeCanvas.ts`):**
   - Clicking an allocated Jewel Socket (`node.type == "Socket"`) opens an inline popover right next to the node showing:
     - Currently socketed Jewel name, mods, and live `+DPS %` / `+eHP %` contribution (plus radius ring stats for Radius/Timeless jewels).
     - Dropdown / list of unequipped Jewels in the build's Bench/Inventory with live `+DPS %` badges to **Swap in 1 Click**, a **`Paste Jewel`** input, and a **`Craft Jewel for Socket`** jump button.
2. **Multi-Term & Quoted Tree Search (`ui/src/treeCanvas.ts`):**
   - Support space-separated AND terms (e.g. `attack leech` matches nodes containing both `"attack"` and `"leech"` across name/stats, while `"attack speed"` in quotes matches the exact phrase) + a live match counter (`"14 matches — Next ▸"` button that pans smoothly through matching clusters).
3. **1-Click Older Patch Tree Migration Banner (`spec:ConvertToVersion`):**
   - Expose `snapshot.tree.isOutdatedTree = (build.spec.treeVersion ~= latestTreeVersion)` and `treeVersionLabel`.
   - Whenever a user imports an older `pobb.in` / `.xml` build from a prior PoE 2 patch (`0_1`–`0_5`), display a top banner on the Passive Tree: **`This build uses an older PoE 2 passive tree (v0.X). [Migrate to Current Patch (1.0)]`** calling `build.spec:ConvertToVersion(latestTreeVersion)` with full `Undo` support.

---

### Workstream 6: "Fix My Build" Actionable Bottleneck Coach (Overview Tab)

Expand the Gem & Mana Advisor on **Overview** into a unified, 100% PoB-math-grounded **"Build Bottleneck Coach"** (`cmd == "analyze_build_coach"` or bundled cleanly in `extractSnapshot` / on-demand):
1. **Empty Socket / Rune Resistance Fixer:** If an uncapped (and *not* `OVERRIDE`-locked!) elemental resistance is below `ResistMax` AND any equipped Armour piece has empty Rune sockets (`sockets > #runeModLines`), calculate the exact PoE 2 Iron/Glacial/Desert/Storm Rune fix and show: *"Cold Res is 58% (17% short): your Boots have an empty Rune socket (+12% Cold Res Glacial Rune)."*
2. **Mechanic Synergy Hints for Equipped Build-Around Uniques:** When `resistState.lightning.locked` via **The Leviathan** and `LeviathanScale` config is `0` / unset, offer a 1-click **`Set Leviathan Scales (10x)`** button right on Overview so players immediately see their true Armour-mitigated Lightning eHP & Max Hit!
3. **Top Support Gem Upgrade Check:** Highlight if any available non-duplicate Support Gem on the active `Main Skill` gives `> +8% DPS` without breaking Mana sustain or Spirit/Attribute requirements, with a 1-click **`Jump to Skill`** action.
4. **Under-Leveled Gem & Mana/Attribute Safety Cards:** Keep the `v1.2` 1-click **`Level to Lv X`** buttons integrated seamlessly in the same Coach panel.

---

### Workstream 7: In-App 1-Click Update Notification (`check_app_update`)

- Add `check_app_update` in `crates/pathtune-engine` (wired to `/api/app/update-check` and Tauri `check_app_update`):
  - Non-blocking background check on startup (5s timeout, silent failure when offline) against `https://api.github.com/repos/iKIRK8/pathtune/releases/latest`.
  - Compares semver tag (`v1.X.Y`) against `env!("CARGO_PKG_VERSION")`.
  - When a newer Windows `.exe` asset exists, renders a non-intrusive pill in the top header: **`⬆ Update v1.X Available`** → clicking downloads/opens the direct `PathTune_1.X.0_x64-setup.exe` release asset URL via `open_external_url` so future updates take 1 click from inside the app!

---

## 4. Mandatory Verification Gates Before Shipping `v1.3.0`

Run all 5 gates and inspect screenshots before bumping versions to `1.3.0` in `Cargo.toml`, `src-tauri/tauri.conf.json`, `ui/package.json`, `engine/pathtune_worker.lua`, and `.github/workflows/build-windows.yml`:

```bash
# 1. Unmodified PoB 2 check (MUST output nothing)
test -z "$(git -C vendor/PathOfBuilding-PoE2 status --porcelain)"

# 2. Rust unit + integration tests (add tests for The Leviathan locked LightningResist,
#    Weapon 1 non-empty trade_generate_query weights + valid B64Gzip trade2 URL without /poe2/,
#    selective merge_character_json, and guides patch-freshness filtering!)
cargo test -p pathtune-engine -- --test-threads=1
cargo check --workspace
cargo check --manifest-path src-tauri/Cargo.toml

# 3. Frontend + Release Server build
npm --prefix ui run build
cargo build --release -p pathtune-server

# 4. 0.0000% Golden Build Math Parity Gate
python3 engine/golden_builds/verify_golden_diff.py --server http://127.0.0.1:1420

# 5. Live Playwright E2E Suite (0 console errors, 0 page errors) + screenshot review
python3 tests/verify_pathtune_live.py
```

After pushing `main`, watch `.github/workflows/build-windows.yml` to completion (`gh run watch --exit-status`), verify HTTP `200` on `https://github.com/iKIRK8/pathtune/releases/download/v1.3.0-beta/PathTune_1.3.0_x64-setup.exe`, and update the **PathTune Windows Installer** bookmark card.
