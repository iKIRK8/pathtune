# Gemini Neon Production Handoff Blueprint (`v0.2.1` → `v1.0`)

This document is the authoritative engineering specification for **Gemini Neon** (running solo or as Planner in **Orchestrator** with **Gemini Helium** executors) to take **PathTune** from its **Phase 1 (`v0.2.0-alpha` + local polish `44fd408`)** baseline to **100% Path of Building 2 feature parity** with progressive-disclosure UX.

> **Current Baseline on Disk (`main`):**
> - **Phase 1 Foundation (`6f22c17`, shipped as `v0.2.0-alpha`) + UI Polish (`44fd408`, committed locally, ready to push):**
>   - `get_tree_static` + 5,459-node PoE 2 Passive Tree canvas with 2,054 wheel rings, exact curved orbital arcs, camera pan/zoom persistence, Weapon Set I/II split allocation (`allocMode`), `+5 STR/DEX/INT` & Campaign Bonuses popovers, and **Best Upgrades Heatmap** (DPS / eHP / Life).
>   - `crates/pathtune-engine/src/builds.rs` (*My Builds* `.xml` library with folders, WebView2-safe inline Save/New/Folder/Delete forms, automatic classic PoB 2 `Builds` detection + 1-click **Safe Copy Import**, and **Custom Folder** setting).
>   - Inline Level/Class/Ascendancy editors, top-bar **Stage / Loadout** switcher, and global `Ctrl+Z` / `Ctrl+Y` Undo/Redo (`8/8` Rust tests + `5/5` Golden Builds at `0.0000%` drift + Playwright E2E passing).
> - **Immediate Next Tasks for Gemini Neon:**
>   1. **Phase 1 Final Polish (`v0.2.1`):** Reset `treeCamera`/`treePowerReport`/`ensureTreeStatic()` inside `btn-do-import` (`ui/src/main.ts`); clear `undo_stack`/`redo_stack` in `worker.rs` when opening a *different* build file (`load_golden`, `library_open`, `new_blank_build`, external import); wire inline Rename in `dlg-library` + *"Manage Stages…"* set CRUD; and add the `TreeData/1_0/*.dds.zst` → WebP sprite atlas pipeline so nodes render authentic PoE 2 skill icons.
>   2. **Execute Phases 2 → 4 below** (DPS-ranked Support Gem picker + Unique DB + Visual Rare Crafter → Side-by-Side Build Compare + Full `Calcs` Source Breakdown → Weighted PoE 2 Trade Upgrade Finder + 1-Click `pobb.in` Share + Rich Guide Notes & Party Drawer) and push updated Windows installer releases.

Read [POB2_FEATURE_PARITY_MATRIX.md](POB2_FEATURE_PARITY_MATRIX.md) alongside this blueprint for the complete ~95-item checkbox checklist and locked product decisions.

---

## 1. Non-Negotiable Architecture & Design Invariants

1. **Unmodified PoB 2 Engine (`0.0000%` Drift):**
   - **NEVER edit any file inside `vendor/PathOfBuilding-PoE2/`** (pinned at commit `cce19dded62c037ef570ebbcb7080dc18adb83cb`).
   - Note: `vendor/PathOfBuilding-PoE2/` is gitignored. On a fresh clone, fetch it with:
     ```bash
     mkdir -p vendor/PathOfBuilding-PoE2
     git init vendor/PathOfBuilding-PoE2
     git -C vendor/PathOfBuilding-PoE2 remote add origin https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2.git
     git -C vendor/PathOfBuilding-PoE2 fetch --depth 1 origin cce19dded62c037ef570ebbcb7080dc18adb83cb
     git -C vendor/PathOfBuilding-PoE2 checkout FETCH_HEAD
     ```
   - Pinned LuaJIT 2.1 commit: `2460b3ff93a1c955de3d62cfc825de7d68dc272e` (required for PoB 2 1.0 syntax).
   - Every milestone **must pass** `python3 engine/golden_builds/verify_golden_diff.py --server http://127.0.0.1:1420` with **`5/5 GOLDEN BUILDS PASSED — MAX DIFF: 0.0000%`**.
