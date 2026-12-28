# PathTune 1.4.0: in-depth feedback and work list

Written 2026-12-27, for the AI that maintains PathTune.

## 1. Instructions for you (Gemini)

**What PathTune is.** A Windows desktop app that helps one player, who is not a developer, plan and improve Path of Exile 2 builds. It is a Tauri app: TypeScript screens (`ui/src`), Rust in the middle (`crates/pathtune-engine`, `src-tauri`), and a LuaJIT worker (`engine/pathtune_worker.lua`) that runs an unmodified copy of Path of Building 2 ("PoB") for all the maths.

**What to do with this document.**

1. Work in priority order: P0, then P1, then P2. Section 9 groups the work into releases. Finish and test one release before starting the next.
2. Find the matching code before you change anything. Line numbers come from the 1.4.0 source and will drift. Search for the function or text named in each item.
3. Never edit anything in `vendor/PathOfBuilding-PoE2/`. Fix PathTune's own code around it.
4. Reproduce each bug first. Then add a regression test that fails before your fix and passes after it.
5. Do not invent game numbers, recipes, prices or boss damage. Read them from PoB's data. If PoB does not have a number, say so on screen.
6. Wire each new engine feature into both `crates/pathtune-server/src/main.rs` and `src-tauri/src/lib.rs`. Keep the calculation drift check at zero.
7. Keep the light default theme and the dark option. Keep the simple view first and the detail behind a click.
8. If you disagree with an item or cannot reproduce it, say so. Do not quietly skip it.
9. When you finish a release, tell the user in plain English what changed and what you did not test.

**How far to trust each claim.** Every item carries one of these labels:

- **[Tested]**: I ran it, either in the app window or against a copy of the 1.4.0 engine.
- **[Code]**: I read it in the source but did not run it.
- **[Opinion]**: a design judgement.

"Likely cause" lines are [Code] unless marked otherwise.

**The test build.** Most numbers come from one build, called "the test build" here:

- Level 85 Duelist, Master at Arms, using Cyclone with a two-handed sword.
- 120 passive points spent out of 124.
- Wearing The Leviathan, a unique body armour that locks Lightning Resistance at 0%.
- Boss preset "Pinnacle Boss".

| Main skill | DPS | Effective HP (eHP) | Life | Biggest physical hit survived | Biggest lightning hit | Free Spirit |
|---|---|---|---|---|---|---|
| Cyclone | 30,529 | 9,491 | 2,249 | 3,115 | 4,346 | 3 of 130 |
| Eviscerate | 32,356 | 9,491 | same | same | same | same |

Numbers below use Cyclone unless stated. The user can give you the build file. Your own tests should use a fixture with no personal data in it.

---

## 2. The short version

- **The maths is good.** PathTune's numbers match PoB, item previews are exact, and it is fast.
- **The advice on top is not reliable yet.** Several lists look like "best options" but only score the first few in alphabetical or random order. The best choice is often never tested.
- **Some features give wrong or unsafe results.** Refund previews always say "no change". A broken import damages the session. The meta guides are placeholder builds. Compare can turn a good change into "65% less damage".
- **The user's main question has no answer in the app.** "Why do I die to bosses in one or two hits, and what should I fix first?" is not something PathTune can handle today.

If you only do five things: B01, B02, B03, B04 and B05.

---

## 3. How the two journeys went

### Journey 1: work out a new build

I tried this as a Sorceress using Spark, and through the meta guides. [Tested unless marked]

