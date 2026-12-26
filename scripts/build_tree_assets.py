#!/usr/bin/env python3
"""Generate compact WebP passive-tree sprite atlases from unmodified PoB 2 TreeData/1_0.

Decodes both BC1 (DXT1) and BC7 DX10 texture arrays via Zstandard (`zstandard` or
`ctypes` `libzstd`) + Pillow's native DDS decoder, and writes:
  - ui/public/tree-assets/1_0/skills_atlas.webp   (all passive, keystone, bonus & jewel icons)
  - ui/public/tree-assets/1_0/frames_atlas.webp   (node frames, BGTree center wheel, 39 class/ascendancy portraits, 68 cluster watermarks)
  - ui/public/tree-assets/1_0/manifest.json

Never modifies vendor/PathOfBuilding-PoE2/.
"""

import ctypes
import ctypes.util
import io
import json
import math
import os
import struct
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TREE_DIR = ROOT / "vendor" / "PathOfBuilding-PoE2" / "src" / "TreeData" / "1_0"
OUT_DIR = ROOT / "ui" / "public" / "tree-assets" / "1_0"

ICON_SHEETS = [
    "skills_128_128_BC1.dds.zst",
    "skills_64_64_BC1.dds.zst",
    "skills_172_172_BC1.dds.zst",
    "skills_176_176_BC1.dds.zst",
    "skills_168_168_BC7.dds.zst",
    "legion_128_128_BC1.dds.zst",
    "legion_64_64_BC1.dds.zst",
    "jewel-sockets_160_164_BC7.dds.zst",
]

# (sheet_filename, max_pixel_dim)
FRAME_AND_BG_SHEETS: list[tuple[str, int]] = [
    ("ascendancy-background_4008_4008_BC7.dds.zst", 512),
    ("ascendancy-background_1500_1500_BC7.dds.zst", 256),
    ("mastery-active-effect_784_776_BC7.dds.zst", 144),
    ("group-background_228_232_BC7.dds.zst", 128),
    ("group-background_216_216_BC7.dds.zst", 112),
    ("group-background_188_188_BC7.dds.zst", 112),
    ("group-background_168_172_BC7.dds.zst", 96),
    ("group-background_168_168_BC7.dds.zst", 96),
    ("group-background_164_164_BC7.dds.zst", 96),
    ("group-background_160_164_BC7.dds.zst", 96),
    ("group-background_112_112_BC7.dds.zst", 84),
    ("group-background_108_108_BC7.dds.zst", 72),
    ("group-background_100_100_BC7.dds.zst", 72),
]

TILE_SIZE = 64
ATLAS_COLS = 28


def _load_zstd_decompressor():
    try:
        import zstandard as zstd  # type: ignore

        dctx = zstd.ZstdDecompressor()

        def decompress_py(data: bytes) -> bytes:
            return dctx.decompress(data, max_output_size=512 * 1024 * 1024)

        return decompress_py
    except ImportError:
        pass

    candidates = [
        ctypes.util.find_library("zstd"),
        "/usr/lib/x86_64-linux-gnu/libzstd.so.1",
        "/lib/x86_64-linux-gnu/libzstd.so.1",
        "/usr/lib/aarch64-linux-gnu/libzstd.so.1",
    ]
    lib = None
    for path in candidates:
        if path and (os.path.exists(path) or not os.path.isabs(path)):
            try:
                lib = ctypes.CDLL(path)
                break
            except OSError:
                continue
    if lib is None:
        raise RuntimeError(
            "Neither Python 'zstandard' nor system 'libzstd' is available. "
            "Install with: pip install zstandard"
        )

    lib.ZSTD_getFrameContentSize.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
    lib.ZSTD_getFrameContentSize.restype = ctypes.c_uint64
    lib.ZSTD_isError.argtypes = [ctypes.c_size_t]
    lib.ZSTD_isError.restype = ctypes.c_uint
    lib.ZSTD_decompress.argtypes = [
        ctypes.c_void_p,
        ctypes.c_size_t,
        ctypes.c_void_p,
        ctypes.c_size_t,
    ]
    lib.ZSTD_decompress.restype = ctypes.c_size_t

    def decompress_ctypes(data: bytes) -> bytes:
        sz = lib.ZSTD_getFrameContentSize(data, len(data))
        if sz in (0xFFFFFFFFFFFFFFFF, 0xFFFFFFFFFFFFFFFE):
            raise RuntimeError("Unknown Zstd frame content size")
        buf = ctypes.create_string_buffer(sz)
        ret = lib.ZSTD_decompress(buf, sz, data, len(data))
        if lib.ZSTD_isError(ret):
            raise RuntimeError(f"ZSTD_decompress failed with code {ret}")
        return buf.raw[:ret]

    return decompress_ctypes


