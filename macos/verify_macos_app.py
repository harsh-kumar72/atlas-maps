"""End-to-end runtime + Apple WebKit verification of a built AtlasMaps.app bundle on macOS."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path


def _run_checked(cmd: list[str], label: str) -> str:
    res = subprocess.run(cmd, text=True, capture_output=True)
    if res.returncode != 0:
        raise RuntimeError(
            f"{label} failed (exit {res.returncode}):\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}"
        )
    return (res.stdout or "") + (res.stderr or "")


def _find_listening_port(pid: int) -> int | None:
    res = subprocess.run(
        ["lsof", "-nP", "-a", "-p", str(pid), "-iTCP", "-sTCP:LISTEN"],
        text=True,
        capture_output=True,
    )
    if res.returncode != 0:
        return None
    for line in res.stdout.splitlines():
        m = re.search(r"127\.0\.0\.1:(\d+)\s+\(LISTEN\)", line)
        if m:
            return int(m.group(1))
    return None


def _http_get(url: str) -> tuple[int, bytes]:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.read()


def _http_post_json(url: str, payload: dict) -> tuple[int, bytes]:
    raw = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=raw,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.read()


def verify_app_bundle(app_path: Path, screenshot_dir: Path | None = None) -> None:
    if sys.platform != "darwin":
        raise SystemExit("verify_macos_app.py must run on macOS (darwin).")

    exe_path = app_path / "Contents" / "MacOS" / "AtlasMaps"
    plist_path = app_path / "Contents" / "Info.plist"
    if not exe_path.is_file():
        raise FileNotFoundError(f"Missing binary: {exe_path}")

    print("[1/5] Verifying Mach-O binary, Info.plist, and ad-hoc code signature...")
    file_out = _run_checked(["file", str(exe_path)], "file check")
    print(file_out.strip())
    _run_checked(["plutil", "-lint", str(plist_path)], "plutil Info.plist")
    _run_checked(["codesign", "--verify", "--deep", "--strict", "--verbose=2", str(app_path)], "codesign verify")

    print("[2/5] Launching compiled AtlasMaps binary and waiting for loopback HTTP server...")
    log_file = (screenshot_dir or app_path.parent) / "macos_app_runtime.log"
    log_handle = open(log_file, "w+", encoding="utf-8")
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    proc = subprocess.Popen(
        [str(exe_path)],
        stdout=log_handle,
        stderr=subprocess.STDOUT,
        env=env,
    )

    try:
        port = None
        deadline = time.monotonic() + 30.0
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                log_handle.flush()
                log_handle.seek(0)
                raise RuntimeError(
                    f"AtlasMaps exited prematurely with code {proc.returncode}:\n{log_handle.read()}"
                )
            port = _find_listening_port(proc.pid)
            if port is not None:
                break
            time.sleep(0.4)

        if port is None:
            log_handle.flush()
            log_handle.seek(0)
            raise RuntimeError(f"AtlasMaps did not open a loopback port within 30s:\n{log_handle.read()}")

        # Wait briefly to confirm Cocoa GUI loop stays alive without delayed crash
        time.sleep(2.0)
        if proc.poll() is not None:
            log_handle.flush()
            log_handle.seek(0)
            raise RuntimeError(f"AtlasMaps crashed shortly after launch ({proc.returncode}):\n{log_handle.read()}")

        base = f"http://127.0.0.1:{port}"
        print(f"[3/5] AtlasMaps running cleanly (PID={proc.pid}) on {base}. Checking HTTP + API endpoints...")

        status, html = _http_get(f"{base}/")
        assert status == 200 and b"Atlas Maps" in html, "Root HTML check failed"
        for asset in ("/css/styles.css", "/js/app.js", "/js/store.js", "/js/providers.js"):
            st, body = _http_get(f"{base}{asset}")
            assert st == 200 and len(body) > 100, f"Asset check failed: {asset}"

        st, health_raw = _http_get(f"{base}/api/health")
        health = json.loads(health_raw.decode("utf-8"))
        assert st == 200 and health.get("status") == "ok", f"Unexpected health: {health}"

        st, coord_raw = _http_get(f"{base}/api/parse-coords?q=51.50804%2C%20-0.12807")
        coord = json.loads(coord_raw.decode("utf-8"))
        assert st == 200 and coord.get("matched") is True, f"Coord parse failed: {coord}"

        st, val_raw = _http_post_json(
            f"{base}/api/validate-route",
            {
                "waypoints": [{"lat": 51.5032, "lng": -0.1123}, {"lat": 51.5080, "lng": -0.1281}],
                "geometry": [{"lat": 51.5032, "lng": -0.1123}, {"lat": 51.5080, "lng": -0.1281}],
                "reported_distance_m": 1220.0,
            },
        )
        val = json.loads(val_raw.decode("utf-8"))
        assert st == 200 and val.get("valid") is True, f"Route validation failed: {val}"

        st, gpx_raw = _http_post_json(
            f"{base}/api/export-gpx",
            {"name": "London Test", "geometry": [{"lat": 51.5032, "lng": -0.1123}, {"lat": 51.5080, "lng": -0.1281}]},
        )
        assert st == 200 and b"<gpx" in gpx_raw, "GPX export failed"
        print("[4/5] All HTTP & API endpoints verified OK directly from compiled AtlasMaps.app!")

        print("[5/5] Testing Atlas Maps UI in Apple WebKit (Playwright webkit) against running binary...")
        from playwright.sync_api import sync_playwright

        out_dir = screenshot_dir or app_path.parent
        out_dir.mkdir(parents=True, exist_ok=True)
        with sync_playwright() as p:
            browser = p.webkit.launch(headless=True)
            page = browser.new_page(viewport={"width": 1360, "height": 860})
            page_errors: list[str] = []
            console_errors: list[dict] = []
            local_http_failures: list[str] = []
            page.on("pageerror", lambda exc: page_errors.append(str(exc)))
            page.on(
                "response",
                lambda r: local_http_failures.append(f"{r.status} {r.url}")
                if r.url.startswith(base) and r.status >= 400
                else None,
            )
            page.on(
                "console",
                lambda msg: console_errors.append(
                    {"text": msg.text, "url": (msg.location or {}).get("url", ""), "line": (msg.location or {}).get("lineNumber")}
                )
                if msg.type == "error"
                else None,
            )

            try:
                page.goto(f"{base}/", wait_until="domcontentloaded", timeout=30000)
                page.locator("#search-input").wait_for(state="visible", timeout=15000)

                # Search London landmark via live binary proxy
                page.locator("#search-input").fill("Trafalgar Square, London")
                page.locator("#btn-search-go").click()
                page.locator("[data-result-idx]").first.wait_for(state="visible", timeout=25000)
                page.locator("[data-result-idx]").first.click()
                page.locator("h2.place-hero-title").wait_for(state="visible", timeout=15000)
                place_title = page.locator("h2.place-hero-title").inner_text()
                print(f"WebKit Place Drawer opened: {place_title}")

                # Open Directions and compute route Waterloo Station -> Trafalgar Square
                page.locator("#btn-place-directions").click()
                page.locator('[data-wp-input="0"]').wait_for(state="visible", timeout=10000)
                page.locator('[data-wp-input="0"]').fill("Waterloo Station, London")
                page.locator("#btn-calc-route").click()
                page.locator("#trip-summary-card").wait_for(state="visible", timeout=30000)
                route_summary = page.locator("#trip-summary-card").inner_text().replace("\n", " | ")
                print(f"WebKit Route computed: {route_summary}")

                # Toggle 3D view and wait briefly for tiles/3D frame
                page.locator("#btn-toggle-3d").click()
                page.wait_for_timeout(1800)
                page.screenshot(path=str(out_dir / "macos_webkit_route.png"))

                # Verify Search History dropdown & saved history items
                page.locator("#btn-search-clear").click()
                page.locator("#search-input").click()
                page.locator("#autocomplete-list [data-hist-pick]").first.wait_for(state="visible", timeout=5000)
                hist_count = page.locator("#autocomplete-list [data-hist-pick]").count()
                print(f"WebKit Search History entries visible: {hist_count}")
                assert hist_count >= 1, "Expected at least 1 search history item in WebKit"
                page.screenshot(path=str(out_dir / "macos_webkit_history.png"))
            except Exception:
                page.screenshot(path=str(out_dir / "macos_webkit_error.png"))
                panel_txt = page.locator("body").inner_text()[:1500]
                print(f"WebKit verification failure body snapshot:\n{panel_txt}")
                raise
            finally:
                browser.close()
            if console_errors:
                print(f"WebKit console errors observed: {console_errors}")
            assert not local_http_failures, f"Local loopback HTTP failures: {local_http_failures}"
            assert not page_errors, f"Uncaught WebKit pageerrors: {page_errors}"
            app_js_errors = [
                e for e in console_errors
                if (e.get("url") or "").startswith(base)
                or (
                    "tile" not in (e.get("text") or "").lower()
                    and "429" not in (e.get("text") or "")
                    and "failed to load resource" not in (e.get("text") or "").lower()
                    and "maplibre-gl" not in (e.get("url") or "").lower()
                    and not ((e.get("text") or "").strip() == "Error" and not e.get("url"))
                )
            ]
            assert not app_js_errors, f"App JS console errors in WebKit: {app_js_errors}"
            print("Apple WebKit verification PASSED with 0 app JS errors!")
    finally:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
        log_handle.close()


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "dist" / "AtlasMaps.app"
    shots = Path(sys.argv[2]) if len(sys.argv) > 2 else target.parent / "verification"
    verify_app_bundle(target, shots)
