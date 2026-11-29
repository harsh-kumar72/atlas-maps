# Atlas Maps

Full-featured open geospatial mapping & navigation application for **Web**, **Windows PC (`.exe`)**, **macOS (`.dmg` / `.app`)**, and **Android (`.apk`)**, inspired by Google Maps and engineered with strict coordinate and route integrity validation.

## Features
- **Photorealistic 3D Earth Globe & Horizon Stars**: Native MapLibre v5 3D globe projection transitioning from space photography (Esri imagery + atmospheric rim + real-time J2000 horizon starfield) down to high-DPI OpenFreeMap vector streets.
- **Accurate Geocoding & Coordinate Parsing**: Supports decimal (`28.6139, 77.2090`), hemisphere-labeled (`77.2090° E, 28.6139° N`), and DMS (`28°36'50"N 77°12'32"E`) coordinates, plus Photon & Nominatim place/address disambiguation and reverse geocoding.
- **Verified Road-Network Routing**: Multi-stop Driving, Walking, and Cycling routes via Valhalla (primary, precision-6 polyline, avoid highways/tolls/ferries, alternatives) and OSRM (fallback, GeoJSON geometry), with automated snap-distance and bounds validation.
- **3D Destination Buildings & Turn-by-Turn Navigation**: Automatic 3D camera tilt and destination building highlighting, step-by-step maneuvers linked to map highlights, Open-Meteo elevation profile chart, live route simulation with optional voice guidance, print view, and GPX/GeoJSON export.
- **Map Types, Traffic & Overlays**: Default (Earth Photo → Liberty vector), Satellite Hybrid, Terrain Hybrid, Night (Fiord), 3D buildings, Live Traffic & Incidents (optional TomTom API key + corridor baseline / OSM roadworks), Public Transit lines, and Cycling routes.
- **POI Discovery, Weather, Street Photos & Measurement**: Overpass API category chips, live Open-Meteo weather, Panoramax & Wikimedia Commons street-level photos, right-click context menu, geodesic distance & polygon area tool, saved lists, and GeoJSON import/export.

## Ready-to-Run Builds (`releases/` & GitHub Releases)
- **Live Web App**: [https://harsh-kumar72.github.io/atlas-maps/](https://harsh-kumar72.github.io/atlas-maps/)
- **Windows PC Desktop App**: [releases/AtlasMaps-windows.exe](releases/AtlasMaps-windows.exe) (and [GitHub Releases](https://github.com/harsh-kumar72/atlas-maps/releases)) — standalone Edge WebView2 desktop executable (no Python required to run).
- **macOS Desktop App (Apple Silicon `.dmg` / `.zip`)**: Download `AtlasMaps-macos.dmg` or `AtlasMaps-macos.zip` from [GitHub Releases](https://github.com/harsh-kumar72/atlas-maps/releases) *(right-click → Open on first launch if Gatekeeper prompts for ad-hoc signed apps)*, or double-click [`macos/run_macos.command`](macos/run_macos.command) on Mac to run directly from source.
- **Android App**: [releases/AtlasMaps-android-debug.apk](releases/AtlasMaps-android-debug.apk) (also in [android/app/build/outputs/apk/debug/app-debug.apk](android/app/build/outputs/apk/debug/app-debug.apk)) — signed debug APK for Android 7.0+ (`minSdk 24`, `targetSdk 35`) with embedded HTTP loopback asset/proxy server (`LocalAtlasServer.kt`) and native GPS permission support.
  - Install to a USB-connected phone with USB Debugging enabled:
    ```bash
    adb install -r releases/AtlasMaps-android-debug.apk
    ```

## Free Web Deployment on GitHub Pages
Atlas Maps automatically detects static web hosts (such as GitHub Pages) and falls back cleanly to direct CORS geospatial APIs (`Photon`, `Valhalla`, `OSRM`, `Overpass`, `Open-Meteo`, `Panoramax`, `Wikimedia`, `ipwho.is`) without needing the local Python server:
- **Option A (Git push + GitHub Actions):** Push this repository to GitHub (`main` branch), then enable **Settings → Pages → Source: GitHub Actions**. The included [`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys `static/` automatically.
- **Option B (No Git CLI / Browser Upload):** Create a public GitHub repository, upload the contents of [`releases/AtlasMaps-github-pages/`](releases/AtlasMaps-github-pages/) (`index.html`, `.nojekyll`, `css/`, `js/`), and enable **Settings → Pages → Deploy from branch (`main` / `/ (root)`)**.

## Rebuild from Source
- **Web Server**:
  ```bash
  python server.py --port 8080
  ```
- **Windows EXE**:
  ```bash
  python windows/build_windows.py
  ```
- **macOS App / DMG (run on macOS)**:
  ```bash
  python3 -m pip install -r macos/requirements.txt
  python3 macos/build_macos.py
  ```
- **Android APK**:
  ```powershell
  .\android\build_apk.ps1
  ```

## Run Tests
```bash
python -m unittest discover -s tests -v
```

## Honest Open-Data Limitations
- Live proprietary traffic speeds and global real-time agency GTFS transit timetables are not fabricated when no API key is configured; Transit mode shows nearby transit stations and a pedestrian connector, and Live Traffic shows an arterial corridor baseline + OSM roadworks until a TomTom API key is entered in **Layers**.
