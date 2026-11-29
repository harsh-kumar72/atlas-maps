"""Atlas Maps HTTP server: serves static frontend and geo validation/proxy endpoints."""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import socketserver
import urllib.parse
from pathlib import Path
from typing import Any, Dict, List

from atlas_core.geo import LatLng, build_gpx, parse_coordinates, validate_route
from atlas_core.locate import get_server_location
from atlas_core.proxy import ALLOWED_HOSTS, forward_request

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class AtlasRequestHandler(http.server.SimpleHTTPRequestHandler):
    """Serves the Atlas Maps SPA and backend validation/proxy APIs."""

    def __init__(self, *args: Any, directory: str | None = None, **kwargs: Any) -> None:
        super().__init__(*args, directory=directory or str(STATIC_DIR), **kwargs)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        if os.environ.get("ATLAS_QUIET") != "1":
            super().log_message(format, *args)

    def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
        raw = json.dumps(payload).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 5 * 1024 * 1024:
            raise ValueError("Request body empty or exceeds 5 MB limit")
        raw = self.rfile.read(length)
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object")
        return data

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self._send_json(
                200,
                {
                    "status": "ok",
                    "app": "Atlas Maps",
                    "allowed_proxy_hosts": sorted(ALLOWED_HOSTS),
                    "tomtom_server_key": bool(os.environ.get("TOMTOM_API_KEY")),
                },
            )
            return

        if parsed.path == "/api/parse-coords":
            qs = urllib.parse.parse_qs(parsed.query)
            q = (qs.get("q") or [""])[0]
            coord = parse_coordinates(q)
            self._send_json(
                200,
                {
                    "matched": coord is not None,
                    "coordinate": coord.to_dict() if coord else None,
                },
            )
            return

        if parsed.path == "/api/locate":
            loc = get_server_location()
            if loc is None:
                self._send_json(503, {"error": "Location services and IP lookup unavailable"})
            else:
                self._send_json(200, loc)
            return

        if parsed.path == "/api/proxy":
            qs = urllib.parse.parse_qs(parsed.query)
            target = (qs.get("url") or [""])[0]
            try:
                status, content_type, body = forward_request(target, method="GET")
                try:
                    self.send_response(status)
                    self.send_header("Content-Type", content_type)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
                    pass
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:  # noqa: BLE001
                self._send_json(502, {"error": f"Upstream request failed: {exc}"})
            return

        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)

        if parsed.path == "/api/validate-route":
            try:
                data = self._read_json_body()
                waypoints = [
                    LatLng(lat=float(wp["lat"]), lng=float(wp["lng"]))
                    for wp in data.get("waypoints", [])
                ]
                geometry = [
                    LatLng(lat=float(pt["lat"]), lng=float(pt["lng"]))
                    for pt in data.get("geometry", [])
                ]
                reported_distance_m = data.get("reported_distance_m")
                if reported_distance_m is not None:
                    reported_distance_m = float(reported_distance_m)
                result = validate_route(
                    waypoints=waypoints,
                    geometry=geometry,
                    reported_distance_m=reported_distance_m,
                )
                self._send_json(200, result.to_dict())
            except (KeyError, TypeError, ValueError) as exc:
                self._send_json(400, {"error": f"Invalid route validation payload: {exc}"})
            return

        if parsed.path == "/api/export-gpx":
            try:
                data = self._read_json_body()
                name = str(data.get("name", "Atlas Maps Route"))
                points: List[LatLng] = [
                    LatLng(lat=float(pt["lat"]), lng=float(pt["lng"]))
                    for pt in data.get("geometry", [])
                ]
                gpx = build_gpx(name, points).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/gpx+xml; charset=utf-8")
                self.send_header("Content-Length", str(len(gpx)))
                self.end_headers()
                self.wfile.write(gpx)
            except (KeyError, TypeError, ValueError) as exc:
                self._send_json(400, {"error": f"Invalid GPX payload: {exc}"})
            return

        if parsed.path == "/api/proxy":
            qs = urllib.parse.parse_qs(parsed.query)
            target = (qs.get("url") or [""])[0]
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0 or length > 2 * 1024 * 1024:
                    raise ValueError("Proxy POST body out of range")
                raw_body = self.rfile.read(length) if length > 0 else b""
                ct = self.headers.get("Content-Type", "application/json")
                status, resp_ct, resp_body = forward_request(
                    target, method="POST", body=raw_body, content_type=ct
                )
                self.send_response(status)
                self.send_header("Content-Type", resp_ct)
                self.send_header("Content-Length", str(len(resp_body)))
                self.end_headers()
                self.wfile.write(resp_body)
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:  # noqa: BLE001
                self._send_json(502, {"error": f"Upstream request failed: {exc}"})
            return

        self._send_json(404, {"error": "Endpoint not found"})


def create_server(host: str = "127.0.0.1", port: int = 8080) -> ThreadingHTTPServer:
    handler = functools.partial(AtlasRequestHandler, directory=str(STATIC_DIR))
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Atlas Maps local server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8080)
    args = parser.parse_args()
    srv = create_server(args.host, args.port)
    print(f"Atlas Maps listening on http://{args.host}:{srv.server_port}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
