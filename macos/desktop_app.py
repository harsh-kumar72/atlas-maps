"""Native macOS Desktop entry point for Atlas Maps using Cocoa WKWebView (pywebview)."""

from __future__ import annotations

import functools
import os
import sys
import threading
from pathlib import Path


def resolve_resource_root() -> Path:
    """Resolve bundled PyInstaller _MEIPASS root (including .app Contents/Frameworks) or repo root."""
    if hasattr(sys, "_MEIPASS"):
        meipass = Path(sys._MEIPASS)  # type: ignore[attr-defined]
        if (meipass / "static").is_dir():
            return meipass
        resources = meipass.parent / "Resources"
        if (resources / "static").is_dir():
            return resources
        return meipass
    return Path(__file__).resolve().parent.parent


def main() -> None:
    root = resolve_resource_root()
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

    os.environ["ATLAS_QUIET"] = "1"

    import webview
    import server as atlas_server

    static_dir = root / "static"
    handler = functools.partial(atlas_server.AtlasRequestHandler, directory=str(static_dir))
    srv = atlas_server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = srv.server_port

    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()

    webview.create_window(
        "Atlas Maps — Global Navigation & 3D Earth",
        f"http://127.0.0.1:{port}/",
        width=1360,
        height=860,
        min_size=(900, 620),
    )

    try:
        webview.start(gui="cocoa" if sys.platform == "darwin" else None)
    finally:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    main()
