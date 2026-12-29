# Credits and legal notes

**This product isn't affiliated with or endorsed by Grinding Gear Games in any way.**

PathTune is a free fan project. It costs nothing, has no ads and sells nothing.

## Path of Building Community
Every damage and defence number comes from [Path of Building for Path of Exile 2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2), included unchanged under the MIT License. Copyright (c) 2016 David Gowor and contributors. Its full license file, which also covers LuaJIT, lua-utf8 and the other parts it uses, is in `vendor/PathOfBuilding-PoE2/LICENSE.md` and in the `licenses` folder of the installed app.

The Path of Building Community did not make PathTune and does not support it. Please report PathTune problems [here](https://github.com/iKIRK8/pathtune/issues), not to them.

## Grinding Gear Games
Path of Exile and Path of Exile 2 are trademarks of Grinding Gear Games. The names, texts, passive tree pictures and game data in this project belong to them. They are used only to help players plan characters, are **not** covered by PathTune's MIT License, and may not be used commercially. If Grinding Gear Games asks for something to be removed, it will be removed.

PathTune does not touch the game, its files or its memory, sends no key presses to it, and does not sign in to player accounts. It reads the clipboard only when you paste or press a paste button.

## Facts
Some facts about gems were checked on [poe2db.tw](https://poe2db.tw). Each one is listed with its link in `engine/gem_review/web_facts.json`.

## Other open-source parts
- zlib, Copyright (C) Jean-loup Gailly and Mark Adler (zlib License).
- Tauri and the Rust libraries it needs. `scripts/stage_bundle.py` collects their license texts into `licenses/RUST-LIBRARIES.txt` for every installer.

## Privacy
PathTune has no accounts, no tracking and no server of its own. Builds are saved on your computer.

| When | What it contacts |
|---|---|
| It starts | GitHub, for a new version, new guides and newer Path of Building data. repoe-fork.github.io, for the number of the newest game version. |
| You load a build link | The website in that link |
| You press the button to make a pobb.in link | pobb.in, which gets your build. Anyone with the link can open it. |
| You press a trade search or report button | Your own browser opens the page |

PathTune also looks in your Path of Building 2 builds folder on this computer, to list your newest builds. It only reads the builds, and sends none of it anywhere.

Like any website, these can see your internet address. PathTune sends its name and version with each request.
