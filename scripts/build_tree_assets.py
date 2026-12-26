#!/usr/bin/env python3
"""Generate compact WebP skill-icon sprite atlas from unmodified PoB 2 TreeData/1_0.

Decompresses BC1 (DXT1) DX10 texture arrays via `zstandard` (preferred, Windows CI)
or `ctypes` `libzstd.so.1` (Linux fallback), decodes mip-0 4x4 blocks into 64x64 RGBA
tiles, and writes:
  - ui/public/tree-assets/1_0/skills_atlas.webp
  - ui/public/tree-assets/1_0/manifest.json

Never modifies vendor/PathOfBuilding-PoE2/.
"""

import ctypes
import ctypes.util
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

TARGET_SHEETS = [
    "skills_64_64_BC1.dds.zst",
    "skills_128_128_BC1.dds.zst",
    "skills_172_172_BC1.dds.zst",
    "skills_176_176_BC1.dds.zst",
    "legion_128_128_BC1.dds.zst",
]

TILE_SIZE = 64
ATLAS_COLS = 28


def _load_zstd_decompressor():
    try:
        import zstandard as zstd  # type: ignore

        dctx = zstd.ZstdDecompressor()

        def decompress_py(data: bytes) -> bytes:
            return dctx.decompress(data, max_output_size=256 * 1024 * 1024)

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
        if sz == 0xFFFFFFFFFFFFFFFF or sz == 0xFFFFFFFFFFFFFFFE:
            raise RuntimeError("Unknown Zstd frame content size")
        buf = ctypes.create_string_buffer(sz)
        ret = lib.ZSTD_decompress(buf, sz, data, len(data))
        if lib.ZSTD_isError(ret):
            raise RuntimeError(f"ZSTD_decompress failed with code {ret}")
        return buf.raw[:ret]

    return decompress_ctypes


def _rgb565(c: int) -> tuple[int, int, int]:
    r = ((c >> 11) & 0x1F) * 255 // 31
    g = ((c >> 5) & 0x3F) * 255 // 63
    b = (c & 0x1F) * 255 // 31
    return r, g, b


