# Path of Building 2 vs. PathTune — Master Feature Parity Matrix & UX Adaptation Spec

> **Core Product Rule ("100% of PoB's Power, 0% of the Visual Overwhelm"):**
> PathTune must **never lose capability** compared to classic `PathOfBuildingCommunity/PathOfBuilding-PoE2`. Every calculation runs inside the unmodified vendored PoB 2 LuaJIT engine (`vendor/PathOfBuilding-PoE2`, commit `cce19dded62c037ef570ebbcb7080dc18adb83cb`) with **0.0000% drift**, and every PoB 2 workflow is replicated behind **3 Progressive Disclosure Layers**:
> 1. **Layer 1 — Everyday Workbench (Always Visible):** True 1:1 in-game Passive Tree replica, *My Builds* library, top-bar Progression Loadout switcher (*Act 1 → Midgame → Endgame*), DPS-ranked Gem & Unique pickers, visual Gear paperdoll, and calm Soft Paper Light (default) / Dark Neutral chrome.
> 2. **Layer 2 — Contextual Controls (Shown Only When Relevant):** Multi-part / combo-stage selectors appear *only* when the active skill has parts/stages; Minion/Companion pickers appear *only* on minion skills; `+5 Str/Dex/Int` and Quest Reward variant popups appear on node click; Jewel radius rings appear on Jewel socket focus.
> 3. **Layer 3 — Power-User Drawers (1 Click Away, Never Deleted):** Step-by-step Rare Crafter + `"Raw Text"` tab, full `Calcs` `Base × % Increased × % More` source tables & mitigation curves, side-by-side Build Compare, weighted PoE 2 Trade Upgrade Finder, `"Show All ~300 Configs"` search, and optional Party/Co-op drawer.

---

## Locked Product Decisions (Approved)

1. **In-Game Passive Tree Replica — APPROVED (`YES`):**
   Render the full ~4,000-node Path of Exile 2 passive tree (`TreeData/1_0`, with backwards support for `0_1`–`0_5`) using authentic orbital arcs, wheel group backgrounds, node icons/frames, Ascendancy wheel layout, Jewel socket radius overlays, `+5 Str/Dex/Int` travel-node choosers, Campaign Quest Reward (`isQuestReward`) nodes, and Weapon Set I/II split allocation colors (`allocMode`), while keeping the surrounding app UI in our calm Soft Paper Light / Dark Neutral style.
2. **Existing Classic PoB 2 Builds Folder — APPROVED (`USER-CONTROLLED OPTION`):**
   - **Default (Zero Risk to Existing PoB Files):** PathTune stores builds in its own dedicated folder (`Documents\PathTune\Builds` on Windows; platform app-data `Builds/` on macOS/Linux) using standard `.xml` files 100% compatible with classic PoB 2. PathTune **never silently mutates** a user's existing classic PoB 2 folder without permission.
   - **Option A — 1-Click Safe Copy Import (Recommended Onboarding):** When `Documents\Path of Building (PoE2)\Builds` is detected, *My Builds* displays an optional banner/button: **"Import Existing PoB 2 Builds (Safe Copy)"** (copies `.xml` builds and folder hierarchy into PathTune while leaving classic PoB untouched).
   - **Option B — Shared / Custom Folder Setting (Power Users):** In *Settings → Build Storage*, users may explicitly click **"Choose Custom Builds Folder…"** to point PathTune directly at `Documents\Path of Building (PoE2)\Builds` (or a cloud-synced folder) if they want live two-way sharing.
3. **4-Phase Production Rollout Order — APPROVED (`YES, START WITH PHASE 1`):**
   Execute Phases 1 → 4 in order (detailed in [NEON_PRODUCTION_HANDOFF.md](NEON_PRODUCTION_HANDOFF.md)).

---

## Master Checkbox Matrix (Every Feature in Path of Building 2)

Status key:
- `[x]` **Adapted & Live (`v1.1.0-beta`)** — Implemented and E2E verified
- `[~]` **Partial (`v1.1.0-beta`)** — Core workflow live; minor optional depth noted inline
- `[ ]` **Planned Post-Beta** — Follow-up polish item
- `[-]` **Intentionally Excluded / Replaced** — Omitted or modernized for a documented UX or security reason

