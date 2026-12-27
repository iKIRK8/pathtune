# PathTune — Agent & Model Workspace Instructions

When working on **PathTune** (especially **Gemini Neon** and **Gemini Helium**), read these specifications first:

1. **[docs/NEON_V1_3_HANDOFF.md](docs/NEON_V1_3_HANDOFF.md)** — **Active Phase 5 (`v1.2.0-beta` → `v1.3.0`) implementation blueprint**, including root-cause bugfixes for Official PoE 2 Trade Upgrade Finder (`Weapon 1` weights, `trade2` URL format, Tauri external browser launch), Unique Fixed-Resistance awareness (*The Leviathan* `OVERRIDE = 0`), Freshness-Gated Community Guides, Selective PoE 2 Re-Sync, Canvas Jewel Socketing, and *Fix My Build* Coach.
2. **[docs/POB2_FEATURE_PARITY_MATRIX.md](docs/POB2_FEATURE_PARITY_MATRIX.md)** — Complete 11-domain Path of Building 2 vs. PathTune feature checklist, 3-layer progressive-disclosure UX rules, and locked product decisions.
3. **[docs/NEON_PRODUCTION_HANDOFF.md](docs/NEON_PRODUCTION_HANDOFF.md)** — Historical Phases 1–4 (`v0.2.0` → `v1.0`) baseline spec.

## Hard Invariants

- **Never modify `vendor/PathOfBuilding-PoE2/`** (pinned at commit `cce19dded62c037ef570ebbcb7080dc18adb83cb`; LuaJIT 2.1 pinned at `2460b3ff93a1c955de3d62cfc825de7d68dc272e`). All PoE 2 calculations must come directly from unmodified PoB 2 (`0.0000%` max drift verified by `engine/golden_builds/verify_golden_diff.py`).
- **Preserve Soft Paper Light as default theme** (`--bg-canvas: #e1e4e9`, `--bg-surface: #ebedf1`, `--text-primary: #21252e` — never harsh `#ffffff` white) alongside the **Dark Neutral** toggle.
- **100% Capability, 3-Layer Progressive Disclosure:** Replicate all core Path of Building 2 workflows (full ~4,000-node in-game Passive Tree replica, *My Builds* local `.xml` library with optional safe-copy import from classic PoB 2 + custom folder setting, Unified Progression Loadout switcher, DPS-ranked Gem & Unique pickers, Visual Rare Crafter, Side-by-Side Build Compare, full `Calcs` source tables, and Weighted PoE 2 Trade Upgrade Finder) without dumping engineering clutter onto Layer 1.
- **Dual Transport Parity:** Wire every new `pathtune-engine` capability into both `crates/pathtune-server/src/main.rs` (HTTP) and `src-tauri/src/lib.rs` (Tauri v2 IPC).
