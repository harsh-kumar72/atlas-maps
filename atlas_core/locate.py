"""Server-side OS and IP geolocation helper for desktop/headless fallbacks."""

from __future__ import annotations

import json
import math
import sys
import time
import urllib.request
from typing import Any, Dict, Optional

USER_AGENT = "AtlasMaps/1.0 (+https://localhost)"


def _try_windows_location(timeout_s: float = 2.0) -> Optional[Dict[str, Any]]:
    """Try Windows Location Services via pythonnet System.Device.Location if available."""
    if sys.platform != "win32":
        return None
    try:
        import clr  # type: ignore[import-not-found]

        clr.AddReference("System.Device")
        from System.Device.Location import GeoCoordinateWatcher, GeoPositionStatus  # type: ignore[import-not-found]

        watcher = GeoCoordinateWatcher()
        watcher.Start()
        deadline = time.monotonic() + timeout_s
        try:
            while time.monotonic() < deadline:
                if watcher.Status == GeoPositionStatus.Ready:
                    coord = watcher.Position.Location
                    lat = float(coord.Latitude)
                    lng = float(coord.Longitude)
                    acc = float(coord.HorizontalAccuracy)
                    if math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180:
                        return {
                            "lat": lat,
                            "lng": lng,
                            "accuracy_m": round(acc, 1) if math.isfinite(acc) else 100.0,
                            "source": "Windows Location Services",
                            "approximate": False,
                        }
                time.sleep(0.15)
        finally:
            watcher.Stop()
            watcher.Dispose()
    except Exception:  # noqa: BLE001
        return None
    return None


def _try_ip_geolocation(timeout_s: float = 5.0) -> Optional[Dict[str, Any]]:
    """Resolve approximate city-level location from public IP geolocation providers."""
    providers = [
        ("https://ipwho.is/", "ipwho.is"),
        ("https://ipapi.co/json/", "ipapi.co"),
    ]
    for url, label in providers:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout_s) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if label == "ipwho.is" and not data.get("success", True):
                continue
            lat = float(data["latitude"])
            lng = float(data["longitude"])
            if not (math.isfinite(lat) and math.isfinite(lng) and -90 <= lat <= 90 and -180 <= lng <= 180):
                continue
            return {
                "lat": lat,
                "lng": lng,
                "accuracy_m": 5000.0,
                "city": data.get("city") or "",
                "region": data.get("region") or "",
                "country": data.get("country") or data.get("country_name") or "",
                "source": f"Approximate IP Location ({label})",
                "approximate": True,
            }
        except Exception:  # noqa: BLE001
            continue
    return None


def get_server_location() -> Optional[Dict[str, Any]]:
    """Return Windows OS location if ready, otherwise approximate IP geolocation."""
    win_loc = _try_windows_location()
    if win_loc is not None:
        return win_loc
    return _try_ip_geolocation()