| Step | What happened | Result |
|---|---|---|
| Open the app with a blank build | The welcome card offers connect, import and browse guides. It does not offer "start a new build and help me". | Gap [Code] |
| Choose a meta guide | Six guides, and all are near-empty sample builds (B03). None for Witch, Shadow, Huntress or Druid. | **Stuck** |
| Choose class and ascendancy | Works. In the code, changing class wipes the tree with no question first (B17). | Risky |
| Choose a main skill | 588 names in alphabetical order, including monster and item-only skills. "Spark" appears twice (B12). | **Stuck** |
| Add the skill | The gem arrives at level 18 even on a level 30 character. It needs level 78 (B11). | Wrong numbers |
| Choose supports | The app's top pick gave +24%. Three supports it never tested gave +41% to +62% (B06). | Wrong advice |
| Plan the tree | The heatmap found Elemental Force: +68.0% promised, +68.0% received. But it took three Strength nodes on a character short of Intelligence (B13). | Half good |
| Find a weapon | Trade search for an empty weapon slot had no stats in it (B09). The unique list showed maces and swords to a caster (B07). | **Stuck** |
| Plan leveling stages | A new stage is empty: 0 points and 0 skills. No leveling plan is built. | **Stuck** |
| Set a budget | Trade search has an optional price limit. Nothing plans a whole budget. | Gap |
| Export to the in-game planner | Works for tree, skills and gear. No level ranges, order or runes. | Good base |

**Verdict:** a player who already knows the build can enter it. A player who wants help finding one cannot get there.

### Journey 2: improve an existing build

I used copies of the test build. [Tested unless marked]

| Step | What happened | Result |
|---|---|---|
| Load the build | Fast and correct. Save and load again gives the same numbers. | Good |
| Ask "why do I die to bosses?" | Falls through to a general summary. No rule covers dying, bosses or survival (B15). | **Stuck** [Code] |
| Ask what to upgrade first | Names the ring that supplies all of the build's mana leech (B14). | Wrong advice |
| Try a tree refund | Every refund says "no change" (B01). | **Wrong** |
| Try a support swap | The app scores supports as an extra gem, not a swap (B08). | Misleading |
| Try a unique | The preview is exact. It gives no warning when Spirit goes from 3 to -27 (B10). | Half good |
| Look for an anoint | Only 75 of 1,044 passives are scored, and some cannot be anointed at all (B07). | Wrong advice |
| Fill rune sockets | Counts empty sockets as full (B16). | Wrong advice |
| Compare before and after | Said "65.5% less DPS" for a copy that was better. The two builds had different main skills and settings (B04). | **Wrong** |
| Save | Not pressed, to protect the user's files. The header said "Saved" while the file on disk was different (B05). | Risky |

**Verdict:** checking one item you already have works very well. Finding what to change does not.

---

## 4. Re-check of the 15 earlier findings

| # | Earlier finding | Now | See |
|---|---|---|---|
| 1 | Refund preview always shows no change | Confirmed, exact cause found, fix proven in a copy | B01 |
| 2 | Support list only scores the first 35 alphabetically | Confirmed | B06 |
| 3 | Unique list only scores the first 25 found | Confirmed. The set also changes between runs | B07 |
| 4 | Uniques show old and new versions of a line together | Confirmed. 299 of 499 uniques have version or variant lines | B18 |
| 5 | "Saved" shown when the file is different | Confirmed. Likely causes found in the code | B05 |
| 6 | Rune sockets counted wrongly | Confirmed | B16 |
| 7 | Supports tested as extra gems, not swaps | Confirmed | B08 |
| 8 | No warning when Spirit goes negative | Confirmed in the engine | B10 |
| 9 | "Weakest slot" ignores leech and sustain | Confirmed | B14 |
| 10 | Leviathan stacks assumed at maximum without saying so | Confirmed | B19 |
| 11 | No way to rank by biggest hit survived | Confirmed. Asking for it silently returns the DPS list | F01 |
| 12 | Ask box cannot answer "why do I die?" | Confirmed | B15 |
| 13 | Unspent passive points not shown | Confirmed | B20 |
| 14 | Text reads "Atalui's Bloodletting (in )" | Confirmed | B20 |
| 15 | No anoint ranking | **Changed.** A ranking exists, but it tests only 75 and by DPS only | B07 |

---

