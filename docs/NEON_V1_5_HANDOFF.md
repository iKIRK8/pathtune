# Gemini Neon Master Engineering Blueprint — `v1.5.0` Release & Post-Audit Roadmap

This specification is the authoritative engineering blueprint for **Gemini Neon** (running solo or orchestrating **Gemini Helium** UI/test workers). Read this alongside `AGENTS.md` and `docs/CLAUDE_V1_4_AUDIT.md`.

It unifies:
1. **The Full External `v1.4.0` Audit (`docs/CLAUDE_V1_4_AUDIT.md` — `B01–B23`, `F01–F11`, and the 5 Meta-Invariant Test Suites)**, with every root cause cross-verified against unmodified `vendor/PathOfBuilding-PoE2`.
2. **All Direct User Playtest Requests from `v1.3.0` / `v1.4.0`:**
   - **PoE 2 Character Jewel Import & Passive Tree Canvas Rendering** (jewels wiped during `0_1` → `1_0` tree init + Rare jewel artwork lookup bug).
   - **Base-Aware, Type-to-Search Visual Item Crafter** (eliminating impossible mods like `+4 Minion Skills` on a `Greatsword`, adding instant text search + tier picker + `★ Meta` tags).
   - **Build-Aware & Top-Player Meta Guided Trade Filter Builder** (explaining what beats the currently equipped item, auto-setting a `+5%` Beat-Equipped Weapon DPS floor, surfacing archetype `★ Meta Core` / `Meta` prefixes & suffixes, and letting the user toggle `"App-Weighted + Floors"` vs. `"My Selected Filters Only"`).
   - **Floating "Dynamic Telemetry Pill" on Scroll + Sticky Sliding `Equipped Slots` + `600px` Side-by-Side Workspace Width**.

---

## 1. Mandatory Operating Rules for Neon

1. **Work Strictly in Priority Order (`P0 → P1 → P2`) & Finish One Release Completely Before Starting the Next:**
   - Ship and verify **Release `v1.5.0`** (Phases A–E below: all `P0` truth/safety bugs, character jewel import, deterministic full-scan rankings, base-filtered searchable Crafter, build/meta Guided Trade Builder, visible Assumptions strip, plain-player wording, and scroll UX) to 100% completion and publish `PathTune_1.5.0_x64-setup.exe` **before** touching `v1.6.0` (`F02`/`F03`/`B15`), `v1.7.0`, or `v2.0.0` (Section 5).
2. **Locate Code by Function/Symbol Before Editing:** Line numbers below reference the clean `v1.4.0-beta` (`187ea6c`) source and will shift as you edit.
3. **NEVER Modify `vendor/PathOfBuilding-PoE2/`:** Keep `0.0000%` golden calculation parity across all 5 golden builds.
4. **Reproduce First & Write Regression Tests:** For every bug fixed in `v1.5.0`, add or extend a deterministic test that fails before the fix and passes after it—including the **5 Meta-Invariant Test Suites** in Phase E.
5. **Zero Invented Game Numbers:** Never hardcode fabricated game recipes, market prices, or boss damage numbers. Read base tags, mod weights, Distilled Emotion anoint recipes (`node.recipe`), skill requirements, and trade hashes directly from PoB 2's data tables. Where PoB 2 lacks a number (or the character's league is unknown), say so honestly in the UI.
6. **Dual Transport Parity:** Wire every new/updated Rust engine method into **both** `crates/pathtune-server/src/main.rs` and `src-tauri/src/lib.rs`, plus `ui/src/types.ts` and `ui/src/api.ts`.
7. **Preserve Soft Paper Light Default (`#e1e4e9` / `#ebedf1`) + Dark Neutral Toggle & Progressive Disclosure:** Simple player-friendly view first; raw math/diagnostics behind a click.
8. **No Silent Skips & Plain-English Release Report:** If any item cannot be reproduced or needs a design trade-off, state it explicitly. When `v1.5.0` finishes, summarize in plain English what changed and what was not tested.

---

## 2. Recommended Model Split (If Using Orchestrator)

- **Gemini Neon (`High` thinking):**
  - Owns `engine/pathtune_worker.lua` (`B01` `removeNodes`, `Jewel` `syncSpecJewelsFromSlots`, `B09` `findFirstBaseOfType` `binfo.name`, `canModSpawnOnTags`, `B06`/`B08` full deterministic support & swap scoring, `B07`/`B18` deterministic variant-clean unique & recipe-verified anoint scoring, `F01` Biggest Hit Survived ranking, `B10`/`B14` Spirit/Leech/Sustain guards, `B11`/`B12`/`B13`/`B16`/`B17`/`B21` gem/attribute/socket/crafter fixes, and `trade_suggest_slot` + `trade_generate_query`).
  - Owns Rust `crates/pathtune-engine` (`B02` XML validation + post-load `export_xml` health check & rollback in `worker.rs`, `B03` guide quality gate & placeholder removal in `guides.rs`, `B04` `"Same test conditions"` normalized compare in `compare.rs`, `B05` content-hash dirty tracking + atomic `.bak` writes + soft-delete Trash in `builds.rs`, dual-transport IPC, and the 5 Meta-Invariant Rust test suites in `lib.rs`).
