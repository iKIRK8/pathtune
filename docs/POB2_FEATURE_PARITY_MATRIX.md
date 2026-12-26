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
- `[x]` **Adapted & Live (`v0.2.0` + `44fd408`)** — Implemented and E2E verified
- `[~]` **Partial (`v0.2.0`)** — Working foundation live; remaining polish/depth noted inline
- `[ ]` **Planned for Production (`v0.3`–`v1.0`)** — Replicate with progressive-disclosure UX
- `[-]` **Intentionally Excluded / Replaced** — Omitted or modernized for a documented UX or security reason

### A. Build Library, Profiles & Workspace Management (`BuildList.lua`, `Main.lua`, `UndoHandler.lua`)
- [x] **Local Saved Builds Library ("My Builds")** — Read/write standard PoB 2 `.xml` build files on disk with instant search & folder filter (`crates/pathtune-engine/src/builds.rs`).
- [x] **Optional Classic PoB 2 Folder Import & Custom Path** — Safe 1-click copy import from `Documents\Path of Building (PoE2)\Builds` + optional custom shared folder setting.
- [x] **Build Folders & Hierarchy** — Create and filter nested folders with WebView2-safe inline forms.
- [~] **New Blank Build / Duplicate / Rename / Delete** — New Blank Build, Save, Duplicate, and 2-click inline Delete are live; wire inline Rename button in `dlg-library` to the existing `library_rename` backend endpoint.
- [~] **Save, Save As & Unsaved-Changes Guard** — Save / Save As inline flow live; add dirty-build indicator badge before switching builds.
- [~] **Global Undo / Redo (`Ctrl+Z` / `Ctrl+Y`)** — Live across Tree, Skills, Gear, Character, and Config; scope/clear `undo_stack` when opening a brand-new build file so `Ctrl+Z` never crosses between two separate characters.
- [ ] **Community Build Archives (`PoBArchivesProvider`)** — Built-in browser for starter/community reference builds.
- [x] **5 Verified Golden Reference Builds** — Bundled zero-setup builds verified at `0.0000%` drift.

### B. Character Header & Multi-Stage Progression Loadouts (`Build.lua`, `BuildDisplayStats.lua`)
- [x] **Editable Character Level (`1–100`), Class & Ascendancy** — Inline header editors live.
- [x] **Unified Progression Loadout Switcher (`SyncLoadouts`)** — Top-bar stage dropdown switches Tree + Skills + Gear + Config together when an imported build has multiple stages.
- [ ] **Independent Set Managers (Multiple Trees, Skill Sets, Item Sets, Config Sets)** — Add *"Manage Stages…"* popover to create, copy, rename, reorder, and delete stages inside PathTune.
- [ ] **Auto Level Scaling (`EstimatePlayerProgress`)** — Optional toggle syncing character level to passive point & gem level milestones.
- [~] **Main Skill Context Selector** — Upgrade group selector to expose contextual sub-controls **only when applicable**:
  - [ ] Active gem selector within multi-skill socket groups (`mainSkill`)
  - [ ] Skill Part / Combo Stage / Hit vs. Ailment mode (`mainSkillPart`, `statSet`, `mainSkillStageCount`, `mainSkillMineCount`)
- [x] **Weapon Set I / Weapon Set II Global Switcher** — Instant toggle in left rail.
- [x] **Plain-English Active Alerts / Build Warnings** — Uncapped resists, attribute shortfalls, Spirit over-reservation, and item warnings.

### C. Passive Tree — True In-Game Replica & Optimization Overlays (`TreeTab.lua`, `PassiveTreeView.lua`, `TreeData/`)
- [~] **Full ~5,459-Node In-Game Passive Tree Replica** — Upgraded from 110-node crop to all **5,459 nodes**, **2,054 wheel rings**, and **exact curved orbital arcs** (`PassiveTree:BuildConnector` geometry) with camera pan/zoom persistence:
  - [x] Wheel group medallions + curved orbital arcs + straight connectors + Ascendancy wheel focus button
  - [ ] Transcode `TreeData/1_0/*.dds.zst` BC1/BC7 textures into compact `.webp` sprite sheets so Notable/Keystone frames & skill icons display real PoE 2 artwork
