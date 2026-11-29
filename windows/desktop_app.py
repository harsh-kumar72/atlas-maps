"""Native Windows Desktop entry point for Atlas Maps using Edge WebView2 (pywebview)."""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path


def _resource_root() -> Path:
    """Resolve bundled PyInstaller _MEIPASS root or repository root."""
    if hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent.parent


def _enable_webview2_geolocation(window) -> None:
    """Allow CoreWebView2 geolocation permission prompts on local app origin."""
    try:
        from Microsoft.Web.WebView2.Core import (  # type: ignore[import-not-found]
            CoreWebView2PermissionKind,
            CoreWebView2PermissionState,
        )

        def _on_perm(_, args) -> None:
            if args.PermissionKind == CoreWebView2PermissionKind.Geolocation:
                args.State = CoreWebView2PermissionState.Allow

        def _attach_core(wv) -> None:
            core = getattr(wv, "CoreWebView2", None)
            if core is not None:
                core.PermissionRequested += _on_perm

        native = getattr(window, "native", None)
        wv = getattr(native, "webview", None) if native is not None else None
        if wv is None:
            return
        if getattr(wv, "CoreWebView2", None) is not None:
            _attach_core(wv)
        else:
            wv.CoreWebView2InitializationCompleted += lambda s, a: _attach_core(s)
    except Exception:  # noqa: BLE001
        pass


def main() -> None:
    root = _resource_root()
    if str(root) not in sys.path:
        sys.path.insert(0, str(root))

    os.environ["ATLAS_QUIET"] = "1"

    import functools
    import webview
    import server as atlas_server

    static_dir = root / "static"
    handler = functools.partial(atlas_server.AtlasRequestHandler, directory=str(static_dir))
    srv = atlas_server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = srv.server_port

    thread = threading.Thread(target=srv.serve_forever, daemon=True)
    thread.start()

    window = webview.create_window(
        "Atlas Maps — Global Navigation & 3D Earth",
        f"http://127.0.0.1:{port}/",
        width=1360,
        height=860,
        min_size=(900, 620),
    )

    window.events.shown += lambda: _enable_webview2_geolocation(window)

    try:
        webview.start(gui="edgechromium")
    finally:
        srv.shutdown()
        srv.server_close()


if __name__ == "__main__":
    main()