2. **Calm Workbench Visual Identity (Soft Paper Light Default + Dark Neutral Toggle):**
   - Keep **Soft Paper Light** as the default theme (`--bg-canvas: #e1e4e9`, `--bg-surface: #ebedf1`, `--text-primary: #21252e` — never harsh `#ffffff` pure white) with the 1-click **Dark Neutral** toggle (`#111317` / `#171a20`).
   - Follow **3-Layer Progressive Disclosure**:
     - *Layer 1 (Always Visible):* Clean human-readable workbench, visual in-game Passive Tree, *My Builds* library, top-bar Loadout Stage Switcher, 4-chunk vitals bar.
     - *Layer 2 (Contextual):* Skill Parts/Stages, Minion pickers, `+5 Str/Dex/Int` node choosers, Quest Reward variants, and Jewel radii appear **only when relevant**.
     - *Layer 3 (1-Click Drawers):* Step-by-step Item Crafter + Raw Text tab, full `Calcs` `Base × Inc × More` source tables, Side-by-Side Build Compare, Weighted Trade Finder, Party/Co-op drawer.
3. **Dual Transport Parity (HTTP Dev Server + Tauri v2 Native IPC):**
   - Every new engine method in `crates/pathtune-engine` must be wired into **both** `crates/pathtune-server/src/main.rs` (Axum HTTP routes for Playwright E2E + live preview) and `src-tauri/src/lib.rs` (`#[tauri::command]` for the standalone Windows `.exe` installer), with matching wrappers in `ui/src/api.ts`.

---

## 2. Recommended Model Orchestration (Neon + Helium)

If using **Gemini Neon** directly, execute Phases 1 → 4 sequentially with full test verification after each phase. If using **Orchestrator** or subagents:
- **Gemini Neon (`High` thinking):** Owns `engine/pathtune_worker.lua` RPC contracts against PoB 2 internals (`PassiveTree.lua`, `PassiveTreeView.lua`, `Build.lua`, `SkillsTab.lua`, `ItemsTab.lua`, `CalcsTab.lua`, `CompareTab.lua`, `TradeQueryGenerator.lua`), Rust `pathtune-engine` state/caching/storage architecture, and final `0.0000%` parity + UX review.
- **Gemini Helium:** Ideal fast executor for parallel UI components (`treeCanvas.ts` WebGL2/Canvas2D sprite renderer, Crafter drawer UI, `Calcs` breakdown tables, Playwright E2E test expansions in `tests/verify_pathtune_live.py`, and DDS-to-WebP asset conversion scripts).

---

## 3. Phase-by-Phase Production Implementation Spec

### Phase 1 (`v0.2.0`): True In-Game Passive Tree Replica + Local Build Library + Multi-Stage Loadouts + Undo/Redo

