"""Hermetic integration tests for AtlasRequestHandler endpoints and static serving."""

import io
import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["ATLAS_QUIET"] = "1"

from server import AtlasRequestHandler, STATIC_DIR


class _FakeSocket:
    def __init__(self, raw_request: bytes) -> None:
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes) -> None:
        self._wfile.write(data)

    def close(self) -> None:
        pass


def _dispatch(method: str, path: str, body: dict | None = None):
    payload = b""
    headers = f"{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n"
    if body is not None:
        payload = json.dumps(body).encode("utf-8")
        headers += f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n"
    raw_req = headers.encode("utf-8") + b"\r\n" + payload
    sock = _FakeSocket(raw_req)
    AtlasRequestHandler(sock, ("127.0.0.1", 0), None, directory=str(STATIC_DIR))
    raw_resp = sock._wfile.getvalue()
    head, _, resp_body = raw_resp.partition(b"\r\n\r\n")
    status_line = head.decode("utf-8", errors="replace").splitlines()[0]
    status_code = int(status_line.split(" ")[1])
    return status_code, head.decode("utf-8", errors="replace"), resp_body.decode("utf-8", errors="replace")


class TestAtlasServerHandlers(unittest.TestCase):
    def test_static_root_and_js_files_exist(self):
        status, _, html = _dispatch("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("Atlas Maps", html)
        for rel in ("js/app.js", "js/geo.js", "js/providers.js", "js/mapView.js", "js/panorama360.js", "js/ui.js", "js/store.js", "js/starfield.js", "css/styles.css"):
            self.assertTrue((Path(STATIC_DIR) / rel).is_file(), f"Missing static file: {rel}")

    def test_health_endpoint(self):
        status, _, body = _dispatch("GET", "/api/health")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertEqual(data["status"], "ok")
        self.assertIn("valhalla1.openstreetmap.de", data["allowed_proxy_hosts"])
        self.assertIn("api.tomtom.com", data["allowed_proxy_hosts"])

    def test_parse_coords_endpoint(self):
        status, _, body = _dispatch("GET", "/api/parse-coords?q=28.6139%2C%2077.2090")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertTrue(data["matched"])
        self.assertAlmostEqual(data["coordinate"]["lat"], 28.6139, places=4)

        _, _, body2 = _dispatch("GET", "/api/parse-coords?q=London")
        self.assertFalse(json.loads(body2)["matched"])

    @patch("server.get_server_location", return_value={"lat": 25.59, "lng": 85.13, "accuracy_m": 5000.0, "approximate": True, "source": "Approximate IP Location"})
    def test_locate_endpoint(self, _mock_loc):
        status, _, body = _dispatch("GET", "/api/locate")
        self.assertEqual(status, 200)
        data = json.loads(body)
        self.assertAlmostEqual(data["lat"], 25.59, places=2)
        self.assertTrue(data["approximate"])

    def test_validate_route_endpoint(self):
        status, _, body = _dispatch(
            "POST",
            "/api/validate-route",
            {
                "waypoints": [
                    {"lat": 28.6139, "lng": 77.2090},
                    {"lat": 28.6315, "lng": 77.2167},
                ],
                "geometry": [
                    {"lat": 28.6139, "lng": 77.2090},
                    {"lat": 28.6225, "lng": 77.2130},
                    {"lat": 28.6315, "lng": 77.2167},
                ],
                "reported_distance_m": 2100,
            },
        )
        self.assertEqual(status, 200)
        res = json.loads(body)
        self.assertTrue(res["valid"])
        self.assertEqual(res["errors"], [])

    def test_export_gpx_endpoint(self):
        status, _, gpx = _dispatch(
            "POST",
            "/api/export-gpx",
            {
                "name": "Connaught Loop",
                "geometry": [{"lat": 28.61, "lng": 77.20}, {"lat": 28.63, "lng": 77.22}],
            },
        )
        self.assertEqual(status, 200)
        self.assertIn("<gpx", gpx)
        self.assertIn("Connaught Loop", gpx)

    def test_proxy_blocks_disallowed_host(self):
        status, _, body = _dispatch("GET", "/api/proxy?url=https%3A%2F%2Fexample.com%2Fsecret")
        self.assertEqual(status, 400)
        self.assertIn("not in the allowlist", json.loads(body)["error"])

    @patch("server.forward_request", return_value=(200, "application/json", b'{"ok":true}'))
    def test_proxy_forwards_allowed_host(self, mock_fwd):
        status, _, body = _dispatch("GET", "/api/proxy?url=https%3A%2F%2Fphoton.komoot.io%2Fapi%2F%3Fq%3DDelhi")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"ok": True})
        mock_fwd.assert_called_once()


if __name__ == "__main__":
    unittest.main()