### A. Build Library, Profiles & Workspace Management (`BuildList.lua`, `Main.lua`, `UndoHandler.lua`)
- [x] **Local Saved Builds Library ("My Builds")** — Read/write standard PoB 2 `.xml` build files on disk with instant search & folder filter (`crates/pathtune-engine/src/builds.rs`).
- [x] **Optional Classic PoB 2 Folder Import & Custom Path** — Safe 1-click copy import from `Documents\Path of Building (PoE2)\Builds` + optional custom shared folder setting.
- [x] **Build Folders & Hierarchy** — Create and filter nested folders with WebView2-safe inline forms.
- [x] **New Blank Build / Duplicate / Rename / Delete** — New Blank Build, Save, inline Rename (`library_rename`), Duplicate, and 2-click inline Delete all live with zero `window.prompt()`/`window.confirm()`.
- [~] **Save, Save As & Unsaved-Changes Guard** — Save / Save As inline flow live; dirty-build confirmation modal remains optional post-beta polish.
- [x] **Global Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)** — Live across Tree, Skills, Gear, Character, and Config; `undo_stack`/`redo_stack` automatically clear on build load/switch so `Ctrl+Z` never crosses between two characters.
- [ ] **Community Build Archives (`PoBArchivesProvider`)** — Built-in browser for starter/community reference builds.
- [x] **5 Verified Golden Reference Builds** — Bundled zero-setup builds verified at `0.0000%` drift.

### B. Character Header & Multi-Stage Progression Loadouts (`Build.lua`, `BuildDisplayStats.lua`)
- [x] **Editable Character Level (`1–100`), Class & Ascendancy** — Inline header editors live.
- [x] **Unified Progression Loadout Switcher (`SyncLoadouts`)** — Top-bar stage dropdown switches Tree + Skills + Gear + Config together using `build.controls.buildLoadouts.list` / `GetLoadoutByName`.
- [x] **Independent Stage / Loadout Manager** — *"Stages…"* modal creates, copies, renames, switches, and deletes progression stages (`manage_sets`).
- [ ] **Auto Level Scaling (`EstimatePlayerProgress`)** — Optional toggle syncing character level to passive point & gem level milestones.
- [x] **Main Skill Context Selector** — Contextual sub-controls shown **only when applicable**:
  - [x] Stat Set selector (`statSetIndex`) & Skill Part selector (`skillPart`)
  - [x] Contextual Minion/Spectre dropdown (`list_minions`/`set_minion`)
- [x] **Weapon Set I / Weapon Set II Global Switcher** — Instant toggle in left rail.
- [x] **Plain-English Active Alerts / Build Warnings** — Uncapped resists, attribute shortfalls, Spirit over-reservation, and item warnings.

### C. Passive Tree — True In-Game Replica & Optimization Overlays (`TreeTab.lua`, `PassiveTreeView.lua`, `TreeData/`)
- [x] **Full ~5,023-Node In-Game Passive Tree Replica (+ 436 Cluster Watermarks)** — All real PoE 2 passive nodes, **2,054 wheel rings**, and **exact curved orbital arcs** (`PassiveTree:BuildConnector` geometry) on PoE 2's authentic dark obsidian tree backdrop (with `Canvas: PoE Dark / Paper` toggle):
  - [x] `BGTree` + rotated `BGTreeActive` center wheel, all **39 painted Class & Ascendancy wheel portraits**, and all **436 `OnlyImage` engraved cluster watermarks**
  - [x] Transcoded `TreeData/1_0/*.dds.zst` BC1 + BC7 textures into compact `.webp` sprite atlases (`745` icons + `309` ornate BC7 metallic frames/portraits/watermarks, `scripts/build_tree_assets.py`)
- [x] **PoE 2 Attribute-Choice Travel Nodes (`+5 Str / +5 Dex / +5 Int`)** — 3-pill inline chooser (`+5 STR` | `+5 DEX` | `+5 INT`) writing `spec.hashOverrides` and swapping live to Strength/Dexterity/Intelligence gem icons.
- [x] **PoE 2 Campaign Quest Reward Nodes (`isQuestReward`)** — Selectable permanent campaign bonuses both on tree node click and in the *"Campaign Bonuses"* drawer.
- [x] **Weapon Set I vs. Weapon Set II Split Passives (`allocMode`)** — `Shared` | `Set I` (crimson) | `Set II` (teal) allocation mode toggle and dual-color paths.
- [~] **Interactive Jewel Sockets & Radius Rings** — Jewel radius circles + socketed jewel art render on canvas + dedicated Gear sockets table; drag-and-drop socket picker optional post-beta.
- [x] **Node Power Heatmap & "Best Next Nodes" Finder** — 1-click **Best DPS / Best Survival (eHP) / Best Life** heatmap glow + clickable Top-15 Notables overlay.
- [x] **Passive Tree Diff / Compare Overlay (`compareCheck`)** — Green (`onlyInMine`) / Red (`onlyInRef`) halo overlay triggered straight from Compare tab with legend & Clear Diff button.
- [ ] **Tree Version Selector & 1-Click Patch Migration (`ConvertToVersion`)** — Migrate trees cleanly across `0_1`..`1_0`.
- [ ] **Timeless / Historic / Radius Jewel Seed Finder (`FindTimelessJewel`)** — Post-beta advanced jewel tool.
- [x] **Sub-Millisecond Hover Delta Preview (`<1ms` LRU cached) + Hover Path Highlight** — Exact `+DPS`, `+eHP`, and green path preview before clicking.
- [~] **Tree Search & Cluster Pulse** — Instant search across all nodes live; multi-term/quoted filters optional post-beta.

