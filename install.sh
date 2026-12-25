#!/usr/bin/env bash
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.local/share/pdo-viewer"
echo "安装 PDO Viewer 到 $DEST ..."
rm -rf "$DEST"; mkdir -p "$DEST"
cp -r "$SRC"/index.html "$SRC"/styles.css "$SRC"/package.json "$SRC"/src "$SRC"/vendor "$SRC"/electron "$SRC"/PDO-Viewer "$DEST"/
chmod +x "$DEST/PDO-Viewer"
mkdir -p "$HOME/.local/bin"
ln -sf "$DEST/PDO-Viewer" "$HOME/.local/bin/pdo-viewer"
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/pdo-viewer.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=PDO Viewer
Name[zh_CN]=PDO Viewer（纸艺大师开源版）
Comment=Open-source Pepakura .pdo viewer for Linux
Exec=$DEST/PDO-Viewer %f
Icon=application-x-executable
Terminal=false
Categories=Graphics;3DGraphics;
MimeType=application/x-pdo;application/x-wine-extension-pdo;
DESK
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo "安装完成！命令行：pdo-viewer [文件.pdo]"