- [x] **PoE 2 Attribute-Choice Travel Nodes (`+5 Str / +5 Dex / +5 Int`)** — 3-pill inline chooser (`+5 STR` | `+5 DEX` | `+5 INT`) writing `spec.hashOverrides`.
- [x] **PoE 2 Campaign Quest Reward Nodes (`isQuestReward`)** — Selectable permanent campaign bonuses both on tree node click and in the *"Campaign Bonuses"* drawer.
- [x] **Weapon Set I vs. Weapon Set II Split Passives (`allocMode`)** — `Shared` | `Set I` (crimson) | `Set II` (teal) allocation mode toggle and dual-color paths.
- [~] **Interactive Jewel Sockets & Radius Rings** — Jewel radius circles render on canvas; add click-to-equip/craft Jewel picker in Phase 2.
- [x] **Node Power Heatmap & "Best Next Nodes" Finder** — 1-click **Best DPS / Best Survival (eHP) / Best Life** heatmap glow + clickable Top-10 Notables overlay.
- [ ] **Passive Tree Diff / Compare Overlay (`compareCheck`)** — Overlay any second Tree Spec (`+Green` = allocate next, `-Red` = refund) in Phase 3.
- [ ] **Tree Version Selector & 1-Click Patch Migration (`ConvertToVersion`)** — Migrate trees cleanly across `0_1`..`1_0`.
- [ ] **Timeless / Historic / Radius Jewel Seed Finder (`FindTimelessJewel`)** — Accessible under *"Advanced Jewel Tools"* on socket click.
- [x] **Sub-Millisecond Hover Delta Preview (`<1ms` LRU cached) + Hover Path Highlight** — Exact `+DPS`, `+eHP`, and green path preview before clicking.
- [~] **Tree Search & Cluster Pulse** — Instant search across all 5,459 nodes live; add multi-term/quoted filters + auto-pan to next match.

### D. Skills, Support Gems, Combo Full DPS & Minions (`SkillsTab.lua`, `GemSelectControl.lua`)
- [ ] **Create, Delete, Duplicate, Reorder & Rename Skill Groups** — Full skill-group management without pasting raw text.
- [ ] **DPS-Ranked Active & Support Gem Picker (`sortGemsByDPS`)** — Searchable dropdown computing live `+DPS %` / `+eHP %` for every compatible gem before socketing.
- [ ] **PoE 2 Duplicate Support Gem Validation** — Highlight/warn when a support gem is already used in another skill group.
- [ ] **"Include in Full DPS" Combo Rotation Toggle (`includeInFullDPS` + `groupCount`)** — Combine multi-skill PoE 2 rotations (e.g. *Tempest Bell + Ice Strike + Herald*) into Full DPS.
- [ ] **Per-Skill Weapon Set Lock (Set I / Set II / Both)** — Mirrors PoE 2's in-game skill weapon-set checkboxes.
- [ ] **Bulk Default Gem Level / Quality & Corruption (`21/23`) Menu** — Clean overflow action (*"Set all gems to 20/20"*).
- [ ] **Contextual Spectre, Companion & Tame Beast Library (`OpenSpectreLibrary` / `mainSkillBeastLibrary`)** — Shown *only* when a minion/companion skill is present.
- [x] **Live Spirit Reservation Meter & Per-Gem Enable / Level / Quality** — Live in `v0.1.1-alpha`.

### E. Gear, Visual Item Crafter, Unique DB & Jewels (`ItemsTab.lua`, `Item.lua`, `ItemDBControl.lua`)
- [x] **3-Second Clipboard Item Check (`Ctrl+V`) & Weakest Gear Slot Ranking** — Non-mutating `<1ms` cached item delta preview + removed-slot simulation ranking.
- [ ] **DPS-Ranked PoE 2 Unique Item Database (`uniqueDB`)** — Search all PoE 2 Uniques by slot/name/stat, sorted live by `+DPS` or `+eHP`, with Variant selector and roll slider.
- [ ] **Step-by-Step Visual Rare Item Crafter (`rareDB` / `Craft Item`)** — *1. Pick Base → 2. Pick up to 3 Prefixes & 3 Suffixes with Tier (`T1–T9`) & Roll sliders → 3. Sockets, Quality & Anoint*, plus a `"Raw Text"` tab for power users.
- [ ] **PoE 2 Runes, Soul Cores & Idols Socket UI (`UpdateRuneControls`)** — Visual socket pickers on weapons/armour including PoE 2 Bonded Idol modifier support.
- [ ] **Amulet / Item Anointment Picker (`displayItemAnoint`)** — Searchable Notable anointment selector with live DPS preview.
- [ ] **Quality, Catalysts & Corruptions / Vaal Implicits** — Collapsible *"Enhance & Corrupt"* section in the item drawer.
- [ ] **Build Item Bench & Cross-Build Shared Stash (`itemList` / `sharedItemList`)** — Save multiple candidate items inside the build or across all builds for 1-click A/B swapping.
- [ ] **Flasks & Charms Combat-Active Toggles** — Toggle active Flask 1–2 and Charm 1–3 simulation directly on the gear bar.
- [ ] **Dedicated Jewel Slots Row Synced 1:1 with Passive Tree Sockets** — Manage all socketed Jewels from either Gear or Passive Tree.

