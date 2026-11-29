"""Unit tests for atlas_core.proxy allowlist and TTL caching."""

import unittest
from unittest.mock import MagicMock, patch

from atlas_core.proxy import TTLCache, forward_request, is_allowed_url


class TestProxy(unittest.TestCase):
    def test_allowlist_checks(self):
        self.assertEqual(is_allowed_url("https://valhalla1.openstreetmap.de/route")[0], True)
        self.assertEqual(is_allowed_url("https://nominatim.openstreetmap.org/search?q=a")[0], True)
        self.assertEqual(is_allowed_url("https://api.tomtom.com/traffic/services/5/incidentDetails")[0], True)
        self.assertEqual(is_allowed_url("https://overpass.private.coffee/api/interpreter")[0], True)
        self.assertEqual(is_allowed_url("http://valhalla1.openstreetmap.de/route")[0], False)
        self.assertEqual(is_allowed_url("https://evil.internal/metadata")[0], False)
        self.assertEqual(is_allowed_url("file:///etc/passwd")[0], False)

    def test_ttl_cache_roundtrip(self):
        cache = TTLCache(max_entries=2, default_ttl=10.0)
        cache.set("k1", 200, "application/json", b"{}")
        self.assertEqual(cache.get("k1"), (200, "application/json", b"{}"))
        cache.set("k2", 200, "text/plain", b"a")
        cache.set("k3", 200, "text/plain", b"b")
        self.assertIsNotNone(cache.get("k3"))

    @patch("atlas_core.proxy.urllib.request.urlopen")
    def test_forward_request_caches_success(self, mock_urlopen):
        resp = MagicMock()
        resp.status = 200
        resp.headers = {"Content-Type": "application/json"}
        resp.read.return_value = b'{"cached":1}'
        resp.__enter__.return_value = resp
        mock_urlopen.return_value = resp

        url = "https://api.open-meteo.com/v1/forecast?latitude=1&longitude=1"
        s1, _, b1 = forward_request(url)
        s2, _, b2 = forward_request(url)
        self.assertEqual((s1, b1), (200, b'{"cached":1}'))
        self.assertEqual((s2, b2), (200, b'{"cached":1}'))
        self.assertEqual(mock_urlopen.call_count, 1)

    @patch("atlas_core.proxy.urllib.request.urlopen")
    def test_overpass_request_caps_timeout(self, mock_urlopen):
        resp = MagicMock()
        resp.status = 200
        resp.headers = {"Content-Type": "application/json"}
        resp.read.return_value = b'{"elements":[]}'
        resp.__enter__.return_value = resp
        mock_urlopen.return_value = resp

        forward_request("https://overpass-api.de/api/interpreter?data=test-cap", timeout=25.0)
        self.assertLessEqual(mock_urlopen.call_args.kwargs.get("timeout", 99), 9.0)


if __name__ == "__main__":
    unittest.main()
