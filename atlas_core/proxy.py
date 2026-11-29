"""Safe allowlisted HTTP proxy with TTL caching for open geospatial APIs."""

from __future__ import annotations

import hashlib
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Dict, Optional, Tuple

USER_AGENT = "AtlasMaps/1.0 (Local OpenStreetMap Client; +https://localhost)"

ALLOWED_HOSTS = frozenset(
    {
        "nominatim.openstreetmap.org",
        "photon.komoot.io",
        "valhalla1.openstreetmap.de",
        "router.project-osrm.org",
        "overpass-api.de",
        "overpass.private.coffee",
        "api.open-meteo.com",
        "api.panoramax.xyz",
        "commons.wikimedia.org",
        "en.wikipedia.org",
        "api.tomtom.com",
        "ipwho.is",
        "ipapi.co",
    }
)


class TTLCache:
    """Simple thread-safe in-memory TTL cache."""

    def __init__(self, max_entries: int = 256, default_ttl: float = 120.0) -> None:
        self._max_entries = max_entries
        self._default_ttl = default_ttl
        self._lock = threading.Lock()
        self._store: Dict[str, Tuple[float, int, str, bytes]] = {}

    def get(self, key: str) -> Optional[Tuple[int, str, bytes]]:
        now = time.monotonic()
        with self._lock:
            entry = self._store.get(key)
            if not entry:
                return None
            expires_at, status, content_type, body = entry
            if now >= expires_at:
                del self._store[key]
                return None
            return status, content_type, body

    def set(self, key: str, status: int, content_type: str, body: bytes, ttl: Optional[float] = None) -> None:
        ttl_s = self._default_ttl if ttl is None else ttl
        expires_at = time.monotonic() + ttl_s
        with self._lock:
            if len(self._store) >= self._max_entries:
                oldest_key = min(self._store, key=lambda k: self._store[k][0])
                del self._store[oldest_key]
            self._store[key] = (expires_at, status, content_type, body)


_CACHE = TTLCache()


def is_allowed_url(raw_url: str) -> Tuple[bool, str]:
    """Verify URL uses HTTPS and points strictly to an allowlisted geo host."""
    try:
        parsed = urllib.parse.urlparse(raw_url)
    except ValueError:
        return False, "Malformed URL"
    if parsed.scheme != "https":
        return False, "Only HTTPS upstream URLs are allowed"
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        return False, f"Upstream host '{host}' is not in the allowlist"
    return True, ""


def forward_request(
    target_url: str,
    method: str = "GET",
    body: Optional[bytes] = None,
    content_type: str = "application/json",
    timeout: float = 25.0,
) -> Tuple[int, str, bytes]:
    """Forward GET/POST request to an allowlisted geo API with caching and User-Agent."""
    ok, reason = is_allowed_url(target_url)
    if not ok:
        raise ValueError(reason)

    method_upper = method.upper()
    if method_upper not in ("GET", "POST"):
        raise ValueError("Unsupported proxy HTTP method")

    body_hash = hashlib.sha256(body or b"").hexdigest()
    cache_key = f"{method_upper}:{target_url}:{body_hash}"
    cached = _CACHE.get(cache_key)
    if cached is not None:
        return cached

    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json, text/plain, */*",
    }
    if method_upper == "POST" and body is not None:
        headers["Content-Type"] = content_type

    parsed_host = (urllib.parse.urlparse(target_url).hostname or "").lower()
    eff_timeout = min(timeout, 9.0) if parsed_host in ("overpass-api.de", "overpass.private.coffee") else timeout

    req = urllib.request.Request(target_url, data=body if method_upper == "POST" else None, headers=headers, method=method_upper)
    try:
        with urllib.request.urlopen(req, timeout=eff_timeout) as resp:
            status = getattr(resp, "status", 200)
            resp_ct = resp.headers.get("Content-Type", "application/json")
            payload = resp.read()
            if status == 200:
                _CACHE.set(cache_key, status, resp_ct, payload)
            return status, resp_ct, payload
    except urllib.error.HTTPError as exc:
        err_body = exc.read() or str(exc).encode("utf-8")
        err_ct = exc.headers.get("Content-Type", "application/json") if exc.headers else "application/json"
        return exc.code, err_ct, err_body
