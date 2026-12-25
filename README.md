# PDO Viewer (Linux)

一个**开源的 Pepakura Designer `.pdo` 查看器**，在 Linux 上无需 Wine / 虚拟机即可打开 `.pdo` 纸模文件。

![screenshot](docs/screenshot.png)

## 功能

- **3D 模型 + 2D 展开图并排显示**
  - 左侧 3D 模型：鼠标左键拖动旋转、滚轮缩放、右键平移
  - 右侧 2D 展开图：滚轮缩放、拖动平移
- **悬停切割边 → 显示配对连线**（Pepakura 的核心功能）
  - 展开图上鼠标移到一条切割边（切线），会高亮它**以及它要对接的另一条边**，并用红色连线连起来
  - 同时 3D 视图高亮这条 3D 边（黄粗线 + 端点红球）+ 两个相邻面
- **点击联动**
  - 在 2D 展开图上点某个纸片（块）→ 3D 里该纸片的所有面变亮黄
  - 在 3D 模型上点某个面 → 2D 里高亮它所属的纸片（黄色填充）
- **纸片布局**（PDO 里预存的展开坐标 + 纸片偏移）
- **折线 / 切线**：山折（红虚线）、谷折（蓝虚线）、切线（白实线）
  - 山/谷折 = 相邻两面法线叉积 · 边向量 的符号判定（与 Pepakura 的 SVG 导出算法一致）
  - 共面接缝默认隐藏（不需要折）；工具栏「显示折线」「显示边线」可分别开关
- **面不凌乱**：只画切线 + 折线，不显示三角网格

## 运行

直接用浏览器打开（需要本地 HTTP 服务器，因为用了 ES modules）：

```bash
# 方式 1: 用 python 起个服务器
cd pdo-viewer-linux
python3 -m http.server 8901
# 然后浏览器打开 http://127.0.0.1:8901/

# 方式 2: 加个启动脚本
./run.sh
```

打开页面后，点「打开 .pdo」选择文件，或者把 `.pdo` 文件拖到窗口里。

也可以用 URL 参数直接加载：`http://127.0.0.1:8901/?file=1.pdo`

## 桌面版（Electron）

也可以用 Electron 当作 Linux 桌面应用运行（窗口 + 系统文件对话框 + 命令行打开 .pdo）：

```bash
# 1) 下载 Electron 运行时（只需一次，约 106MB）
mkdir -p electron/dist
curl -L -o /tmp/electron.zip https://cdn.npmmirror.com/binaries/electron/v33.4.0/electron-v33.4.0-linux-x64.zip
unzip -q /tmp/electron.zip -d electron/dist/

# 2) 启动
./run-electron.sh              # 打开空白窗口
./run-electron.sh 模型.pdo      # 直接打开某个 pdo
```

桌面上已放了一个 `PDO Viewer.desktop` 图标。

### 环境要点

- 本机环境里 `ELECTRON_RUN_AS_NODE=1` 会被继承，导致 electron 当 node 跑而报 `Cannot find module 'electron'`。
  `run-electron.sh` 已经 `unset ELECTRON_RUN_AS_NODE`。
- Electron 主进程用 CommonJS（`.cjs`），因为前端 `package.json` 设了 `"type": "module"`。

## 技术栈

- 纯前端（无构建）：ES modules + **three.js**（3D）+ **SVG**（2D）+ 原生 JS
- **PDO 解析器**：从 [pepakura-pdo-toolkit](https://github.com/jbhbububuv/pepakura-pdo-toolkit) 的 Python 实现移植到 JavaScript（`src/pdo.js`）
  - 读取几何段：部件、顶点、面、边
  - 读取尾部元数据：纸片位置（`pieces[i].rect`）
- 参考了 [DDINGJOO/pdo-viewer](https://github.com/DDINGJOO/pdo-viewer)（macOS 版）的交互设计

## 目录结构

```
pdo-viewer-linux/
├── index.html          主界面
├── styles.css
├── run.sh              启动脚本（起本地服务器）
├── src/
│   ├── pdo.js          PDO 二进制解析（几何 + 元数据）
│   ├── viewer3d.js     3D 视图（three.js）
│   ├── pattern2d.js    2D 展开图（SVG）
│   └── app.js          主程序（文件打开、联动）
└── vendor/
    ├── three.module.js
    └── addons/controls/OrbitControls.js
```

## PDO 数据要点（给想改代码的人）

- `face.corners[j].x / .y` = 该面在**纸片局部**的展开坐标（mm）
- `face.f2` = 所属纸片的下标
- 纸片在纸面上的偏移在**尾部元数据** `meta.pieces[f2].rect`（前两个是 x,y）
- 展开图坐标 = `corner.x + pieces[f2].rect[0]`，`corner.y + pieces[f2].rect[1]`
- 边的 `b1` 字段：`1`=折线（展开图里两面相连），`0`=切线（要裁开）
- 切线在 2D 里会出现两段（分属两个纸片），它们互相**配对**（= 要粘接）
- `edge.f1 / f2` = 该边两侧的面索引

## 许可

MIT
