#!/usr/bin/env bash
# PDO Viewer 桌面版启动器（Electron）
DIR="$(cd "$(dirname "$0")" && pwd)"
ELECTRON="$DIR/electron/dist/electron"

# 如果缺少 Electron 运行时，提示下载
if [ ! -x "$ELECTRON" ]; then
  echo "缺少 Electron 运行时。请下载："
  echo "  https://cdn.npmmirror.com/binaries/electron/v33.4.0/electron-v33.4.0-linux-x64.zip"
  echo "  解压到 $DIR/electron/dist/"
  exit 1
fi

# 清掉环境里的 ELECTRON_RUN_AS_NODE（否则会当成 node 跑）
unset ELECTRON_RUN_AS_NODE

# 传参：第一个参数如果是 .pdo 文件就作为要打开的文件
if [ -n "$1" ] && [ -f "$1" ]; then
  exec "$ELECTRON" "$DIR/electron" --no-sandbox "$1"
else
  exec "$ELECTRON" "$DIR/electron" --no-sandbox
fi
