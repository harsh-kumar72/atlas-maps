"""Generate a macOS .icns icon and build AtlasMaps.app + DMG/ZIP on macOS."""

from __future__ import annotations

import math
import shutil
import struct
import subprocess
import sys
import zlib
from pathlib import Path
from typing import Iterable, Tuple

ROOT = Path(__file__).resolve().parent.parent
MAC_DIR = ROOT / "macos"

# Apple ICNS OSType tags that accept raw PNG payloads cleanly (macOS 10.7+)
ICNS_PNG_TYPES = {
    128: b"ic07",
    256: b"ic08",
    512: b"ic09",
}


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def render_globe_png(size: int = 256) -> bytes:
    """Render an antialiased Earth globe RGBA PNG without external imaging libraries."""
    rows = []
    cx = cy = (size - 1) / 2.0
    r = size * 0.44
    rim_width = max(2.2, size * 0.035)
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            dx = x - cx
            dy = y - cy
            d = math.hypot(dx, dy)
            if d <= r:
                nx = dx / r
                ny = dy / r
                shade = max(0.35, 1.0 - 0.35 * ((nx + 0.3) ** 2 + (ny + 0.3) ** 2))
                is_land = (
                    (-0.45 < nx < 0.15 and -0.55 < ny < 0.1 and math.sin(nx * 5 + ny * 4) > -0.1)
                    or (0.15 < nx < 0.65 and -0.35 < ny < 0.45 and math.cos(nx * 6 - ny * 3) > 0.1)
                )
                alpha = 255
                if d > r - 1.2:
                    alpha = max(0, min(255, int((r - d) / 1.2 * 255)))
                if d >= r - rim_width:
                    row.extend((96, 165, 250, alpha))
                elif is_land:
                    row.extend((int(34 * shade + 18), int(185 * shade), int(102 * shade), alpha))
                else:
                    row.extend((int(26 * shade), int(115 * shade + 25), int(232 * shade), alpha))
            else:
                row.extend((0, 0, 0, 0))
        rows.append(bytes(row))

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"".join(rows), level=9)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def create_globe_icns(out_path: Path, sizes: Iterable[int] = (128, 256)) -> None:
    """Create a valid Apple .icns icon file containing 128x128 and 256x256 PNG icons."""
    chunks = bytearray()
    for size in sizes:
        tag = ICNS_PNG_TYPES.get(size)
        if tag is None:
            raise ValueError(f"Unsupported ICNS PNG size: {size}")
        png_bytes = render_globe_png(size)
        chunks.extend(tag)
        chunks.extend(struct.pack(">I", 8 + len(png_bytes)))
        chunks.extend(png_bytes)

    total_len = 8 + len(chunks)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(b"icns" + struct.pack(">I", total_len) + bytes(chunks))


def write_macos_spec(spec_path: Path, icns_path: Path) -> None:
    """Generate a PyInstaller .spec building AtlasMaps.app with Retina & Location Info.plist keys."""
    static_src = (ROOT / "static").as_posix()
    entry_src = (MAC_DIR / "desktop_app.py").as_posix()
    icon_src = icns_path.as_posix()
    root_src = ROOT.as_posix()

    spec_text = f"""# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_submodules

hidden_webview = collect_submodules('webview')

a = Analysis(
    [{entry_src!r}],
    pathex=[{root_src!r}],
    binaries=[],
    datas=[({static_src!r}, 'static')],
    hiddenimports=[
        'atlas_core.geo',
        'atlas_core.locate',
        'atlas_core.proxy',
        'server',
        'webview.platforms.cocoa',
        'objc',
        'AppKit',
        'Foundation',
        'WebKit',
        'Cocoa',
        'PyObjCTools',
        'PyObjCTools.AppHelper',
        'Quartz',
        'Security',
        *hidden_webview,
    ],
    hookspath=[],
    hooksconfig={{}},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='AtlasMaps',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=[{icon_src!r}],
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name='AtlasMaps',
)

app = BUNDLE(
    coll,
    name='AtlasMaps.app',
    icon={icon_src!r},
    bundle_identifier='com.atlasmaps.desktop',
    version='1.0.0',
    info_plist={{
        'CFBundleDisplayName': 'Atlas Maps',
        'CFBundleShortVersionString': '1.0.0',
        'LSMinimumSystemVersion': '12.0',
        'NSHighResolutionCapable': True,
        'NSAppTransportSecurity': {{'NSAllowsArbitraryLoads': True}},
        'NSLocationWhenInUseUsageDescription': 'Atlas Maps uses your location to center the map and plan routes from where you are.',
    }},
)
"""
    spec_path.write_text(spec_text, encoding="utf-8")


def package_macos_outputs(dist_dir: Path) -> Tuple[Path, Path]:
    """Ad-hoc sign if available and package AtlasMaps.app into macOS .dmg and .zip."""
    app_path = dist_dir / "AtlasMaps.app"
    if not app_path.is_dir():
        raise FileNotFoundError(f"Expected macOS app bundle at {app_path}")

    if shutil.which("codesign"):
        subprocess.run(
            ["codesign", "--force", "--deep", "--sign", "-", str(app_path)],
            check=True,
        )

    dmg_path = dist_dir / "AtlasMaps-macos.dmg"
    zip_path = dist_dir / "AtlasMaps-macos.zip"
    if dmg_path.exists():
        dmg_path.unlink()
    if zip_path.exists():
        zip_path.unlink()

    staging = dist_dir / "_dmg_staging"
    if staging.exists():
        shutil.rmtree(staging)
    staging.mkdir(parents=True)
    shutil.copytree(app_path, staging / "AtlasMaps.app", symlinks=True)
    applications_link = staging / "Applications"
    applications_link.symlink_to("/Applications")

    subprocess.run(
        [
            "hdiutil",
            "create",
            "-volname",
            "Atlas Maps",
            "-srcfolder",
            str(staging),
            "-ov",
            "-format",
            "UDZO",
            str(dmg_path),
        ],
        check=True,
    )
    shutil.rmtree(staging)

    subprocess.run(
        ["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(app_path), str(zip_path)],
        check=True,
    )
    return dmg_path, zip_path


def main() -> None:
    if sys.platform != "darwin":
        raise SystemExit(
            "macos/build_macos.py must run on macOS (darwin) because PyInstaller cannot "
            "cross-compile macOS .app bundles from Windows/Linux. Push to GitHub to run "
            ".github/workflows/build-macos.yml on macos-latest."
        )

    icns_path = MAC_DIR / "atlas_maps.icns"
    create_globe_icns(icns_path)

    spec_path = MAC_DIR / "AtlasMaps.spec"
    write_macos_spec(spec_path, icns_path)

    dist_dir = MAC_DIR / "dist"
    work_dir = MAC_DIR / "build"

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        str(spec_path),
    ]
    print("Running:", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, cwd=str(ROOT))

    dmg_path, zip_path = package_macos_outputs(dist_dir)
    print(f"Built macOS bundle: {dist_dir / 'AtlasMaps.app'}", flush=True)
    print(f"Packaged DMG: {dmg_path}", flush=True)
    print(f"Packaged ZIP: {zip_path}", flush=True)


if __name__ == "__main__":
    main()
