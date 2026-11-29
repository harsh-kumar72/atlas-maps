"""Unit tests for macOS desktop resource lookup, ICNS generation, and PyInstaller spec."""

from __future__ import annotations

import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import macos.build_macos as build_macos
import macos.desktop_app as mac_desktop


class TestMacOSBuild(unittest.TestCase):
    def test_create_globe_icns_writes_valid_png_chunks(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            icns_path = Path(td) / "atlas_maps.icns"
            build_macos.create_globe_icns(icns_path, sizes=(128, 256))
            raw = icns_path.read_bytes()
            self.assertEqual(raw[:4], b"icns")
            declared_len = struct.unpack(">I", raw[4:8])[0]
            self.assertEqual(declared_len, len(raw))

            tags = []
            pos = 8
            while pos < len(raw):
                tag = raw[pos : pos + 4]
                chunk_len = struct.unpack(">I", raw[pos + 4 : pos + 8])[0]
                payload = raw[pos + 8 : pos + chunk_len]
                self.assertTrue(payload.startswith(b"\x89PNG\r\n\x1a\n"))
                tags.append(tag)
                pos += chunk_len
            self.assertEqual(tags, [b"ic07", b"ic08"])

    def test_write_macos_spec_includes_bundle_and_static_assets(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            spec_path = Path(td) / "AtlasMaps.spec"
            icns_path = Path(td) / "atlas_maps.icns"
            build_macos.write_macos_spec(spec_path, icns_path)
            content = spec_path.read_text(encoding="utf-8")
            self.assertIn("AtlasMaps.app", content)
            self.assertIn("com.atlasmaps.desktop", content)
            self.assertIn("NSHighResolutionCapable", content)
            self.assertIn("NSAllowsArbitraryLoads", content)
            self.assertIn("NSLocationWhenInUseUsageDescription", content)
            self.assertIn("webview.platforms.cocoa", content)
            self.assertIn("'static'", content)

    def test_resolve_resource_root_supports_repo_and_meipass(self) -> None:
        repo_root = mac_desktop.resolve_resource_root()
        self.assertTrue((repo_root / "static" / "index.html").is_file())

        with tempfile.TemporaryDirectory() as td:
            base = Path(td)
            frameworks = base / "Contents" / "Frameworks"
            (frameworks / "static").mkdir(parents=True)
            with mock.patch.object(sys, "_MEIPASS", str(frameworks), create=True):
                self.assertEqual(mac_desktop.resolve_resource_root(), frameworks)

            resources = base / "Contents" / "Resources"
            (resources / "static").mkdir(parents=True)
            empty_meipass = base / "Contents" / "MacOS"
            empty_meipass.mkdir(parents=True)
            with mock.patch.object(sys, "_MEIPASS", str(empty_meipass), create=True):
                self.assertEqual(mac_desktop.resolve_resource_root(), resources)


if __name__ == "__main__":
    unittest.main()