## 5. Bugs (B01–B23)

- **B01 (P0):** Refunding a passive always previews as "no change" — `engine/pathtune_worker.lua` sends `override = { remNodes = rem }` instead of `removeNodes = rem` (`CalcSetup.lua:1119,1150`).
- **B02 (P0):** Broken XML import (`hello`, truncated XML, wrong root tag) corrupts the live worker session (`~~temp~~`, `export_xml` fails with `Common.lua:684`, subsequent loads drift). Validate XML in Rust + post-load `export_xml` check + worker respawn/rollback before updating `active_xml`.
- **B03 (P0):** Meta guides are near-empty test fixtures labeled `"✓ Patch Verified"`. Remove them from `guides/catalog.json` (keep golden fixtures for tests only), add a quality gate in `guides.rs`, relabel `"Tree version matches"`, and show an honest empty state with `"Paste a guide link"`.
- **B04 (P0):** Compare mixes different main skills and config settings (`65.5% less DPS`) and compares raw item strings (`15 gear slots differ`). Default to `"Same test conditions"` (syncing main skill, weapon set, boss preset, and config onto a temp copy of reference), offer `"As saved"`, suppress DPS verdict if skill exists on only one side, and compare normalized item properties.
- **B05 (P0):** `"Saved"` shown when build differs from disk (`bootstrap()` matches by name only; Undo/Redo omit `markDirty()`; overwrite without prompt; non-atomic `fs::write`; permanent delete). Track saved state by normalized XML content hash, prompt before overwriting another file, write atomically with `.bak` backup, and move deleted builds to Trash/Recycle Bin.
- **B06 (P1):** `"Best supports"` scores only first 35 alphabetically (`list_gems_ranked` & `coach_analyze`), missing `Zerphi's Infamy (+55.4%)`, `Esh's Radiance (+61.8%)`, `Elemental Penetration (+60%)`. Score all compatible supports with progress/caching and `"Checked N of N"`.
- **B07 (P1):** Unique (`25` in random `pairs()` order, showing incompatible weapon classes), Anoint (`75` of `1,044`, including non-anointable passives lacking `node.recipe`), Rune (`50`), and Corruption (`35` random) lists are truncated in arbitrary/random order. Filter first (slot/weapon compatibility, `node.recipe` exists, base tags), score all deterministically, sort, and allow ranking by DPS, eHP, or Biggest Hit.
- **B08 (P1):** Supports are scored as an extra 7th/8th/9th gem instead of swaps when sockets are full. Test 1-for-1 swaps (`"Replace X with Y: +Z%"`) when full, and block/flag gems past the socket limit.
- **B09 (P1):** Trade search on empty weapon fails because `findFirstBaseOfType` returns `Metadata/Items/...` key instead of `binfo.name`; impossible stats (`Attack Speed` on rings/helmets/amulets/body); missing slot-valid stats (`+Melee Skills` on gloves/amulets, `Armour applies to Elemental Damage`); silent `"Standard"` league fallback.
- **B10 (P1):** No red warning (and still labeled `"Upgrade"`) when equipping an item makes Free Spirit negative (`3 -> -27`), breaks attributes, uncaps resists, or breaks main-skill mana cost.
- **B11 (P1):** `newGemInstance` defaults to level 18 regardless of character level (needs level 78). Pick highest gem level allowed by character level & attributes.
- **B12 (P1):** Active skill picker shows 588 unsorted names including hidden/item-triggered duplicates (`SkillGemUniqueEarthboundTriggeredSpark`). Filter to real player gems, group by weapon/type, hide unusable skills by default with `"Show all"`.
- **B13 (P1):** Auto-allocated travel attribute nodes default to Strength even when Intelligence/Dexterity is short. Pick unmet requirement attribute first, else main skill attribute.
- **B14 (P1):** `"Weakest slot"` and coach mana check ignore Mana Leech (`30.9/s -> 0`), regeneration, resistances, Spirit, attributes, and movement speed. Never call a sustain-critical slot weakest.
- **B15 (P1):** `ask.rs` substring matching (`"setup"` matches `"set"`; Weapon Set III reported as I; no rules for dying/bosses/damage/budget/mana). Match whole words and expand grounded answers.
- **B16 (P1):** Rune sockets count `runeModLines` instead of `Rune:` slots (`2x same rune` counted as `1`; `Rune: None` or `Bonded:` multi-line counted wrongly).
- **B17 (P1):** `delete_group` shifts main skill when deleting above `mainSocketGroup`; changing Class wipes tree with no confirmation; replacing disabled gem enables it.
- **B18 (P2):** Uniques show legacy and current variant lines simultaneously (`299 of 499` uniques). Select latest variant by default + offer variant picker.
- **B19 (P2):** Hidden combat assumptions (`Rage = 0`, `Leviathan Scales = 10`, Boss preset vs Max Hit). Surface via `F04`.
- **B20 (P2):** Wording & counts (`"120 of 124 (4 to spend)"`, impossible point total vs level warning, empty group label `"(in )"`, `"0.00% Verified"` -> `"Matches Path of Building"`, strip developer jargon from player screens, fix 0-DPS power report tip and unknown-stat error).
- **B21 (P2):** Item Crafter offers & accepts impossible mods (`174 of 180` invalid on `Tasalian Greaves`, missing Movement Speed; accepts 6-socket +5 melee boots). Filter by base tags & iLvl, enforce 3P/3S + 1 per mod group + `socketLimit`, optional badged `"Fantasy item"` toggle.
- **B22 (P2):** Item paste edge cases (bare stat line silently assumes Helmet; Jewel paste fails with `"Unknown target slot: Jewel"`; unrecognized lines silently dropped; raw Lua stack traces shown to user).
- **B23 (P2):** Screen behaviour (switching tabs preserves old scroll position instead of starting at top; tall header on scroll; Compare loading state; My Builds count stale until opened; zoomed-out tree label overlap; Party raw code boxes vs common buff checkboxes; note that `pobb.in` upload is public).