### F. PoE 2 Trade Upgrade Finder ("Trader") (`TradeQuery.lua`, `TradeQueryGenerator.lua`, `CompareBuySimilar.lua`)
- [ ] **"Find Best Upgrade on PoE 2 Trade" (`TradeQueryGenerator`)** — Auto-calculates stat weights for any slot (especially your #1 Weakest Gear Slot) and launches an official `pathofexile.com/trade2` weighted search.
- [ ] **"Find Similar Item on Trade" (`CompareBuySimilar`)** — 1-click trade search matching key stats on any guide item.
- [-] **Manual `POESESSID` Browser Cookie Scraping** — *Excluded by default for account security:* never ask users to extract raw session cookies from browser DevTools; open weighted searches directly in the user's logged-in browser or use official GGG OAuth 2.1 PKCE.

### G. Side-by-Side Build & Stage Comparison (`CompareTab.lua`)
- [ ] **Compare Current Build vs. Any Guide, Saved Build, or Loadout Stage** — Load a reference build alongside your active character.
- [ ] **Plain-English "Top Reasons Their Build Differs" Summary** — Human-readable headline breakdown (gem level gaps, missing keystones, uncapped crit/hit, config differences) above the raw tables.
- [ ] **Stats, Tree, Gear, Skills & Config Diff Tabs + 1-Click "Test Their Item/Config on My Build"** — Powered by PoB 2's `CompareTab` helpers.

### H. Smart Configuration & Combat State (`ConfigTab.lua`, `ConfigOptions.lua`, `ConfigModBrowser.lua`)
- [x] **Relevant-Only Smart Config Filter + `"Already active from: ..."` Badges** — Prevents PoB-warrior double-counting and hides irrelevant clutter by default.
- [x] **Boss Preset Switcher (Standard / Map Boss / Pinnacle Boss)** — 1-click rail control.
- [ ] **"Show All ~300 Configurations" Toggle + Instant Search** — Full access to every `ConfigOptions.lua` variable for advanced theorycrafting.
- [ ] **Advanced Enemy Stats & Map Modifier Overrides** — Collapsible enemy level/resist/armour override accordion.
- [~] **Custom Modifiers + Searchable Mod Dictionary (`ConfigModBrowser`) + Multiple Toggleable Blocks** — Upgrade single text box with PoB 2's searchable mod autocomplete and named toggleable blocks (`CustomModBlockControl`).

### I. Deep Calculations & "Why Is My Stat X?" (`CalcsTab.lua`, `CalcSections.lua`, `BreakdownGraph.lua`)
- [~] **Top Vitals & Grounded Quick Ask Bar** — Live in `v0.1.1-alpha`; expand to full `Calcs` parity:
- [ ] **Categorized Full Stats Explorer (`CalcSections`)** — Searchable cards for Offence, Ailments (Shock/Freeze/Electrocute/Ignite/Bleed/Poison/Stun), Defence, Pools & Sustain (Regen/Leech/Recoup), Charges, Cooldowns/Triggers, and Minions.
- [ ] **Click-Any-Stat `Base × % Increased × % More` Source Table (`CalcBreakdown`)** — Shows every exact Passive, Item, Gem, and Config line contributing to any clicked number.
- [ ] **Visual Mitigation & Hit-Size Survival Curves (`BreakdownGraph`)** — Interactive Armour / EHP vs. Hit Size chart.

### J. Import, Export, Account Sync & Sharing (`ImportTab.lua`, `BuildSiteTools.lua`, `BuildExportPoE2.lua`, `PoEAPI.lua`)
- [x] **Import from `pobb.in`, `poe.ninja`, `pob.codes`, `poe2db.tw`, `pastebin`, Share Codes, Raw XML & GGG Character JSON** — Live in `v0.1.1-alpha`.
- [x] **Export Classic PoB 2 Share Code & Official PoE 2 `.build` Planner JSON** — Live in `v0.1.1-alpha`.
- [~] **Official GGG OAuth 2.1 PKCE Character Browser (League → Character → Selective Pull)** — Complete localhost loopback callback + character picker + selective *"Update Tree Only"* vs *"Update Gear & Skills"* checkboxes.
- [ ] **1-Click "Create `pobb.in` Link" Upload (`BuildSiteTools`)** — Generate short shareable URLs directly from the Export modal.
- [ ] **Import Local PoE 2 `.build` In-Game Planner Files (`ImportBuildPlannerFiles`)** — Bidirectional `.build` file support.

### K. Build Guide Notes, Party Play & App Settings (`NotesTab.lua`, `PartyTab.lua`, `Main.lua`)
- [~] **Rich Color-Formatted Build Guide Notes** — Render PoB color codes (`^xE05030`, `^7`, URLs) as clean styled text/badges + rich formatting toolbar.
- [-] **Exposing Raw `^xRRGGBB` Hex Escape Codes to Users** — *Excluded for UX:* parse/emit transparently in `.xml` while showing clean rich text in UI.
- [ ] **Optional Co-op / Party Buff Simulator (`PartyTab`)** — Tucked cleanly under *"Advanced → Party & Co-op"* so solo players see zero tab clutter while group players keep full aura/curse/link simulation.
- [-] **Legacy Custom-Renderer Graphics / Font / Proxy Hacks (`Main.lua` Options)** — *Replaced by native WebView2 OS DPI scaling, Soft Paper Light / Dark Neutral themes, and clean Settings modal (Builds Folder Path, Default Gem Level/Quality, Number Formatting).*