def _block_bytes_for_dxgi(dxgi: int) -> int:
    # BC1 = 70..72 (8 bytes per 4x4 block); BC3/BC5/BC7 = 77..99 (16 bytes per 4x4 block)
    if dxgi in (70, 71, 72):
        return 8
    if dxgi in (76, 77, 78, 82, 83, 84, 97, 98, 99):
        return 16
    return 0


def _slice_byte_size(width: int, height: int, mips: int, block_bytes: int) -> int:
    total = 0
    mw, mh = width, height
    for _ in range(max(1, mips)):
        bw = max(1, (mw + 3) // 4)
        bh = max(1, (mh + 3) // 4)
        total += bw * bh * block_bytes
        mw = max(1, mw // 2)
        mh = max(1, mh // 2)
    return total


def _decode_dds_array_sheet(
    raw: bytes, mapping: dict[str, int], target_max_dim: int, exact_square: bool = False
) -> dict[str, Image.Image]:
    if raw[:4] != b"DDS ":
        raise RuntimeError("Invalid DDS magic")

    _dwSize, _dwFlags, height, width, _pitch, _depth, mip_count = struct.unpack_from("<7I", raw, 4)
    fourcc = raw[84:88]
    if fourcc == b"DX10":
        dxgi, _dim, _misc, array_size, _misc2 = struct.unpack_from("<5I", raw, 128)
        header_end = 148
    else:
        dxgi = 71 if fourcc == b"DXT1" else 0
        array_size = 1
        header_end = 128

    block_bytes = _block_bytes_for_dxgi(dxgi)
    if block_bytes == 0:
        return {}

    stride = _slice_byte_size(width, height, mip_count, block_bytes)
    if len(raw) < header_end + stride * array_size:
        stride = _slice_byte_size(width, height, 1, block_bytes)

    mip0_bytes = max(1, (width + 3) // 4) * max(1, (height + 3) // 4) * block_bytes

    # Prepare reusable 1-slice, 1-mip DDS header for Pillow's fast C DDS decoder
    single_hdr = bytearray(raw[:header_end])
    struct.pack_into("<I", single_hdr, 28, 1)  # mipMapCount = 1
    if header_end == 148:
        struct.pack_into("<I", single_hdr, 140, 1)  # arraySize = 1
    hdr_bytes = bytes(single_hdr)

    out: dict[str, Image.Image] = {}
    for key, pos_data in mapping.items():
        crop_box = None
        if isinstance(pos_data, (int, float)):
            slice_idx = int(pos_data) - 1
        elif isinstance(pos_data, list) and len(pos_data) >= 5:
            cx, cy, cw, ch, stack_idx = (
                int(pos_data[0]),
                int(pos_data[1]),
                int(pos_data[2]),
                int(pos_data[3]),
                int(pos_data[4]),
            )
            slice_idx = stack_idx - 1
            if cw > 0 and ch > 0 and (cx != 0 or cy != 0 or cw != width or ch != height):
                crop_box = (
                    max(0, cx),
                    max(0, cy),
                    min(width, cx + cw),
                    min(height, cy + ch),
                )
        else:
            continue

        if slice_idx < 0 or slice_idx >= array_size:
            continue
        off = header_end + slice_idx * stride
        if off + mip0_bytes > len(raw):
            continue
        dds_slice = hdr_bytes + raw[off : off + mip0_bytes]
        with Image.open(io.BytesIO(dds_slice)) as im:
            rgba = im.convert("RGBA")
        if crop_box and crop_box[2] > crop_box[0] and crop_box[3] > crop_box[1]:
            rgba = rgba.crop(crop_box)

        if exact_square:
            if rgba.width != target_max_dim or rgba.height != target_max_dim:
                rgba = rgba.resize((target_max_dim, target_max_dim), Image.Resampling.LANCZOS)
        else:
            hi = max(rgba.width, rgba.height)
            if hi > target_max_dim:
                scale = target_max_dim / float(hi)
                nw = max(1, int(round(rgba.width * scale)))
                nh = max(1, int(round(rgba.height * scale)))
                rgba = rgba.resize((nw, nh), Image.Resampling.LANCZOS)
        out[key] = rgba

    return out


def _pack_shelf_sprites(
    sprites: dict[str, Image.Image], atlas_width: int = 2048, pad: int = 2
) -> tuple[Image.Image, dict[str, list[int]]]:
    # Sort tallest first for tight shelf packing
    items = sorted(sprites.items(), key=lambda kv: (-kv[1].height, -kv[1].width, kv[0]))
    placements: dict[str, tuple[int, int, int, int]] = {}
    cur_x = pad
    cur_y = pad
    row_h = 0

    for key, img in items:
        w, h = img.width, img.height
        if cur_x + w + pad > atlas_width:
            cur_y += row_h + pad
            cur_x = pad
            row_h = 0
        placements[key] = (cur_x, cur_y, w, h)
        cur_x += w + pad
        if h > row_h:
            row_h = h

    total_h = max(64, cur_y + row_h + pad)
    atlas = Image.new("RGBA", (atlas_width, total_h), (0, 0, 0, 0))
    rects: dict[str, list[int]] = {}
    for key, img in items:
        x, y, w, h = placements[key]
        atlas.paste(img, (x, y))
        rects[key] = [x, y, w, h]

    return atlas, rects


def main() -> int:
    tree_json = TREE_DIR / "tree.json"
    if not tree_json.is_file():
        print(f"ERROR: Missing {tree_json}", file=sys.stderr)
        return 1

    decompress = _load_zstd_decompressor()
    with open(tree_json, "r", encoding="utf-8") as f:
        tree_data = json.load(f)
    dds_coords: dict[str, dict[str, int]] = tree_data.get("ddsCoords", {})

    # 1. Skill, Keystone, Campaign Bonus & Jewel Icons (uniform 64x64 grid)
    icon_tiles: dict[str, Image.Image] = {}
    for sheet_name in ICON_SHEETS:
        sheet_path = TREE_DIR / sheet_name
        mapping = dds_coords.get(sheet_name)
        if not sheet_path.is_file() or not mapping:
            continue
        raw = decompress(sheet_path.read_bytes())
        decoded = _decode_dds_array_sheet(raw, mapping, TILE_SIZE, exact_square=True)
        added = 0
        for k, img in decoded.items():
            if k not in icon_tiles:
                icon_tiles[k] = img
                added += 1
        print(f"Icons  {sheet_name:44s} -> +{added:3d} icons")

    if not icon_tiles:
        print("ERROR: No skill icons decoded!", file=sys.stderr)
        return 1

    sorted_icons = sorted(icon_tiles.keys())
    rows = math.ceil(len(sorted_icons) / ATLAS_COLS)
    skills_atlas = Image.new("RGBA", (ATLAS_COLS * TILE_SIZE, rows * TILE_SIZE), (0, 0, 0, 0))
    icons_map: dict[str, list[int]] = {}
    for i, key in enumerate(sorted_icons):
        col = i % ATLAS_COLS
        row = i // ATLAS_COLS
        skills_atlas.paste(icon_tiles[key], (col * TILE_SIZE, row * TILE_SIZE))
        icons_map[key] = [col, row]

    # 2. Ornate PoE 2 Node Frames, BGTree Center Wheel, 39 Class/Ascendancy Portraits & 68 Cluster Watermarks
    frame_sprites: dict[str, Image.Image] = {}
    for sheet_name, max_dim in FRAME_AND_BG_SHEETS:
        sheet_path = TREE_DIR / sheet_name
        mapping = dds_coords.get(sheet_name)
        if not sheet_path.is_file() or not mapping:
            continue
        raw = decompress(sheet_path.read_bytes())
        decoded = _decode_dds_array_sheet(raw, mapping, max_dim, exact_square=False)
        added = 0
        for k, img in decoded.items():
            if k not in frame_sprites:
                frame_sprites[k] = img
                added += 1
        print(f"Frames {sheet_name:44s} -> +{added:3d} sprites (max {max_dim}px)")

    frames_atlas, frames_map = _pack_shelf_sprites(frame_sprites, atlas_width=2048, pad=2)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    skills_path = OUT_DIR / "skills_atlas.webp"
    frames_path = OUT_DIR / "frames_atlas.webp"
    skills_atlas.save(skills_path, "WEBP", quality=84, method=4)
    frames_atlas.save(frames_path, "WEBP", quality=84, method=4)

    manifest = {
        "tileSize": TILE_SIZE,
        "cols": ATLAS_COLS,
        "rows": rows,
        "count": len(sorted_icons),
        "atlas": "/tree-assets/1_0/skills_atlas.webp",
        "framesAtlas": "/tree-assets/1_0/frames_atlas.webp",
        "framesCount": len(frames_map),
        "icons": icons_map,
        "frames": frames_map,
    }
    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")

    print(
        f"Wrote {skills_path.name} ({skills_path.stat().st_size / (1024 * 1024):.2f} MB, {len(sorted_icons)} icons)"
    )
    print(
        f"Wrote {frames_path.name} ({frames_path.stat().st_size / (1024 * 1024):.2f} MB, {len(frames_map)} frames/backgrounds, {frames_atlas.width}x{frames_atlas.height})"
    )
    print(f"Wrote {manifest_path.name} ({manifest_path.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
