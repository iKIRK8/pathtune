# PathTune

**PathTune** is a free, open-source (**MIT License**) desktop build optimization workbench for **Path of Exile 2**. It puts a calm, neutral, non-intimidating interface on top of the **unmodified `PathOfBuildingCommunity/PathOfBuilding-PoE2` LuaJIT engine** so every DPS, eHP, resistance, Spirit, and Max Hit number matches classic Path of Building 2 with **0.0000% drift**.

> **Zero Re-Implemented Math:** PathTune never approximates PoE 2 mechanics in JavaScript or Rust. Every calculation runs directly inside the vendored, unmodified PoB 2 engine (`vendor/PathOfBuilding-PoE2`, commit `cce19dd`).

## What it does

- **Optimize Supports (2.1):** picks supports for every skill at once, or for one skill. You choose what the build may spend (Mana, Life, Rage, Glory) and which trade-offs you accept. Supports that would break your flow are listed apart, with what they cost you.
- **Spend My Points:** connected passive tree plans for damage, survival or both, with refunds if you allow them.
- **Item check:** paste a Path of Exile 2 item and see damage, survival, resistances, Spirit and Mana before you equip it.
- **Gear, skills, tree and notes:** a full build editor on top of Path of Building 2, with compare, undo and a local build library.
- **Import and export:** share codes, common build links, raw XML, `.build` files and a read-only account import.
- **Honest numbers:** all damage and defence numbers come from Path of Building 2. If the game text does not say how something works, PathTune says so.

PathTune reads how support gems work from the game's own text. A few of them still need a test in the real game, and the app marks those.

The full feature list is in [docs/POB2_FEATURE_PARITY_MATRIX.md](docs/POB2_FEATURE_PARITY_MATRIX.md). Rules for contributors are in [AGENTS.md](AGENTS.md).

## Architecture

- `vendor/PathOfBuilding-PoE2/` — Unmodified upstream PoB 2 Lua source (**never edited**).
- `engine/bin/luajit` — Pinned LuaJIT 2.1 (`2460b3ff`) supporting PoB 2 1.0 syntax extensions.
- `engine/pathtune_worker.lua` — NDJSON bridge exposing `HeadlessWrapper.lua` over stdin/stdout (with `stdout` isolation and `GetTime` / `zlib` shims).
- `engine/golden_builds/` — 5 authentic PoE 2 builds (`invoker_monk`, `stormweaver_spark`, `deadeye_la`, `titan_warrior`, `witchhunter_xbow`) and `verify_golden_diff.py` (0.0000% diff gate).
- `crates/pathtune-engine/` — Rust supervisor, 512-entry LRU cache, URL/share-code importer, clipboard validator, OAuth 2.1 PKCE contract, and grounded Quick Ask router.
- `crates/pathtune-server/` — Local HTTP API + static UI server (`127.0.0.1:1420`) for fast development and live previewing.
- `src-tauri/` — Windows-first Tauri v2 desktop wrapper exposing the same engine over native IPC.
- `ui/` — Zero-bloat Vite + TypeScript + Vanilla CSS frontend.

## Testing & Verification

```bash
# 0. Small checks that need no build
node tests/verify_item_verdict.ts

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