- **Gemini Helium:**
  - Owns TypeScript/CSS UI (`ui/src/treeCanvas.ts` Rare jewel artwork & gem fallback, `ui/src/gearCrafter.ts` Type-to-Search Crafter + Guided Trade Filter Builder + sticky `.gear-slots-card`, `ui/src/main.ts` Assumptions strip `F04` + Floating Dynamic Telemetry Pill + content-hash `isDirty` + Class-change confirm + `B20` plain-English copy + `B23` tab scroll reset, `ui/src/compareView.ts` compare mode toggle, `ui/src/styles.css`) and Playwright E2E (`tests/verify_pathtune_live.py`).

---

## 3. Release `v1.5.0` Detailed Engineering Phases (Execute in Order: A → E)

### Phase A (`P0` Truth, Data Safety & Jewel Import — Fix First!)

#### A1. `B01` — Fix Passive Tree Refund Preview (`1`-word engine bugfix)
- **Bug:** In `engine/pathtune_worker.lua:4306` (`tree_action`, `op == "preview"`), refunding an allocated node passes `override = { remNodes = rem }`. PoB 2's `Modules/CalcSetup.lua:1119, 1150, 1904` reads **`override.removeNodes`**, so every passive refund preview reported `0` change!
- **Fix:** Change `override = { remNodes = rem }` to `override = { removeNodes = rem }`.
- **Acceptance:** For every allocated notable in a fixture build, `tree_action(preview)` matches the post-`toggle` vitals (`0` discrepancy).

#### A2. `B02` — Harden `load_xml` & `load_share_code` Against Corrupt/Broken Input
- **Bug:** Passing invalid text (`"hello"`, truncated XML, or non-PoB root tags) to `load_xml` succeeds superficially (`buildName = "~~temp~~"`), breaks `export_xml` (`Modules/Common.lua:684: bad argument #1 to 'pairs'`), poisons `active_xml`, and leaves subsequent clean loads drifting until worker restart.
- **Fix in `crates/pathtune-engine/src/worker.rs` (and `engine/pathtune_worker.lua:2668`):**
  1. Before sending `load_xml` to Lua, validate in Rust that the trimmed XML parses cleanly (well-formed tags, contains `<PathOfBuilding2` or `<PathOfBuilding` root and `<Build` + `</PathOfBuilding`). Reject malformed input immediately with a plain-English error (`"This file or code is not a valid Path of Building 2 build."`) without touching the worker!
  2. Inside `call_worker_load` for `load_xml`: after `send_raw("load_xml", ...)` succeeds, immediately run a verification `send_raw("export_xml", {})` **before** updating `st.active_xml` or `st.last_snapshot`.
  3. If `load_xml` or the post-load `export_xml` health check fails, kill & respawn the worker, reload the previous `st.active_xml` (if any), and return a clean user-facing error (stripping raw Lua stack traces).

#### A3. `B03` — Remove Placeholder Test Builds from Meta Guides & Enforce Guide Quality Gate
- **Bug:** All 6 entries in `guides/catalog.json` (`guides/archetypes/*.xml`) are minimal 0–24 passive engine test fixtures with unmet attributes and starter skills, yet displayed `"✓ Patch Verified"`.
- **Fix in `guides/catalog.json`, `crates/pathtune-engine/src/guides.rs`, and `ui/src/guidesModal.ts`:**
  1. Clear the 6 placeholder test builds from `guides/catalog.json` (`[]`; keep `engine/golden_builds/*.xml` strictly for automated parity tests).
  2. Implement `pub fn validate_guide_xml(xml: &str, expected_skill: &str, latest_tree_version: &str) -> Result<(), String>` in `guides.rs`: require `tree_version == latest_tree_version`, sensible passive allocation for level (`>= 50` passives when `level >= 70`, or `>= level / 2`), `ascendClassName != "None"` at `level >= 40`, at least 6 equipped gear `<Slot` entries, and an active `<Gem` matching `expected_skill`. Filter out any catalog guide failing `validate_guide_xml` (add a unit test asserting all 6 old `guides/archetypes/*.xml` files fail this gate!).
  3. Change badge wording from `"✓ Patch Verified"` to `"Tree version matches"` (`1_0`).
  4. When `guides` is empty, render an honest, helpful empty state in `guidesModal.ts` inviting the user to **paste any creator's `pobb.in` or `maxroll.gg` guide URL** to pin and compare it live.

