"""Generate an Atlas Maps globe icon (.ico) and build the standalone Windows AtlasMaps.exe."""

from __future__ import annotations

import math
import subprocess
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WIN_DIR = ROOT / "windows"


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def create_globe_ico(out_path: Path, size: int = 64) -> None:
    """Create a 64x64 RGBA PNG-in-ICO Earth globe app icon with zero external deps."""
    rows = []
    cx = cy = (size - 1) / 2.0
    r = size * 0.44
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            dx = x - cx
            dy = y - cy
            d = math.hypot(dx, dy)
            if d <= r:
                # Subtle ocean sphere shading + stylized green continents + atmosphere rim
                nx = dx / r
                ny = dy / r
                shade = max(0.35, 1.0 - 0.35 * ((nx + 0.3) ** 2 + (ny + 0.3) ** 2))
                is_land = (
                    (-0.45 < nx < 0.15 and -0.55 < ny < 0.1 and math.sin(nx * 5 + ny * 4) > -0.1)
                    or (0.15 < nx < 0.65 and -0.35 < ny < 0.45 and math.cos(nx * 6 - ny * 3) > 0.1)
                )
                if d >= r - 2.2:
                    # Bright cyan-blue atmospheric limb
                    row.extend((96, 165, 250, 255))
                elif is_land:
                    row.extend((int(34 * shade + 18), int(185 * shade), int(102 * shade), 255))
                else:
                    row.extend((int(26 * shade), int(115 * shade + 25), int(232 * shade), 255))
            else:
                row.extend((0, 0, 0, 0))
        rows.append(bytes(row))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"".join(rows), level=9)
    png = b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")

    ico_header = struct.pack("<HHH", 0, 1, 1)
    ico_dir = struct.pack("<BBBBHHII", size, size, 0, 0, 1, 32, len(png), 6 + 16)
    out_path.write_bytes(ico_header + ico_dir + png)


def main() -> None:
    ico_path = WIN_DIR / "atlas_maps.ico"
    create_globe_ico(ico_path)

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "AtlasMaps",
        "--icon",
        str(ico_path),
        "--add-data",
        f"{ROOT / 'static'};static",
        "--hidden-import",
        "atlas_core.geo",
        "--hidden-import",
        "atlas_core.locate",
        "--hidden-import",
        "atlas_core.proxy",
        "--hidden-import",
        "server",
        "--distpath",
        str(WIN_DIR / "dist"),
        "--workpath",
        str(WIN_DIR / "build"),
        "--specpath",
        str(WIN_DIR),
        str(WIN_DIR / "desktop_app.py"),
    ]
    print("Running:", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, cwd=str(ROOT))
    print(f"Built Windows executable: {WIN_DIR / 'dist' / 'AtlasMaps.exe'}", flush=True)


if __name__ == "__main__":
    main()