### D. Skills, Support Gems, Combo Full DPS & Minions (`SkillsTab.lua`, `GemSelectControl.lua`)
- [x] **Create, Delete, Reorder & Rename Skill Groups** — Full skill-group CRUD in `ui/src/skillsView.ts` with 2-click inline delete and slot binding.
- [x] **DPS-Ranked Active & Support Gem Picker (`list_gems_ranked`)** — Searchable picker evaluating live PoB 2 `+DPS %` / `eHP` / `Spirit Δ` for compatible supports (`canGrantedEffectSupportActiveSkill`).
- [x] **PoE 2 Duplicate Support Gem Validation** — Badges gems marked *"In group"* or *"Already in build"*.
- [x] **"Include in Full DPS" Combo Rotation Toggle (`includeInFullDPS` + `groupCount`)** — Combines multi-skill PoE 2 rotations into displayed Full DPS.
- [x] **Per-Skill Weapon Set Binding & Bulk `Lv20/Q20` Action** — Wired cleanly in `skill_action`.
- [x] **Contextual Spectre / Minion Picker** — Shown *only* when an active skill exposes minions/spectres (`list_minions`/`set_minion`).
- [x] **Live Spirit Reservation Meter & Per-Gem Enable / Level / Quality** — Live since `v0.1.1-alpha`.

### E. Gear, Visual Item Crafter, Unique DB & Jewels (`ItemsTab.lua`, `Item.lua`, `ItemDBControl.lua`)
- [x] **3-Second Clipboard Item Check (`Ctrl+V`) & Weakest Gear Slot Ranking** — Non-mutating `<1ms` cached item delta preview + removed-slot simulation ranking.
- [x] **DPS-Ranked PoE 2 Unique Item Database (`search_uniques_ranked`)** — Search 500+ PoE 2 uniques by slot/name with Roll % slider (`0–100%`), ranked live by `+DPS %` / `+eHP %`, 1-click Inspect & Equip.
- [x] **3-Step Visual Rare Item Crafter (`crafter_catalog` / `crafter_build_item`)** — *1. Base, Quality & Sockets → 2. Up to 3 Prefixes + 3 Suffixes with Roll % → 3. Runes/Soul Cores, Corruption & DPS-Ranked Amulet Anointments* with live DPS/eHP preview, Equip, and Save to Bench.
- [x] **PoE 2 Runes & Soul Cores Socket UI** — Integrated in Step 3 of the Visual Crafter (`data.itemMods.Runes`).
- [x] **Amulet Anointment Picker** — Searchable Notable anointment dropdown with optional 1-click **Rank by DPS**.
- [x] **Quality & Corruption Implicits** — Built into Visual Crafter (`data.itemMods.Corruption`).
- [x] **Build Item Bench** — Save candidate items inside the build with 1-click Equip & Delete (`item_bench_action`).
- [x] **Flasks & Charms Combat-Active Toggles** — Toggle active Flask 1–2 and Charm 1–3 simulation directly on the gear list.
- [x] **Allocated Passive Tree Jewel Sockets Table** — Synced 1:1 with allocated passive tree Socket nodes.

### F. PoE 2 Trade Upgrade Finder ("Trader") (`TradeQuery.lua`, `TradeQueryGenerator.lua`, `CompareBuySimilar.lua`)
- [x] **"Find Best Upgrade on PoE 2 Trade" (`trade_generate_query`)** — Auto-calculates exact stat weights (`pseudo.*` / `explicit.stat_*`) for any slot and builds an official `pathofexile.com/trade2` gzip+base64url search link (no cookies required).
- [x] **"Buy Similar Item on Trade" (`trade_buy_similar`)** — 1-click weighted trade search matching the selected slot.
- [-] **Manual `POESESSID` Browser Cookie Scraping** — *Excluded by default for account security:* never asks users for raw session cookies.