#### A4. `B04` — Like-for-Like Build Compare (`"Same test conditions"` vs `"As saved"`) & Normalized Gear Diff
- **Bug:** `crates/pathtune-engine/src/compare.rs` compared raw snapshots with different active skills (`Eviscerate` vs `Cyclone`) and different config toggles (`Rage`, `Moving`, `Leeching`), reporting `"65.5% less Combined DPS"` for an improved copy, and compared raw item text strings (`"15 gear slots differ"` on identical items with different item IDs).
- **Fix in `crates/pathtune-engine/src/compare.rs`, `pathtune-server`, `src-tauri`, and `ui/src/compareView.ts`:**
  1. Add `mode: "normalized" | "as_saved"` (default **`"normalized"` — `"Same test conditions"`**). Keep the raw reference XML in `CompareManager` so switching modes re-evaluates cleanly, and show a clear loading state over old results while comparing (`B23`).
  2. In `"normalized"` mode, on the isolated `ref_engine` copy: match `mine`'s `weaponSet`, `enemyIsBoss`, and shared `config.options` values, and select the skill group on `ref_engine` whose active gem name matches `mine`'s active main skill! If `mine`'s active main skill does **not** exist in the reference build, state `"Main skills differ (<Skill A> vs <Skill B>) — DPS is not directly comparable"` and omit the misleading `% DPS` headline verdict!
  3. Normalize item comparison per slot by `(name, baseName, rarity, quality, sockets, usedRunes, implicitMods, explicitMods)` ignoring `itemId` / `Unique ID:` / whitespace, and summarize concrete slot changes (e.g., `"Amulet: anoint added"`, `"Ring 1: different item"`).
  4. Surface active assumption differences (`F04`) prominently at the top of Compare.

#### A5. `B05` — Content-Hash `"Saved"` State, Overwrite Prompt, Atomic `.bak` Save & Soft-Delete Trash
- **Bug:** `bootstrap()` in `ui/src/main.ts:3982` matched `activeSavedPath` by build **name** alone without comparing XML; `Undo`/`Redo` never updated `isDirty`; saving overwrote same-named files without confirmation; `save_build_to` used non-atomic `fs::write`; deleting permanently erased the file.
- **Fix in `crates/pathtune-engine/src/builds.rs`, `worker.rs`, and `ui/src/main.ts`:**
  1. Add a normalized XML content hash (`sha1` or `fnv64` over `<PathOfBuilding2>` stripping volatile `<PlayerStat` lines if needed, or exact `export_xml` normalized string) returned in `HealthStatus` / `BuildSnapshot` (`xmlHash`) and stored alongside each saved build (`savedXmlHash`). `isDirty` is simply `currentXmlHash !== lastSavedOrLoadedXmlHash`—automatically accurate across edits, Undo, Redo, and startup!
  2. At startup, only mark `activeSavedPath` as `"Saved"` (`isDirty = false`) if the loaded build's XML hash matches the file on disk; also refresh `libraryList()` at startup so `My Builds (N)` count is accurate immediately (`B23`).
  3. Before saving over an existing `relPath` that is **not** the currently open `activeSavedPath`, prompt the user for confirmation.
  4. In `save_build_to` (`builds.rs`): if the target file exists, copy it to `<name>.xml.bak`, write new contents to `<name>.xml.tmp`, `sync_all()`, and atomically `fs::rename` over `<name>.xml`.
  5. In `delete_build_from` (`builds.rs`): move deleted `.xml` files into `<builds_dir>/.trash/<timestamp>_<filename>` (or OS Recycle Bin) instead of permanent `fs::remove_file`, and mention `"Moved to builds/.trash"` in the toast.

#### A6. `B17` — Prevent Unintended Skill Group Shift, Class-Wipe Without Prompt & Gem Re-Enable
- **Fixes:**
  1. **`engine/pathtune_worker.lua` (`skill_action`, `op == "delete_group"`, ~line 3054):** When `idx < num(build.mainSocketGroup)`, decrement `build.mainSocketGroup = math.max(1, num(build.mainSocketGroup) - 1)` (matching `reorder_group`) so deleting an earlier skill never shifts the active Main Skill!
  2. **`engine/pathtune_worker.lua` (`skill_action`, `op == "replace_gem"`):** Preserve the replaced gem's previous `enabled` boolean instead of forcing `enabled = true`.
  3. **`ui/src/main.ts` (`#char-class-select` change handler):** When `s.meta.pointsUsed > 0`, show a confirmation modal (`"Changing class from <Old> to <New> will reset all <N> allocated passive points. Continue?"`) and revert the `<select>` if canceled.

#### A7. CRITICAL USER BUGFIX — PoE 2 Character Jewel Import & Passive Tree Canvas Rendering
- **Root Causes:**
  1. `GameVersions.lua:13-15` sets `defaultTreeVersion = "0_1"` and `latestTreeVersion = "1_0"`. In `pathtune_worker.lua:2746-2753`, `ImportPassiveTreeAndJewels` imports `charData.jewels` **first** (setting `spec.jewels[nodeId]` on `"0_1"`), and 35 lines later calls `spec:ImportFromNodeList(..., "1_0")`, which runs `self:Init("1_0")` and resets **`self.jewels = {}`**!
  2. In `ui/src/treeCanvas.ts:1068`, `const jKey = jw.title || jw.baseName || ""` tried random Rare jewel titles (`"Sol Scar"`) instead of `"Ruby"` / `"Emerald"` (`jw.baseName`), drawing nothing inside socketed Rare jewel frames!
