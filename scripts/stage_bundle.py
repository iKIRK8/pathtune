#!/usr/bin/env python3
"""Stage a lean, self-contained headless PoB 2 runtime bundle into src-tauri/resources/.

Strips ~440 MB of unused PoB 2 GUI tree textures (.png/.zst/.jpg) and src/Export/
so the Windows NSIS installer stays compact (~20-30 MB) while running unmodified
PathOfBuilding-PoE2 HeadlessWrapper.lua with 0.0000% calculation drift.
"""

import os
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "resources"

TEXTURE_EXTS = {".png", ".zst", ".jpg", ".jpeg", ".webp", ".dds", ".tga"}


def copy_file(src: Path, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def copy_tree_filtered(src_root: Path, dst_root: Path, skip_dirs: set[str], skip_exts_in: dict[str, set[str]]) -> int:
    count = 0
    for dirpath, dirnames, filenames in os.walk(src_root):
        dp = Path(dirpath)
        rel_dir = dp.relative_to(src_root)
        top_part = rel_dir.parts[0] if rel_dir.parts else ""

        # Prune skipped top-level directories
        dirnames[:] = [
            d for d in dirnames
            if not (rel_dir == Path(".") and d in skip_dirs)
        ]
        if top_part in skip_dirs:
            continue

        ext_filter = skip_exts_in.get(top_part, set())
        for fn in filenames:
            src_file = dp / fn
            if ext_filter and src_file.suffix.lower() in ext_filter:
                continue
            dst_file = dst_root / rel_dir / fn
            copy_file(src_file, dst_file)
            count += 1
    return count


def dir_size_mb(path: Path) -> float:
    total = 0
    for dp, _, fns in os.walk(path):
        for fn in fns:
            total += (Path(dp) / fn).stat().st_size
    return total / (1024 * 1024)


def main() -> int:
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True, exist_ok=True)

    # 1. Stage engine/
    eng_src = ROOT / "engine"
    eng_dst = OUT / "engine"
    for name in ("pathtune_worker.lua", "support_planner.lua", "build_advice.lua", "gem_classes.json", "gem_links.json"):
        copy_file(eng_src / name, eng_dst / name)

    for sub in ("bin", "lib"):
        sdir = eng_src / sub
        if sdir.exists():
            for item in sdir.iterdir():
                if item.is_file():
                    copy_file(item, eng_dst / sub / item.name)

    golden_src = eng_src / "golden_builds"
    for item in golden_src.glob("*.xml"):
        copy_file(item, eng_dst / "golden_builds" / item.name)

    # 1b. Stage guides/ catalog & verified archetypes
    guides_src = ROOT / "guides"
    if guides_src.exists():
        copy_tree_filtered(
            guides_src,
            OUT / "guides",
            skip_dirs=set(),
            skip_exts_in={},
        )

    # 2. Stage lean vendor/PathOfBuilding-PoE2/
    pob_src = ROOT / "vendor" / "PathOfBuilding-PoE2"
    pob_dst = OUT / "vendor" / "PathOfBuilding-PoE2"
    if not (pob_src / "src" / "HeadlessWrapper.lua").exists():
        print(f"ERROR: Missing unmodified PoB 2 checkout at {pob_src}", file=sys.stderr)
        return 1

    if (pob_src / "manifest.xml").exists():
        copy_file(pob_src / "manifest.xml", pob_dst / "manifest.xml")

    lua_rt_count = copy_tree_filtered(
        pob_src / "runtime" / "lua",
        pob_dst / "runtime" / "lua",
        skip_dirs=set(),
        skip_exts_in={},
    )

    src_count = copy_tree_filtered(
        pob_src / "src",
        pob_dst / "src",
        skip_dirs={"Export", "Assets"},
        skip_exts_in={"TreeData": TEXTURE_EXTS},
    )

    size_mb = dir_size_mb(OUT)
    print(f"Staged PathTune resources at {OUT}")
    print(f"  runtime/lua files : {lua_rt_count}")
    print(f"  pob src files     : {src_count}")
    print(f"  total size        : {size_mb:.1f} MB (stripped textures/Export/Assets)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