#### 1A. Full ~4,000-Node In-Game Passive Tree & Sprite Pipeline
- **Problem in `v0.1.1`:** `engine/pathtune_worker.lua` (`extractTree`, lines 365–478) truncates the tree to 2 hops (`MAX_NODES = 520`), and `scripts/stage_bundle.py` (line 101) strips all `TreeData` textures. Meanwhile, `vendor/PathOfBuilding-PoE2/src/TreeData/1_0/` (and `0_1`–`0_5`) stores `tree.json`/`tree.lua`, `.png` orbit arcs (`Character*_orbit_*.png`), and Zstd-compressed BC1/BC7 DDS sprite sheets (`skills_*.dds.zst`, `group-background_*.dds.zst`, `ascendancy-background_*.dds.zst`, `jewel-sockets_*.dds.zst`).
- **Required Architecture:**
  1. **Decouple Static Tree Topology from Dynamic Build Snapshot:**
     - Do **not** serialize 4,000 static node coordinates on every gem/item toggle!
     - Add `cmd == "get_tree_static"` (keyed by `treeVersion`, e.g. `"1_0"` from `build.spec.treeVersion`): returns **all** nodes in `spec.tree.nodes` (~4,000 nodes: `id`, `name`, `type`, `x`, `y`, `group`, `orbit`, `orbitIndex`, `icon`, `sprites`/UV rect, `ascendancyName`, `isAscendancy`, `isAttribute`, `isQuestReward`, `options`/variants, `sd`, `linkedIds`), plus group centers/backgrounds, orbit radii/angles, class start metadata, and jewel radius constants. Cache once in Rust (`Arc<serde_json::Value>`) and browser memory per `treeVersion`.
     - Shrink `snapshot.tree` in `extractSnapshot()` to a **fast dynamic state payload (`<5 KB`)**:
       `{ treeVersion, classId, ascendClassId, allocNodes: [{ id, allocMode }], hashOverrides: { [nodeId]: overrideId }, jewelSockets: { [nodeId]: itemId }, masteryEffects }`.
  2. **Compact WebP Sprite Atlas Pipeline (`scripts/build_tree_assets.py` + `scripts/stage_bundle.py`):**
     - Build a deterministic Python/Rust asset step (run during CI and dev setup) that decompresses `.zst` and converts the active tree's (`TreeData/1_0`, plus shared icons) `.dds` (BC1/BC7) + `.png` orbit arcs into browser-native `.webp` sprite sheets + a `manifest.json` UV map served under `/tree-assets/1_0/...` (and bundled in `src-tauri/resources/tree-assets/`).
     - Keep total bundled tree assets under **~15 MB** (do not bundle 456 MB of raw multi-patch `.dds.zst` files into the NSIS installer). Older tree versions (`0_1`–`0_5`) can reuse matching icon names from the `1_0` atlas with clean vector fallback for removed sprites.
  3. **60fps Canvas / WebGL2 In-Game Tree Renderer (`ui/src/treeCanvas.ts`):**
     - Render in exact PoB 2 layer order (mirroring `Classes/PassiveTreeView.lua`):
       1. Group wheel backgrounds & Ascendancy wheel platter (with 1-click *"Focus Ascendancy"* pill).
       2. Connectors: curved orbital arcs (`orbit` & `orbitIndex` angles when two linked nodes share a group & orbit, straight lines otherwise — see `Classes/PassiveTree.lua`), colored distinctly for Unallocated, Allocated (Default), **Weapon Set I**, **Weapon Set II**, Hover Preview Path, Compare Diff (`+Green` / `-Red`), and Node Power Heatmap.
       3. Node skill icons + Normal / Notable / Keystone / Jewel Socket / Quest Reward frames.
       4. Jewel radius circles when hovering or selecting a Jewel Socket.
     - **Node Click Interactions (Layer 2 Contextual Popovers):**
       - Standard node: allocate/deallocate along shortest path (with toggleable allocation mode: `Default` | `Weapon Set I` | `Weapon Set II`).
       - `isAttribute` travel node (`+5 Attribute`): show clean 3-pill popover (`+5 STR` | `+5 DEX` | `+5 INT`) calling `tree_action { op = "set_attribute", nodeId, attr }`.
       - `isQuestReward` node: show variant chooser popover calling `tree_action { op = "set_quest_variant", nodeId, variantId }`, AND mirror all `isQuestReward` choices in a friendly **"Campaign Permanent Bonuses"** card so players never miss campaign Spirit/Resist rewards.
       - `Socket` node: show socketed Jewel tooltip + inline picker/crafter jump.
     - **1-Click "Highlight Best Upgrades" Heatmap (`PowerReportListControl`):**
       - Add `cmd == "tree_power_report"` (`stat = "CombinedDPS" | "TotalEHP" | "Life"`, `maxDepth = 1..5`) using PoB 2's `CalcsTab:PowerBuilder()` / `GetMiscCalculator()` across reachable frontier nodes; tint nodes on canvas and show a clickable **Top 10 Next Notables** overlay list.

