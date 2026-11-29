"""Unit tests for atlas_core.locate."""

import unittest
from unittest.mock import MagicMock, patch

from atlas_core.locate import _try_ip_geolocation, get_server_location


class TestLocate(unittest.TestCase):
    @patch("atlas_core.locate._try_windows_location", return_value=None)
    @patch("atlas_core.locate.urllib.request.urlopen")
    def test_get_server_location_falls_back_to_ip(self, mock_urlopen, _mock_win):
        resp = MagicMock()
        resp.read.return_value = (
            b'{"success":true,"latitude":51.5074,"longitude":-0.1278,"city":"London","region":"England","country":"United Kingdom"}'
        )
        resp.__enter__.return_value = resp
        mock_urlopen.return_value = resp

        loc = get_server_location()
        self.assertIsNotNone(loc)
        self.assertAlmostEqual(loc["lat"], 51.5074, places=4)
        self.assertAlmostEqual(loc["lng"], -0.1278, places=4)
        self.assertTrue(loc["approximate"])
        self.assertEqual(loc["city"], "London")

    @patch(
        "atlas_core.locate._try_windows_location",
        return_value={"lat": 51.5, "lng": -0.1, "accuracy_m": 20.0, "source": "Windows Location Services", "approximate": False},
    )
    def test_get_server_location_prefers_windows_os(self, _mock_win):
        loc = get_server_location()
        self.assertIsNotNone(loc)
        self.assertFalse(loc["approximate"])
        self.assertEqual(loc["accuracy_m"], 20.0)

    @patch("atlas_core.locate.urllib.request.urlopen", side_effect=OSError("offline"))
    def test_ip_geolocation_returns_none_when_offline(self, _mock_urlopen):
        self.assertIsNone(_try_ip_geolocation())


if __name__ == "__main__":
    unittest.main()