- **Fixes:**
  1. In `pathtune_worker.lua` (`load_json` & `merge_character_json`): merge any `inventoryId == "PassiveJewels"` items from `charData.equipment` / `inventory` / `passives.jewels` into `charData.jewels`; initialize `if build.spec.treeVersion ~= latestTreeVersion then build.spec:Init(latestTreeVersion) end` **before** `ImportPassiveTreeAndJewels`; and run `syncSpecJewelsFromSlots()` (copying `slot.selItemId` ↔ `build.spec.jewels[slot.nodeId]`, `UpdateSockets()`, `BuildClusterJewelGraphs()`) after both `ImportPassiveTreeAndJewels` and `ImportItemsAndSkills`. Support `n.containJewelSocket == true` alongside `n.type == "Socket"` in `extractTreeStatic`, `extractTree`, and `extractSnapshot`.
  2. In `ui/src/treeCanvas.ts` & `ui/src/main.ts`: try `[jw.title, jw.baseName, jw.baseName?.replace(/^Time-Lost\s+/i, "")]` in `drawIconSprite`, always render a crisp colored faceted-gem diamond + socket glow (`Ruby` `#e04848`, `Emerald` `#2ec47a`, `Sapphire` `#3b9eff`, `Diamond` `#a8d8ff`, Unique `#e08b44`) when `jw.itemId > 0`, and display socketed jewel name + modifiers in the Passive Tree hover tooltip!

---

### Phase B (`P1` Trusted Full-Scan Rankings, Variant-Clean Uniques & Biggest-Hit Ranking)

#### B1. `B06` + `B08` + `B11` + `B12` + `F05` — Full Deterministic Support & Swap Ranking + Clean Gem Picker
- **`list_gems_ranked` & `coach_analyze` (`engine/pathtune_worker.lua`):**
  - **Active Skill Picker (`B12`):** Exclude hidden, monster, and item-triggered skills (`g.hidden`, `ge.hidden`, `ge.fromItem`, or `g.id:find("Unique")` / `g.id:find("Triggered")` when not a normal player gem; deduplicate by display name + weapon requirement so `"Spark"` appears once!). Filter by compatible weapon/class by default with a `"Show all skills"` toggle (`ui/src/skillsView.ts`).
  - **Smart Default Gem Level (`B11`):** In `newGemInstance`, compute the highest gem level `lvl` (`1..maxLvl`) whose `ge.levels[lvl].levelRequirement <= build.characterLevel` (and attribute requirements when met, falling back to character-level cap), instead of hardcoding level `18`!
  - **Full Support Evaluation (`B06` + `F05`):** Score **every** compatible support gem (`calcLib.canGrantedEffectSupportActiveSkill`), sorted deterministically by `g.id` before evaluation, and cache the full result in Rust `CalcCache` keyed by `(build_rev, groupIndex, sortStat, swapTarget)`. Return `{ checkedCount = totalCompatible, totalCompatible = totalCompatible, gems = ... }` and render **`"Checked 305 of 305 compatible supports"`** in `skillsView.ts` (`F05`).
  - **Swap-Aware Scoring & Socket Limit (`B08`):** Count existing gems in `grp.gemList` (PoE 2 max = 1 active + up to 5 supports = 6 gems total). When support sockets are full (`>= 5` supports) or the user clicked **Replace** on a specific support index: evaluate each candidate **replacing** the target support (or, when browsing with full sockets, test replacing the weakest currently equipped support in `grp.gemList` and report `replaceGemName`, `replaceGemIndex`, and exact net `dpsPct` / `dpsDiff`: `"Replace Rageforged II → Zerphi's Infamy (+55.4%)"`)! Prevent adding a 7th+ gem past the 6-gem group limit.

#### B2. `B07` + `B18` + `F05` — Deterministic Full-Scan Uniques (Current Variant Only) & Recipe-Verified Anoints
- **`search_uniques_ranked` (`engine/pathtune_worker.lua:3400-3520`):**
  - Collect templates in deterministic sorted order (`table.sort` on category keys and template index — **never** cut off in raw `pairs()` order!).
  - **Fix `B18` Duplicate Variant Lines:** Pass `"Rarity: UNIQUE\n" .. rawTemplate` directly to `new("Item"):Item(...)` so PoB 2 parses `Variant:` headers and sets `parsed.variant = parsed.variantList and #parsed.variantList or nil` (latest/current version by default; accept optional `params.variant` index and export `variants: string[]` + `selectedVariant: number`). In `itemSummary`, skip any modLine where `ml.variantList and parsed.variant and not ml.variantList[parsed.variant]`, and apply `rollPct` via `parsed.range = rollPct / 100; parsed:BuildAndParseRaw()`.
  - Filter out weapon classes incompatible with the active main skill by default when `slotName == "Any"` or `"Weapon 1"` (with a `"Show all weapon types"` checkbox in UI), evaluate **all** matching uniques for the selected slot/type (caching by `build_rev + slotFilter + rollPct + sortStat`), support ranking by `CombinedDPS`, `TotalEHP`, or `BiggestHit` (`F01`), and display **`"Checked N of N matching uniques"`** (`F05`).