### G. Side-by-Side Build & Stage Comparison (`CompareTab.lua`)
- [x] **Compare Current Build vs. Golden Build, Saved Library, Stage/Loadout, Share Code, or URL** — Isolated lazy secondary `EngineSupervisor` (`crates/pathtune-engine/src/compare.rs`).
- [x] **Plain-English "Top Differences Summary"** — Bullet-point headline breakdown above detailed comparison tables.
- [x] **Vitals, Tree Diff Overlay, Gear Diff & 1-Click "Test Their Item on My Build"** — Plus collapsible Skills & Config differences.

### H. Smart Configuration & Combat State (`ConfigTab.lua`, `ConfigOptions.lua`, `ConfigModBrowser.lua`)
- [x] **Relevant-Only Smart Config Filter + `"Already active from: ..."` Badges** — Prevents double-counting and hides irrelevant clutter.
- [x] **Boss Preset Switcher (Standard / Map Boss / Pinnacle Boss)** — 1-click rail control.
- [x] **"Show All Configurations" Toggle + Instant Search** — Filter all `ConfigOptions.lua` entries by keyword.
- [x] **Named Custom Modifier Blocks + PoE 2 Mod Browser (`config_search_mods`)** — Toggle multiple named blocks on/off and click valid PoE 2 mod lines to insert directly.

### I. Deep Calculations & "Why Is My Stat X?" (`CalcsTab.lua`, `CalcSections.lua`, `BreakdownGraph.lua`)
- [x] **Top Vitals & Grounded Quick Ask Bar** — Clicking **any** top vital opens its exact PoB 2 formula & source breakdown drawer.
- [x] **Categorized Stats Explorer (`get_calcs_overview`)** — Offence, Defence & Pools, Resistances, Max Hit Taken, and Attributes & Utility.
- [x] **Click-Any-Stat `Base × % Increased × % More` Source Table (`get_stat_breakdown`)** — Reads exact `env.player.breakdown` lines and `modDB:Tabulate` sources.
- [x] **Visual SVG Mitigation Curves (`BreakdownGraph.lua:10-25`)** — Armour DR vs. Hit Size, Evasion Chance vs. Accuracy, and Deflection Chance vs. Accuracy.

### J. Import, Export, Account Sync & Sharing (`ImportTab.lua`, `BuildSiteTools.lua`, `BuildExportPoE2.lua`, `PoEAPI.lua`)
- [x] **Import from `pobb.in`, `maxroll.gg/poe2/pob`, `poe.ninja`, `pob.codes`, `poe2db.tw`, `pastebin`, Share Codes, Local `.xml`/`.build` File Picker, Clipboard & GGG Character JSON** — Verified HTTPS allowlist in `import_url.rs` + 1-click Paste from Clipboard & Choose File picker.
- [x] **Export Classic PoB 2 Share Code & Official PoE 2 `.build` Planner JSON** — Live since `v0.1.1-alpha`.
- [x] **1-Click "Create `pobb.in` Link" Upload (`upload_to_pobbin`)** — Uploads share code directly to `https://pobb.in/pob/` from the Export modal.
- [x] **1-Click Official GGG OAuth 2.1 PKCE Sign-In & Character Picker (`OAuthManager`)** — Full local callback server (`127.0.0.1:49082`–`49084`), PKCE S256 token exchange & refresh, live `/character/poe2` character dropdown, and 1-click tree/jewels/gear/skills import.

### K. Build Guide Notes, Party Play & App Settings (`NotesTab.lua`, `PartyTab.lua`, `Main.lua`)
- [x] **Rich Color-Formatted Build Guide Notes** — Renders PoB `^xRRGGBB` and `^0`–`^9` color tags safely as styled text with Edit/Preview toggle & color toolbar.
- [-] **Exposing Raw `^xRRGGBB` Hex Escape Codes to Users** — *Excluded in Preview mode:* parsed transparently while keeping editing simple.
- [x] **Optional Co-op / Party Buff Simulator (`PartyTab`)** — Compact footer drawer (`Party`) for Auras, Curses, Warcries, Links, Enemy Conditions & Mods without cluttering solo navigation.
- [-] **Legacy Custom-Renderer Graphics / Font / Proxy Hacks (`Main.lua` Options)** — *Replaced by native WebView2 OS DPI scaling and Soft Paper Light / Dark Neutral themes.*
