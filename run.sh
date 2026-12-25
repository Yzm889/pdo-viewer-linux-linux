#!/usr/bin/env bash
# 启动 PDO Viewer 的本地 HTTP 服务器并打开浏览器
set -e
cd "$(dirname "$0")"
PORT="${1:-8901}"
python3 -m http.server "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!
sleep 1
URL="http://127.0.0.1:$PORT/"
echo "PDO Viewer running at $URL"
echo "按 Ctrl+C 停止"
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$URL" >/dev/null 2>&1 || true
fi
trap 'kill $SERVER_PID 2>/dev/null' EXIT INT TERM
wait $SERVER_PID