- **Recipe-Verified Full Anoint Ranking (`crafter_catalog` / `rank_anoints`):**
  - Filter notables strictly by `type(n.recipe) == "table" and #n.recipe >= 1` (`NotableDBControl.lua:19-21` — **never** suggest un-anointable notables like *Comradery*!), export `recipe = n.recipe` (Distilled Emotions list), evaluate **all** anointable unallocated notables when `rankAnoints == true` (cached per `build_rev + sortStat`), allow sorting by `DPS`, `eHP`, or `BiggestHit` (`F01`), and display **`"Checked N of N anointable notables"`** (`F05`).

#### B3. `F01` + `B13` + `B14` — Rank by "Biggest Hit Survived", Smart Travel Attributes & Sustain-Aware Weakest Slot
- **`F01` ("Biggest Hit Survived" Ranking):**
  - Support `stat` values `"CombinedDPS"`, `"TotalEHP"`, `"Life"`, `"PhysicalMaximumHitTaken"`, `"FireMaximumHitTaken"`, `"ColdMaximumHitTaken"`, `"LightningMaximumHitTaken"`, `"ChaosMaximumHitTaken"`, and `"LowestMaxHit"` (`math.min` across Physical, Fire, Cold, Lightning, Chaos max hits) in `tree_action(power_report)` (returning an explicit `error("Unsupported power_report stat: " .. stat)` on unknown stat names instead of silent DPS fallback per `B20`!), `search_uniques_ranked`, and `rank_anoints`. Expose `"Biggest Phys Hit"` and `"Weakest Max Hit"` in the Passive Tree Heatmap selector, Unique DB sort dropdown, and Anoint ranker!