---

## 6. Improvements (F01–F11) & Release Plan

- **F01:** Rank by `"Biggest Hit Survived"` (Physical, Fire, Cold, Lightning, Chaos, and Weakest of these) across Tree, Uniques, Anoints, and Trade.
- **F02:** `"Why Do I Die to Bosses?"` diagnostic & 3-best-fixes page (with optional user-entered hit size check — never invent boss damage numbers).
- **F03:** `"What Should I Buy Next With This Budget?"` planner (free fixes first -> runes/anoints -> price-capped slot searches).
- **F04:** Clickable `"Assumes:"` strip beneath DPS/eHP + Compare assumption strips + Worst/Typical/Best user-configurable presets.
- **F05:** `"Checked N of N"` completeness indicator on every ranked list.
- **F06:** Self-explaining Undo (`"Undo: equipped The Leviathan"`) + 10-step history list.
- **F07:** 1-gem and 2-gem Support Swap Finder.
- **F08:** `"Spend My Points"` multi-node tree helper (add + optional legal refunds).
- **F09:** 8-step Guided New Build wizard.
- **F10:** Auto-generated Leveling Stages + `level_interval` & notes `.build` planner export.
- **F11:** `"Try Changes"` multi-edit sandbox (`Apply all` / `Save as copy` / `Discard`).

### Meta-Invariant Tests Required
1. **Promise equals result** (tree allocate & refund, item equip, support add/swap, anoint).
2. **Full scan equals list** (top 10 match brute-force scan).
3. **Same list twice** (two fresh engine starts give identical rankings).
4. **Bad input is harmless** (broken XML leaves prior build vitals & `export_xml` intact).
5. **Compare with itself** (build vs copy with another skill under `"Same test conditions"` shows 0% diff and 0 gear diffs).