#### 1B. Local Build Library ("My Builds") & Optional Classic PoB 2 Folder Integration
- Create `crates/pathtune-engine/src/builds.rs`:
  - **Default Storage:** `Documents/PathTune/Builds` on Windows (`dirs::document_dir()` or `%USERPROFILE%\Documents\PathTune\Builds`; `~/.local/share/pathtune/Builds` on Linux), storing standard PoB 2 `.xml` files and nested subfolders.
  - **User Settings (`settings.json` in OS app-config dir):** `{ customBuildsDir: Option<PathBuf>, defaultGemLevel, defaultGemQuality }`.
  - **Classic PoB 2 Folder Detection (Locked Decision #2):**
    - Detect `%USERPROFILE%\Documents\Path of Building (PoE2)\Builds`.
    - Expose **Option A (Safe Copy Import):** `POST /api/library/import-pob2` / Tauri `library_import_pob2` — recursively copies `.xml` builds & subfolders into PathTune's library without modifying classic PoB 2's files (skipping or suffixing name collisions).
    - Expose **Option B (Custom / Shared Folder):** `POST /api/library/set-folder` — lets power users point PathTune directly at any custom folder (including classic PoB 2's folder) via native folder dialog or path input.
  - **Full CRUD + Draft Protection:** List builds & folders (parsing lightweight XML header metadata: Class, Ascendancy, Level, Main Skill), `New Blank Build`, `Open`, `Save`, `Save As`, `Duplicate`, `Rename`, `Create Folder`, `Delete`.

#### 1C. Multi-Stage Progression Loadouts, Editable Character Header & Undo/Redo
- In `engine/pathtune_worker.lua`:
  - Extract all sets in `extractSnapshot()`:
    - `loadouts` (via `build:SyncLoadouts()`), `treeSpecs` (`build.treeTab.specList`, `activeSpec`), `skillSets` (`build.skillsTab.skillSetOrderIds`, `activeSkillSetId`), `itemSets` (`build.itemsTab.itemSetOrderIds`, `activeItemSetId`), `configSets` (`build.configTab.configSetOrderIds`, `activeConfigSetId`).
  - Add commands:
    - `set_loadout` / `manage_sets` (switch active Loadout in 1 click, or create/copy/rename/delete/switch individual Tree/Skill/Item/Config sets).
    - `set_character` (update `build.characterLevel`, class, ascendancy via `spec:SelectClass` / `spec:SelectAscendClass`).
    - `set_main_skill_context` (select `mainSocketGroup`, `mainSkill`, `statSet`, `mainSkillPart`, `mainSkillStageCount`, `mainSkillMineCount` — expose metadata in `snapshot.skills.activeContext` so the UI **only renders Part/Stage controls when `#parts > 1` or skill uses stages/mines**).
    - `undo` / `redo` (bridging PoB 2's `UndoHandler` / tab undo stacks or XML ring buffer in Rust, bound to `Ctrl+Z` / `Ctrl+Y`).

---

### Phase 2 (`v0.3.0`): DPS-Ranked Gem Picker, Unique Item DB & Visual Rare Crafter

1. **Interactive Skills & Combo Full DPS (`Classes/SkillsTab.lua`):**
   - Full Socket Group CRUD (`create_group`, `delete_group`, `reorder_group`, `rename_group`, `set_group_slot`, `set_group_weapon_set`, `set_include_full_dps`, `set_group_count`).
   - **`list_gems_ranked` RPC:** For a given `(groupIndex, slotIsSupport)`, iterate `data.gems`, filter valid active/support gems, evaluate candidate DPS/eHP delta using PoB 2's `SkillsTab` gem-sort calculator, flag PoE 2 duplicate-support conflicts, and return ranked results so **"+ Add Gem / Support"** shows live `+18.4% DPS` badges.
   - Contextual **Spectre / Companion / Tame Beast** picker (`data.minions` / `build.LoadSpectreList`) shown *only* when an active skill has minion flags.
2. **Searchable Unique DB, Visual Rare Crafter & Runes/Idols/Anoints (`Classes/ItemsTab.lua`, `Classes/Item.lua`):**
   - **`search_uniques_ranked` RPC:** Filter `data.uniques` by slot/query, compute `GetMiscCalculator()` deltas for top matches, support Variant dropdown & roll-range slider (`0–100%`), preview & equip.
   - **3-Step Visual Rare Crafter Drawer + `"Raw Text"` Tab:**
     - *Step 1:* Base item picker (`data.itemBases` filtered by slot & defence/weapon type).
     - *Step 2:* Prefix (up to 3) & Suffix (up to 3) pickers with Tier (`T1..Tn`) & value sliders using `Item.lua` affix tables.
     - *Step 3:* Visual **Runes / Soul Cores / Idols** socket picker (`data.itemMods.Runes` / Bonded Idols), **Amulet Notable Anointment** searchable picker (sorted by DPS!), Quality, Catalyst type/quality, and Corruptions.
   - **Build Item Bench & Shared Stash + Tree-Synced Jewel Slots + Flask/Charm Active Checkboxes.**

---

### Phase 3 (`v0.4.0`): Side-by-Side Build Compare & Deep `Calcs` Explorer

1. **Build & Stage Comparison (`Classes/CompareTab.lua`):**
   - Allow loading any saved build, `pobb.in` URL, share code, or sibling Loadout stage into a secondary comparison slot (either a second warm worker instance or PoB 2's `CompareEntry` headless loader).
   - Generate a **Plain-English Top Differences Card** (e.g. gem level delta, crit/hit chance gap, active config differences, missing keystones, eHP/resist gaps) followed by **Tree Diff Overlay** (`+Green` / `-Red` on the Passive Tree canvas), **Gear Diff**, **Skills Diff**, and **Config Diff** with 1-click *"Test Their Item / Config on My Build"*.
2. **Full `Calcs` Explorer & Click-Any-Stat Breakdown (`Classes/CalcsTab.lua`, `Modules/CalcSections.lua`, `Modules/BreakdownGraph.lua`):**
   - Structured searchable sections (Offence, Ailments & Stun, Defence, Sustain/Leech/Regen/Recoup, Charges, Triggers, Minions).
   - `get_stat_breakdown` RPC extracting PoB 2's exact `CalcBreakdown` table (`Base`, `% Increased`, `% More`, flat sources with item/node/gem provenance) + Armour/Hit mitigation curve data for interactive SVG/Canvas chart rendering.

---

### Phase 4 (`v0.5.0` → `v1.0`): PoE 2 Weighted Trade Finder, 1-Click `pobb.in` Share, Rich Notes & Party Drawer

1. **Weighted PoE 2 Trade Upgrade Finder (`Classes/TradeQueryGenerator.lua`, `Classes/CompareBuySimilar.lua`):**
   - Compute per-stat DPS/eHP weights for any gear slot and generate an official `https://www.pathofexile.com/trade2/search/poe2/...` weighted query payload/URL opened directly in the user's system browser (plus *"Find Similar on Trade"* for guide items). **Never prompt for `POESESSID` cookies by default.**
2. **Complete Account Sync, `pobb.in` Upload & `.build` Import:**
   - Localhost loopback HTTP listener for GGG OAuth 2.1 PKCE callback → League & Character dropdown → selective *"Import Passive Tree & Jewels"* vs *"Import Items & Skills"* (preserving existing loadouts).
   - 1-click **"Create `pobb.in` Link"** upload (`Modules/BuildSiteTools.lua` POST contract) and local PoE 2 `.build` file import.
3. **Rich Styled Build Notes & Optional Party Drawer (`Classes/NotesTab.lua`, `Classes/PartyTab.lua`):**
   - Parse PoB `^xRRGGBB` / `^0..^9` color codes and URLs into clean accessible rich text + formatting toolbar while saving PoB-compatible syntax transparently.
   - Add `"ShowAllConfigurations"` search + `ConfigModBrowser` autocomplete in Smart Config, and an optional `"Advanced → Party & Co-op"` drawer exposing `PartyTab.lua` ally aura/curse/exposure simulation.

---

## 4. Mandatory Quality Gates Before Every Release Commit

Run all 5 checks locally before bumping version tags in `Cargo.toml`, `src-tauri/tauri.conf.json`, `ui/package.json`, and `.github/workflows/build-windows.yml`:

```bash
# 1. Verify unmodified PoB 2 submodule/checkout is 100% clean
test -z "$(git -C vendor/PathOfBuilding-PoE2 status --porcelain)"

# 2. Rust unit + integration tests (Golden Builds, crash recovery, <1ms LRU cache, library, URLs, OAuth)
cargo test -p pathtune-engine -- --test-threads=1
cargo check --workspace

# 3. Frontend TypeScript + Vite production build & release server
npm --prefix ui run build
cargo build --release -p pathtune-server

# 4. 0.0000% math parity gate across all 5 Golden Builds
python3 engine/golden_builds/verify_golden_diff.py --server http://127.0.0.1:1420

# 5. Full Playwright E2E + 0 console/page errors + visual screenshot inspection
python3 tests/verify_pathtune_live.py
```

---

## 5. Copy-Paste Kickoff Prompt for Gemini Neon

> Read `AGENTS.md`, `docs/POB2_FEATURE_PARITY_MATRIX.md`, and `docs/NEON_PRODUCTION_HANDOFF.md`. Execute the PathTune production upgrade starting with **Phase 1 (`v0.2.0`)** (full ~4,000-node in-game PoE 2 Passive Tree replica with `TreeData/1_0` WebP sprite pipeline, Weapon Set I/II split allocation, `+5 Str/Dex/Int` & Quest Reward node popovers, and Node Power heatmap; local *My Builds* `.xml` library with optional safe-copy import from classic PoB 2's `Builds` folder + custom folder setting; Unified Progression Loadout stage switcher + editable Level/Class/Ascendancy + global `Ctrl+Z`/`Ctrl+Y` Undo/Redo), then continue through Phases 2–4 while keeping `vendor/PathOfBuilding-PoE2` 100% unmodified and verifying `0.0000%` golden parity and Playwright E2E tests at each milestone.
