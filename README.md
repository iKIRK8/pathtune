# PathTune

**PathTune** is a free, open-source (**MIT License**) desktop build optimization workbench for **Path of Exile 2**. It puts a calm, neutral, non-intimidating interface on top of the **unmodified `PathOfBuildingCommunity/PathOfBuilding-PoE2` LuaJIT engine** so every DPS, eHP, resistance, Spirit, and Max Hit number matches classic Path of Building 2 with **0.0000% drift**.

> **Zero Re-Implemented Math:** PathTune never approximates PoE 2 mechanics in JavaScript or Rust. Every calculation runs directly inside the vendored, unmodified PoB 2 engine (`vendor/PathOfBuilding-PoE2`, commit `cce19dd`).

## Highlights

- **Calm Neutral Desktop Workbench:** Dark Neutral default with an in-app Light Neutral toggle, Tufte hairline ledger, Miller 4-chunk vital metrics, and zero visual clutter.
- **3-Second Item Check (`Ctrl+V`):** Paste any copied PoE 2 item (`Item Class:` / `Rarity:`) for instant non-mutating DPS/eHP/resistance/Spirit deltas powered by PoB 2's own `GetMiscCalculator()`, backed by a 512-entry LRU cache (`<1ms` warm previews).
- **Weakest Gear Slot Ranking:** Simulates removing each equipped item via PoB 2 to highlight the lowest-impact upgrade targets.
- **Authentic Passive Tree & Smart Config:** Interactive canvas built from real PoB 2 node coordinates and `varControls` relevance/active-source badges (e.g., *"Already active from: Constant Gale"*), plus live Custom Modifiers.
- **Full Classic PoB 2 & In-Game Interoperability:** URL-safe Base64/zlib share-code import/export, raw XML export, and PoE 2 in-game `.build` planner JSON via `Modules/BuildExportPoE2.lua`.
- **Self-Healing Worker Supervisor:** Rust supervises the persistent LuaJIT worker process and automatically respawns and reloads your active build if the worker ever crashes.

## Architecture

- `vendor/PathOfBuilding-PoE2/` — Unmodified upstream PoB 2 Lua source (**never edited**).
- `engine/bin/luajit` — Pinned LuaJIT 2.1 (`2460b3ff`) supporting PoB 2 1.0 syntax extensions.
- `engine/pathtune_worker.lua` — NDJSON bridge exposing `HeadlessWrapper.lua` over stdin/stdout (with `stdout` isolation and `GetTime` / `zlib` shims).
- `engine/golden_builds/` — 5 authentic PoE 2 builds (`invoker_monk`, `stormweaver_spark`, `deadeye_la`, `titan_warrior`, `witchhunter_xbow`) and `verify_golden_diff.py` (0.0000% diff gate).
- `crates/pathtune-engine/` — Rust supervisor, 512-entry LRU cache, share-code codec, clipboard validator, OAuth 2.1 PKCE contract, and grounded Quick Ask router.
- `crates/pathtune-server/` — Local HTTP API + static UI server (`127.0.0.1:1420`) for fast development and live previewing.
- `src-tauri/` — Windows-first Tauri v2 desktop wrapper exposing the same engine over native IPC.
- `ui/` — Zero-bloat Vite + TypeScript + Vanilla CSS frontend.

## Testing & Verification

```bash
# 1. Rust unit tests (share codes, 5 Golden Builds, SIGKILL crash recovery, <1ms LRU cache)
cargo test -p pathtune-engine -- --test-threads=1

# 2. Build frontend & server
npm --prefix ui install && npm --prefix ui run build
cargo build --release -p pathtune-server

# 3. Run server & verify 0.0000% diff against standalone PoB 2
./target/release/pathtune-server &
python3 engine/golden_builds/verify_golden_diff.py --server http://127.0.0.1:1420

# 4. Run full-stack Playwright E2E checks
python3 tests/verify_pathtune_live.py
```

## Building the Windows Desktop App (`.exe` / NSIS)

```bash
# Requires Rust, Node.js 22+, and WebView2 / Visual Studio Build Tools on Windows
npx @tauri-apps/cli@2 build
```

Bundle `engine/bin/luajit.exe` (or PoB 2's `runtime/lua51.dll` + `lua-utf8.dll` + `zlib1.dll`), `engine/pathtune_worker.lua`, `engine/golden_builds/`, and `vendor/PathOfBuilding-PoE2/src/` alongside the packaged app resources.

## Attribution & License

Released under the **MIT License** (see [LICENSE](LICENSE)).

PathTune embeds and credits [**PathOfBuildingCommunity/PathOfBuilding-PoE2**](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT License) for all Path of Exile 2 calculations, item parsing, and `.build` export logic.
