# PathTune

**A free Windows app that helps you improve your Path of Exile 2 build, and tells you why.**

PathTune uses the same calculator as Path of Building 2, unchanged, so the numbers match. On top of that it suggests what to change: which supports, which passives, which item next, and what each choice costs you.

![A build in PathTune](docs/images/overview.png)

> **This is a beta.** Some advice will be wrong. Please [tell me](https://github.com/iKIRK8/pathtune/issues/new/choose) when you find something.

## What it can do

- **Pick supports for your skills.** For all of them or just one. You decide what the build may spend and which drawbacks are fine. You see the plan before anything changes.
- **Show where your damage comes from.** What each support, item, passive and buff is worth.
- **Tell you what kills you,** and which fixes help most.
- **Spend passive points,** with refunds if you allow them.
- **Check an item** before you buy or wear it.
- **Compare two builds** and say why one is ahead.
- **Guide a new character** act by act.

![Support plan](docs/images/supports.png)

![Armour, Evasion or Energy Shield](docs/images/defence.png)

## Install

1. Download the newest `PathTune_..._x64-setup.exe` from [Releases](https://github.com/iKIRK8/pathtune/releases).
2. Run it. The installer is not signed, because a signing certificate costs money. Windows may warn you: click **More info**, then **Run anyway**. If you would rather not, you can read the code and build it yourself.

## Bring in your build

**Your own character**

1. In Path of Building 2, open a build, click **Import/Export Build**, then **Authorize with Path of Exile**. Pick your character and import both the passive tree and the items and skills.
2. Click **Save** there.
3. In PathTune, click **Load Newest From PoB 2**.

New gear? Import and save in Path of Building again, then click the same button. PathTune only reads those files and never changes them. If you do not see the button, copy the code from Path of Building and paste it under **Import My Build**.

**Any other build:** paste a pobb.in or maxroll link, or a Path of Building 2 code, or open a file.

**Why no account sign-in?** Every app needs its own approval from Grinding Gear Games, and they are not taking new apps right now. I hope to add it when they do.

## Good to know

- PathTune does not touch the game, its files or your account.
- No accounts, no ads, no tracking. [What it contacts, and when](CREDITS.md#privacy).
- Some support gems have rules the game text does not explain. PathTune marks those "Further testing needed". If you know how one works, [send it in](https://github.com/iKIRK8/pathtune/issues/new?template=gem-test.yml).
- AI tools were used to write this app. Its numbers come from Path of Building and are checked against it before every release.

## Credits and license

PathTune is built on [Path of Building for Path of Exile 2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) by the Path of Building Community (MIT License). They did not make PathTune and do not support it, so please report problems here, not to them.

Path of Exile 2 and its names, texts, pictures and data belong to Grinding Gear Games. **This product isn't affiliated with or endorsed by Grinding Gear Games in any way.**

PathTune's own code is under the [MIT License](LICENSE). See [CREDITS.md](CREDITS.md) for everything else.

<details>
<summary>For programmers</summary>

- `vendor/PathOfBuilding-PoE2/`: Path of Building 2, never edited
- `engine/`: Lua code that drives it, plus the reviewed support gem labels
- `crates/pathtune-engine/`: Rust library that runs and caches the engine
- `crates/pathtune-server/`: local server for development, `127.0.0.1:1420`
- `src-tauri/`: the Windows app (Tauri 2)
- `ui/`: TypeScript and plain CSS

```bash
npm --prefix ui ci && npm --prefix ui run build
cargo test -p pathtune-engine --release
cargo build --release -p pathtune-server && ./target/release/pathtune-server
python engine/golden_builds/verify_golden_diff.py   # needs the server
python tests/verify_pathtune_live.py                # needs the server and Playwright
```

To build the installer, follow the steps in `.github/workflows/build-windows.yml`. Rules for contributors are in [AGENTS.md](AGENTS.md), and the full feature list is in [docs/POB2_FEATURE_PARITY_MATRIX.md](docs/POB2_FEATURE_PARITY_MATRIX.md).

</details>