def decode_bc1_to_rgba(buf: bytes, offset: int, width: int, height: int) -> Image.Image:
    """Decode a single mip-0 BC1/DXT1 image into a PIL RGBA Image."""
    bw = max(1, (width + 3) // 4)
    bh = max(1, (height + 3) // 4)
    out = bytearray(width * height * 4)
    pos = offset

    for by in range(bh):
        py_base = by * 4
        for bx in range(bw):
            c0, c1, bits = struct.unpack_from("<HHI", buf, pos)
            pos += 8
            r0, g0, b0 = _rgb565(c0)
            r1, g1, b1 = _rgb565(c1)
            if c0 > c1:
                palette = (
                    (r0, g0, b0, 255),
                    (r1, g1, b1, 255),
                    ((2 * r0 + r1) // 3, (2 * g0 + g1) // 3, (2 * b0 + b1) // 3, 255),
                    ((r0 + 2 * r1) // 3, (g0 + 2 * g1) // 3, (b0 + 2 * b1) // 3, 255),
                )
            else:
                palette = (
                    (r0, g0, b0, 255),
                    (r1, g1, b1, 255),
                    ((r0 + r1) // 2, (g0 + g1) // 2, (b0 + b1) // 2, 255),
                    (0, 0, 0, 0),
                )
            px_base = bx * 4
            for row in range(4):
                py = py_base + row
                if py >= height:
                    break
                row_offset = py * width * 4
                for col in range(4):
                    px = px_base + col
                    if px >= width:
                        break
                    idx = (bits >> (2 * (row * 4 + col))) & 0x3
                    rgba = palette[idx]
                    o = row_offset + px * 4
                    out[o] = rgba[0]
                    out[o + 1] = rgba[1]
                    out[o + 2] = rgba[2]
                    out[o + 3] = rgba[3]

    return Image.frombytes("RGBA", (width, height), bytes(out))


def slice_byte_size_bc1(width: int, height: int, mips: int) -> int:
    total = 0
    mw, mh = width, height
    for _ in range(max(1, mips)):
        bw = max(1, (mw + 3) // 4)
        bh = max(1, (mh + 3) // 4)
        total += bw * bh * 8
        mw = max(1, mw // 2)
        mh = max(1, mh // 2)
    return total


def main() -> int:
    tree_json = TREE_DIR / "tree.json"
    if not tree_json.is_file():
        print(f"ERROR: Missing {tree_json}", file=sys.stderr)
        return 1

    decompress = _load_zstd_decompressor()
    with open(tree_json, "r", encoding="utf-8") as f:
        tree_data = json.load(f)
    dds_coords: dict[str, dict[str, int]] = tree_data.get("ddsCoords", {})

    # Collect unique icon tiles (icon_path -> PIL Image 64x64 RGBA)
    tiles: dict[str, Image.Image] = {}

    for sheet_name in TARGET_SHEETS:
        sheet_path = TREE_DIR / sheet_name
        mapping = dds_coords.get(sheet_name)
        if not sheet_path.is_file() or not mapping:
            print(f"SKIP {sheet_name} (missing)")
            continue

        raw = decompress(sheet_path.read_bytes())
        if raw[:4] != b"DDS ":
            print(f"ERROR: {sheet_name} invalid DDS magic", file=sys.stderr)
            return 1
        _dwSize, _dwFlags, height, width, _pitch, _depth, mip_count = struct.unpack_from("<7I", raw, 4)
        fourcc = raw[84:88]
        if fourcc == b"DX10":
            dxgi, _dim, _misc, array_size, _misc2 = struct.unpack_from("<5I", raw, 128)
            header_end = 148
        else:
            dxgi = 71 if fourcc == b"DXT1" else 0
            array_size = 1
            header_end = 128

        if dxgi not in (70, 71, 72):
            print(f"SKIP {sheet_name} (unsupported dxgiFormat={dxgi})")
            continue

        stride = slice_byte_size_bc1(width, height, mip_count)
        expected = header_end + stride * array_size
        if len(raw) < expected:
            print(
                f"WARNING: {sheet_name} payload shorter than expected ({len(raw)} < {expected}); retrying 1 mip",
                file=sys.stderr,
            )
            stride = slice_byte_size_bc1(width, height, 1)

        count_added = 0
        for icon_path, idx1 in mapping.items():
            # PoB ddsCoords indices are 1-based!
            slice_idx = int(idx1) - 1
            if slice_idx < 0 or slice_idx >= array_size:
                continue
            off = header_end + slice_idx * stride
            if off + max(8, ((width + 3) // 4) * ((height + 3) // 4) * 8) > len(raw):
                continue
            # Prefer larger icon resolution if duplicate icon name appears across sheets
            if icon_path in tiles:
                continue
            img = decode_bc1_to_rgba(raw, off, width, height)
            if width != TILE_SIZE or height != TILE_SIZE:
                img = img.resize((TILE_SIZE, TILE_SIZE), Image.Resampling.LANCZOS)
            tiles[icon_path] = img
            count_added += 1

        print(f"Decoded {sheet_name}: {width}x{height} x{array_size} ({mip_count} mips) -> {count_added} icons")

    if not tiles:
        print("ERROR: No icons decoded!", file=sys.stderr)
        return 1

    sorted_keys = sorted(tiles.keys())
    rows = math.ceil(len(sorted_keys) / ATLAS_COLS)
    atlas = Image.new("RGBA", (ATLAS_COLS * TILE_SIZE, rows * TILE_SIZE), (0, 0, 0, 0))
    icons_map: dict[str, list[int]] = {}

    for i, key in enumerate(sorted_keys):
        col = i % ATLAS_COLS
        row = i // ATLAS_COLS
        atlas.paste(tiles[key], (col * TILE_SIZE, row * TILE_SIZE))
        icons_map[key] = [col, row]

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    atlas_path = OUT_DIR / "skills_atlas.webp"
    atlas.save(atlas_path, "WEBP", quality=82, method=4)
    size_mb = atlas_path.stat().st_size / (1024 * 1024)

    manifest = {
        "tileSize": TILE_SIZE,
        "cols": ATLAS_COLS,
        "rows": rows,
        "count": len(sorted_keys),
        "atlas": "/tree-assets/1_0/skills_atlas.webp",
        "icons": icons_map,
    }
    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {atlas_path} ({size_mb:.2f} MB, {len(sorted_keys)} icons, {ATLAS_COLS}x{rows} grid)")
    print(f"Wrote {manifest_path} ({manifest_path.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