- **`B13` (Smart Travel Attribute Auto-Selection):**
  - When allocating a path (`tree_action`, `op == "toggle"`) that crosses unchosen attribute travel nodes, inspect `mainOutput` for unmet `ReqStr > Str`, `ReqDex > Dex`, `ReqInt > Int` deficits first (picking the attribute with the largest deficit; if all requirements are met, pick the active Main Skill's highest attribute requirement, else class primary attribute) via `spec:GetAttributeIndexForNodeId` + `spec:SwitchAttributeNode` instead of always defaulting to Strength!
- **`B14` (Sustain- & Requirement-Aware `computeWeakestSlots` and Coach Mana Check):**
  - In `computeWeakestSlots()`, when simulating removing an equipped item, also check deltas on `ManaLeechGainRate`, `ManaRegenRecovery` vs `ManaPerSecondCost`, `LifeLeechGainRate`, `SpiritUnreserved < 0`, unlocked elemental resistances dropping below cap, unmet `ReqStr`/`ReqDex`/`ReqInt`, and `MovementSpeedMod` on Boots. Tag critical utility (`sustainWarning = "Supplies all your Mana Leech (30.9/s)"`, `"Keeps Spirit positive"`, `"Required for attribute cap"`) and exclude or demote sustain-critical slots so PathTune never tells the player to replace the ring keeping their skill castable! Update `coach_analyze` mana sustain check to compare `ManaPerSecondCost` against `ManaRegenRecovery + ManaLeechGainRate`.

---

### Phase C (Base-Aware Searchable Item Crafter, Build/Meta Guided Trade Filter Builder & Verdict Guard)

#### C1. `B21` + `B16` — Base-Filtered, Type-to-Search Visual Item Crafter (Full-Page & Inline)
- **Accurate Rune Socket Counter (`B16` — `countItemSocketsAndRunes(it)`):**
  - Read `sockCount = num(it.itemSocketCount) > 0 and num(it.itemSocketCount) or ((type(it.sockets) == "table" and #it.sockets) or 0)`.
  - Count `usedRunes` from `it.runes` (`r ~= "" and r ~= "None"` — correctly handling **2 identical runes = `2/2`** and **`Rune: None` = empty**!), falling back when `#it.runes == 0` to counting `it.runeModLines` lines not starting with `"Bonded:"`, clamped to `sockCount`.
- **Shared Base-Tag Spawn Engine (`canModSpawnOnTags(mod, tagTables)`):**
  - Build `baseTags` from `baseInfo.tags` (excluding `"demigods"`, `"not_for_sale"`, `_basetype`, keeping `"default"`). Walk `i, key in ipairs(mod.weightKey)`: first matching tag with `weightVal[i] > 0` returns `true`; `weightVal[i] <= 0` breaks (`false`).
- **`crafter_catalog` & `crafter_build_item` (`engine/pathtune_worker.lua`):**
  - Filter `data.itemMods[poolName]` (`m.source == nil`, `num(m.level) <= itemLevel`, `canModSpawnOnTags(m, { selectedBaseTags })`), **removing the 90-group cap** so every valid group (including `MovementVelocity`, `Strength`, and `StunThreshold` on `Tasalian Greaves`, and `% Physical Damage` / `Flat Physical` on `Greatsword`) appears, and **zero** impossible mods (`Spell Skills`, `Minion Skills`, `Runic Ward`, etc. on `Greatsword`) appear!
  - Export full tier ladders per `mod.group` (`tiers: [{ id, tier, level, affix, line, preview }]`) + `metaTier` (`"core"` | `"popular"` | `""`) + `selectedBase` intrinsic stats (`weaponStats`, `armourStats`, `socketLimit`, `reqLevel`, `reqStr/Dex/Int`) + base-filtered `corruptions` and all slot-valid `runes` (sorted deterministically, no 50-rune truncation!).
  - Validate crafted items in `crafter_build_item` unless `params.allowFantasy == true`: enforce `<= 3` prefixes, `<= 3` suffixes, at most `1` mod per `mod.group`, `sockets <= base.socketLimit`, and base-valid mod lines! Provide an explicit, clearly badged `"Allow Fantasy / Theorycraft Mods"` switch (OFF by default) for players who intentionally want to test impossible items.
- **Type-to-Search + Scroll-and-Click Crafter UI (`ui/src/gearCrafter.ts`):**
  - Auto-load and re-filter whenever Item Type, Base Item, or Item Level (`#craft-ilvl`) changes (removing the manual `Load Bases` button and pruning incompatible selected affixes on base change).
  - Replace blind `<select>` dropdowns with `<input type="search">` filter boxes (`#craft-prefix-search` / `#craft-suffix-search` + inline equivalents) above scrollable click-to-add lists showing roll ranges, `★ Meta` badges, `T1 · iLvl 82` tags, and per-pill Tier `<select>` (`T1`/`T2`/`T3`) + live 3-column Verdict preview!

#### C2. `B09` + User Request — Build-Aware & Meta-Guided PoE 2 Trade Filter Builder
- **Fix `findFirstBaseOfType` (`B09` — `pathtune_worker.lua:2151`):**
  - `data.itemBases` is keyed by `"Metadata/Items/..."`! Return **`binfo.name`** (NOT `bname`!) and use `data.getItemBase(ln)` in `parseOrWrapItemText:2254` so empty weapon slots (e.g. a fresh Spark Sorceress) resolve `"Withered Wand"` / `"Attuned Wand"` cleanly and produce non-empty caster weapon trade filters!
- **League Honesty (`B09`):** If `lastImportedLeague == ""` and the user has not confirmed a league in `#trade-league`, prompt/highlight `"Confirm your PoE 2 League"` in the Trade bar rather than silently pretending their character is in `"Standard"`.
- **`detectBuildArchetype` + `trade_suggest_slot` + Upgraded `trade_generate_query`:**
  - Build candidate explicit stats strictly from `data.itemMods.Item` spawnable across bases in the target slot (`canModSpawnOnTags`), covering slot-specific mods like `+Level of all Melee Skills` on Gloves/Amulets and `Armour applies to Elemental Damage` on Armour while **100% excluding** impossible mods (`Attack Speed` on Body Armour / Helmet / Boots / Rings / Amulets / Belt). For Charm/Flask slots where weighted rare stat search doesn't apply, display a clear message guiding to base/unique search.
  - **"What Makes It Stronger Than Currently Equipped" + Meta Tags:**
    - Auto-set **`Min Weapon DPS ≥ ceil(equippedWeaponDps * 1.05)`** (`+5%` Beat-Equipped floor, editable checkbox) and **`Max Req Lv ≤ charLevel`**.
    - Show **`On Current: X`** vs **`Missing Upgrade Lane (+Y% DPS)`** and **`★ Meta Core`** / **`Meta`** archetype tags on clickable **`Weight` / `Require (Min)` / `Off`** Prefix & Suffix chips (retaining core meta utility like `Movement Speed` on Boots).
    - Include **`Keep Resistances Capped`** and **`Keep Free Spirit ≥ 0`** toggleable guard filters + Base Type & Min iLvl (`Any · 75+ · 79+ · 82+`) pills + **`App-Weighted + Floors`** vs **`My Selected Filters Only`** mode switch!

#### C3. `B10` — Red Spirit / Requirement / Mana Verdict Guard (Never Call a Broken Setup `"Upgrade"`)
- In `buildSlotComparisonMeta` (`pathtune_worker.lua:2395`) and `renderVerdictPanel` (`ui/src/gearCrafter.ts:550`):
  - Check `newSpirit = num(newOut.SpiritUnreserved)`: if `newSpirit < 0`, push a red `reqWarnings` alert: **`string.format("Spirit would be %d short (%d / %d) — one or more Spirit buffs would turn off", math.abs(math.floor(newSpirit)), math.floor(newSpirit), math.floor(num(newOut.Spirit)))`**.
  - Also warn if `ManaPerSecondCost > (ManaRegenRecovery + ManaLeechGainRate) * 1.25` when the previous item sustained mana!
  - In `renderVerdictPanel`: whenever `reqWarnings.length > 0` (negative Spirit, unmet Level/STR/DEX/INT, or broken collateral requirement) or an unlocked elemental resistance becomes uncapped, **never** set `verdictTone = "upgrade"` or say `"Worth Buying / Equipping"`—classify it as `"tradeoff"` (`"Upgrade Stats, But Breaks Spirit / Requirements"`), showing the red warning banner right beside the headline!

---

### Phase D (Visible Assumptions Strip, Plain-Player Copy & Scroll UX)

1. **`B19` + `F04` — Visible Clickable `"Assumes:"` Strip Under Top Vitals (& in Compare):**
   - Beneath `.ledger` in `ui/src/main.ts`, render a compact interactive strip:
     `Assumes: Pinnacle Boss · Rage 0 · 10 Leviathan Scales · Stationary` (reading active `enemyIsBoss` and relevant `config.options`). Clicking any chip opens Smart Config focused on that control (or toggles it inline). If the build's items/skills grant or scale with an unset mechanic (e.g. `Rage` on gear/tree while `Multiplier:Rage == 0`), show a subtle amber hint chip: `"Your build can gain Rage (currently set to 0)"`.
2. **`B20` + `B22` + `B23` — Plain-Player Wording, Counts & Tab Scroll Reset:**
   - Display passive points as **`"120 / 124 passives (4 to spend)"`** (and warn if `pointsUsed > level + 23` for the character's level!).
   - Fix Lua empty-string truthiness on socket group labels (`(grp.label and grp.label ~= "") and grp.label or grp.displayName or ("Skill #" .. gi)`) so `"Atalui's Bloodletting (in )"` never occurs.
   - Replace `"PoB 2 · 0.00% Verified"` in the left rail with **`"Matches Path of Building"`**.
   - Remove all developer jargon (`GetMiscCalculator()`, `removed-slot simulation`, `Raw PoB 2 Output Telemetry`, `MAINOUTPUT KEY`, `varControls`, `Worker PID`, `commit cce19dd`, raw Lua file paths/stack traces) from player-facing tabs—keep technical diagnostics strictly inside the Engine Diagnostics modal (`#dlg-engine-proof`), and sanitize Lua errors into plain sentences (`B22`).
   - Fix `tree_action(power_report)` `emptyReason` when `baseVal <= 0` to `"Choose a damaging Main Skill first"` (`B20`).
   - When pasting bare stat lines in the global `Check Item` modal with `"Auto-detect"` selected, require/ask the user to pick the target slot instead of silently assuming `Helmet`; and when pasting a `Jewel`, list allocated `Jewel <nodeId>` sockets in the slot selector (`B22`).
   - Note `"Uploads build publicly to pobb.in"` beside `Create pobb.in Link`, and reset `window.scrollTo(0, 0)` whenever switching primary tabs (`!preserveScroll` in `main.ts`, `B23`).
3. **Scroll-Persistent Floating "Dynamic Telemetry Pill", Negative Spirit Alert, Sticky `Equipped Slots` & `600px` Side-by-Side Width:**
   - Style negative `SpiritUnreserved < 0` (e.g. `-27 / 100`) in `.text-neg` in both the Top Vitals Ledger and Floating Telemetry Pill.
   - Add `#top-vitals-sentinel` + zero-layout-shift `#floating-vitals-hud` (`IntersectionObserver` toggling `.is-visible` without re-rendering on scroll, `@starting-style`, `prefers-reduced-motion`, focusout safety) showing live **`DPS · eHP · Resists · Spirit`**, live **`+/-` edit delta badges**, **`↶ Undo`**, and **`↑ Top`**.
   - Make `.gear-slots-card` `position: sticky; top: 56px; max-height: calc(100dvh - 72px); overflow-y: auto` on `@media (min-width: 1100px)`, and lower `.slot-workspace-card`'s `@container` stack threshold from `760px` to `600px`.

---

### Phase E (The 5 Meta-Invariant Test Suites, 5 Verification Gates & `v1.5.0` Windows Installer Release)

1. **Bump Version to `1.5.0`** across `Cargo.toml`, `src-tauri/tauri.conf.json`, `ui/package.json`, `engine/pathtune_worker.lua` (`ping`), `ui/src/main.ts` (`v1.5`), and `.github/workflows/build-windows.yml` (`v1.5.0-beta` / `PathTune_1.5.0_x64-setup.exe`).
2. **Implement All 5 Meta-Invariant Test Suites + Feature Regression Tests in `crates/pathtune-engine/src/lib.rs`:**
   - **Suite 1 (`test_invariant_promise_equals_result`):** Verify preview delta == actual applied delta for (a) allocating a passive notable, (b) **refunding** an allocated passive notable (`B01`), (c) equipping a previewed item, (d) adding/swapping a support gem (`B08`), and (e) anointing an amulet.
   - **Suite 2 (`test_invariant_full_scan_equals_ranked_list`):** Verify top-10 ranked supports (`B06`), uniques (`B07`/`B18`), and recipe-valid anoints (`B07`) match an exhaustive scan, with `0` non-recipe anoints and `0` duplicate legacy unique lines.
   - **Suite 3 (`test_invariant_deterministic_across_restarts`):** Spawn two independent `EngineSupervisor` instances and assert identical ranked lists for uniques, supports, crafter catalog, and trade suggestions.
   - **Suite 4 (`test_invariant_bad_xml_harmless`):** Feed `"hello"`, truncated XML, wrong-root XML, and `""` to `load_xml` / `load_share_code` (`B02`); assert each returns a clean error and the pre-existing build's vitals, `export_xml`, and undo stack remain 100% intact.
   - **Suite 5 (`test_invariant_compare_self_normalized`):** Compare a build against a copy of itself saved with a different selected main skill & config under `"normalized"` mode (`B04`); assert `0.0%` DPS diff and `0` gear diffs, and assert all 6 old `guides/archetypes/*.xml` fail `validate_guide_xml` (`B03`).
   - **Feature Tests:** `test_character_json_imports_passive_tree_jewels` (Workstream 0), `test_crafter_catalog_filters_by_chosen_base` (`Greatsword` & `Tasalian Greaves`, `B21` + `B16`), `test_guided_trade_slot_valid_affixes_meta_and_weapon_dps_floor` (`B09` empty Sorceress Wand + Body Armour zero Attack Speed + Sword `+5%` DPS floor), and `test_negative_spirit_verdict_warning` (`B10`).
3. **Expand Playwright E2E (`tests/verify_pathtune_live.py`):**
   - Assert **zero** banned developer jargon strings (`GetMiscCalculator`, `MAINOUTPUT KEY`, `varControls`, `Worker PID`, `0.00% Verified`) appear in visible page text outside Diagnostics (`B20`).
   - Verify Passive Tree socketed jewel rendering & hover tooltip, searchable base-filtered Crafter (`Greatsword` & `Boots` Movement Speed), Guided Trade Filter Builder (`★ Meta`, Weapon DPS floor, `"My Selected Filters Only"`), Assumptions strip (`F04`), tab scroll-to-top reset (`B23`), sticky `.gear-slots-card`, side-by-side `.slot-compare-grid`, and scroll-triggered `#floating-vitals-hud` with live delta + Undo. Inspect screenshots via `view_file`.
4. **Run All 5 Gates, Push & Publish `PathTune_1.5.0_x64-setup.exe`:**
   - Gate 1: `test -z "$(git -C vendor/PathOfBuilding-PoE2 status --porcelain)"`
   - Gate 2: `python3 scripts/stage_bundle.py && cargo test -p pathtune-engine -- --test-threads=1 && cargo check --workspace && cargo check --manifest-path src-tauri/Cargo.toml`
   - Gate 3: `npm --prefix ui run build && cargo build --release -p pathtune-server`
   - Gate 4: `python3 engine/golden_builds/verify_golden_diff.py --server http://127.0.0.1:1420` (`5/5 — MAX DIFF: 0.0000%`)
   - Gate 5: `python3 tests/verify_pathtune_live.py` (`0` console/page errors)
   - Push to `origin/main`, monitor `build-windows.yml` to green, verify `HTTP 206` range download on `PathTune_1.5.0_x64-setup.exe`, update `PathTune Windows Installer.url.json`, and deliver a plain-English summary of what changed and what was not tested (Rule #9).

---

## 4. Staged Follow-Up Releases (Do NOT Start Until `v1.5.0` Is Shipped & Verified)

| Release | Theme | Scope (`docs/CLAUDE_V1_4_AUDIT.md`) |
|---|---|---|
| **`v1.6.0`** | *"Why Do I Die to Bosses, and What Do I Buy?"* | **`F02`** Dedicated `"Why Do I Die to Bosses?"` page (weakest max-hit breakdown, plain-English cause, chaos/stun/mana/recovery risks, top 3 cross-domain fixes across tree/gear/runes/anoint, plus user-entered hit-size tester with zero made-up boss damage); **`F03`** Budget Upgrade Planner (free fixes first → runes/anoints → price-capped trade searches without breaking Spirit/resists/mana); **`B15`** Whole-word `ask.rs` overhaul covering dying, bosses, damage, budget, mana, and Weapon Set III. |
| **`v1.7.0`** | *"One-Click Optimization & Safe Experiments"* | **`F06`** Self-explaining `"Undo: equipped The Leviathan"` + 10-step history list; **`F07`** 1- & 2-gem Support Swap Optimizer; **`F08`** `"Spend My Points"` connected multi-node tree planner (add + legal dependent refunds); **`F11`** `"Try Changes"` multi-edit sandbox (`Apply all` / `Save as copy` / `Discard`); **`B23`** Common Party buff checkboxes + zoomed-out tree label de-overlap. |
| **`v2.0.0`** | *"Start a New Build From Nothing"* | **`F09`** 8-step Guided New Build Wizard (playstyle → class/ascendancy → main skill → full-scored supports → tree goal → slot targets → stages → export); **`F10`** Auto-generated Leveling Stages + `level_interval` & rune/order notes in `.build` planner export; curated full endgame guides passing `validate_guide_xml`. |
