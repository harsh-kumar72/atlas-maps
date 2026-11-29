#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if command -v python3 >/dev/null 2>&1; then
  PY_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PY_BIN="python"
else
  echo "Python 3 is required. Install Python 3 from https://www.python.org/downloads/macos/ or via 'brew install python'."
  exit 1
fi

if "$PY_BIN" -c "import webview" >/dev/null 2>&1; then
  exec "$PY_BIN" "$SCRIPT_DIR/desktop_app.py"
else
  echo "pywebview not found — launching Atlas Maps in your default web browser on http://127.0.0.1:8080/ ..."
  (sleep 1 && open "http://127.0.0.1:8080/") &
  exec "$PY_BIN" "$ROOT_DIR/server.py" --host 127.0.0.1 --port 8080
fi
