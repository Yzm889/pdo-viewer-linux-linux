// 主程序：打开 .pdo、3D/2D 联动、信息显示
import { parsePdoBuffer } from './pdo.js';
import { Viewer3D } from './viewer3d.js';
import { PatternView } from './pattern2d.js';


const btnOpen = document.getElementById('btnOpen');
const fileInput = document.getElementById('fileInput');
const fileNameEl = document.getElementById('fileName');
const info3d = document.getElementById('info3d');
const info2d = document.getElementById('info2d');
const view3dCanvas = document.getElementById('view3dCanvas');
const view2dCanvas = document.getElementById('view2dCanvas');
const dropOverlay = document.getElementById('dropOverlay');
const btnReset = document.getElementById('btnReset');
const chkFolds = document.getElementById('chkFolds');
const chkEdges = document.getElementById('chkEdges');

const viewer = new Viewer3D(view3dCanvas);
const pattern = new PatternView(view2dCanvas);

let currentGeom = null;

// ---- 打开文件 ----
btnOpen.addEventListener('click', async () => {
  if (window.pdoDesktop) {
    const p = await window.pdoDesktop.chooseFile();
    if (p) await openByPath(p);
  } else {
    fileInput.click();
  }
});
fileInput.addEventListener('change', async () => {
  if (fileInput.files.length) await openFile(fileInput.files[0]);
});

async function openFile(file) {
  try {
    const buf = await file.arrayBuffer();
    openBuffer(buf, file.name);
  } catch (e) {
    console.error(e);
    alert('无法解析该 PDO 文件：\n' + e.message);
  }
}

/** 用 ArrayBuffer + 文件名打开（浏览器和 Electron 共用） */
function openBuffer(buf, name) {
  try {
    const geom = parsePdoBuffer(buf);
    geom.fileName = name;
    currentGeom = geom;
    fileNameEl.textContent = `${name}  ·  ${geom.parts.length} 部件`;

    viewer.load(geom);
    pattern.load(geom);

    const nv = geom.parts.reduce((s, p) => s + p.A.length, 0);
    const nf = geom.parts.reduce((s, p) => s + p.faces.length, 0);
    const np = pattern.pairs.length;
    info2d.textContent = `${nv} 顶点 · ${nf} 面 · ${np} 处对接边`;

    info3d.textContent = '拖动旋转 · 滚轮缩放';
    applyLayerToggles();
  } catch (e) {
    console.error(e);
    alert('无法解析该 PDO 文件：\n' + e.message);
  }
}

/** 通过 Electron 路径打开 */
async function openByPath(filePath) {
  if (!window.pdoDesktop) return;
  const r = await window.pdoDesktop.readFile(filePath);
  if (r.error) { alert('读文件失败：' + r.error); return; }
  // data 是 Node Buffer（Uint8Array 子类）
  const ab = r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength);
  openBuffer(ab, r.name);
}

// ---- 拖放 ----
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropOverlay.classList.add('active');
});
document.addEventListener('dragleave', (e) => {
  if (e.relatedTarget === null) dropOverlay.classList.remove('active');
});
document.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropOverlay.classList.remove('active');
  const f = e.dataTransfer.files[0];
  if (f) await openFile(f);
});

// ---- 联动：2D 悬停配对 → 3D 高亮 ----
pattern.onPairHover = (p) => {
  if (!p) {
    viewer.clearHighlight();
    viewer.clearEdgeHighlight();
    info2d.textContent = '悬停切割边 → 显示配对连线';
    return;
  }
  info2d.textContent = `3D 边 v${p.v1}-v${p.v2}  面 ${p.face1} ↔ 面 ${p.face2}`;
  pattern.highlightPiece(null);   // 清掉之前的纸片高亮，避免两边状态打架
  if (!currentGeom) return;
  const pi = p.part !== undefined ? p.part : findPartOfFace(p.face1);
  if (pi >= 0 && pi < currentGeom.parts.length) {
    // 3D：高亮配对的两个面 + 这条边（粗线 + 端点球）
    viewer.highlightFaces(pi, [p.face1, p.face2]);
    viewer.highlightEdge(pi, p.v1, p.v2);
  }
};

function findPartOfFace(faceIdx) {
  if (!currentGeom) return -1;
  for (let i = 0; i < currentGeom.parts.length; i++) {
    if (faceIdx < currentGeom.parts[i].faces.length) return i;
  }
  return -1;
}




// ---- 折线（山/谷）悬停：两级高亮（折线亮黄 + 两侧面暗橙） ----
pattern.onFoldHover = (f) => {
  if (!f) {
    viewer.clearHighlight();
    viewer.clearEdgeHighlight();
    info2d.textContent = '悬停切割边 → 显示配对连线';
    return;
  }
  const kindName = f.kind === 'mountain' ? '山折' : (f.kind === 'valley' ? '谷折' : '折线');
  info2d.textContent = `${kindName} · 面 ${f.face1} ↔ 面 ${f.face2}`;
  pattern.highlightPiece(null);
  viewer.highlightFold(f.part, f.v1, f.v2, f.face1, f.face2);
};

// ---- 点击联动：2D 点纸片 ↔ 3D 点面 ----
pattern.onPieceClick = (piece) => {
  if (!piece) {
    viewer.clearHighlight();
    pattern.highlightPiece(null);
    return;
  }
  // 清掉悬停高亮（避免残留）
  pattern.clearHover();
  // 2D 高亮该纸片
  pattern.highlightPiece(piece);
  // 3D 高亮该纸片的所有面
  viewer.highlightFaces(piece.part, piece.faces);
  const nf = piece.faces.length;
  info2d.textContent = `纸片 f2=${piece.f2}（部件 ${piece.part + 1}）· ${nf} 个面`;
};

viewer.onFaceClick = (hit) => {
  if (!hit || hit.face < 0) {
    viewer.clearHighlight();
    pattern.highlightPiece(null);
    return;
  }
  // 找到这个面所属的纸片（f2）
  const part = currentGeom.parts[hit.part];
  const f2 = part.faces[hit.face].f2;
  const piece = pattern.pieces.find(p => p.part === hit.part && p.f2 === f2);
  if (piece) {
    pattern.highlightPiece(piece);
    viewer.highlightFaces(hit.part, piece.faces);
    info2d.textContent = `点击：面 ${hit.face} 属于纸片 f2=${f2}（${piece.faces.length} 个面）`;
  }
};

// ---- URL 参数 ?file=xxx.pdo 直接打开（方便测试/本地引用） ----
async function openFromUrl(url) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const buf = await resp.arrayBuffer();
    const geom = parsePdoBuffer(buf);
    geom.fileName = url.split('/').pop();
    currentGeom = geom;
    fileNameEl.textContent = `${geom.fileName}  ·  ${geom.parts.length} 部件`;
    viewer.load(geom);
    pattern.load(geom);
    const nv = geom.parts.reduce((s, p) => s + p.A.length, 0);
    const nf = geom.parts.reduce((s, p) => s + p.faces.length, 0);
    info2d.textContent = `${nv} 顶点 · ${nf} 面 · ${pattern.pairs.length} 处对接边`;
    applyLayerToggles();
  } catch (e) {
    console.error('openFromUrl', e);
    info2d.textContent = '加载失败: ' + e.message;
  }
}
const qs = new URLSearchParams(location.search);
if (qs.get('file')) openFromUrl(qs.get('file'));

// ---- Electron 集成 ----
if (window.pdoDesktop) {
  // 启动时如果有命令行传入的 .pdo，主动拉取并打开（避免事件早于监听）
  window.pdoDesktop.getStartupFile?.().then((p) => { if (p) openByPath(p); }).catch(() => {});
  window.pdoDesktop.onOpenPdo((p) => openByPath(p));
  window.pdoDesktop.onMenuOpen(async () => {
    const p = await window.pdoDesktop.chooseFile();
    if (p) await openByPath(p);
  });
}

// ---- 图层开关 ----
function applyLayerToggles() {
  if (!pattern) return;
  // 共面接缝默认不显示（不需要折），由「显示边线」控制
  pattern.setLayerVisible('flat', false);
  // 切线由「显示边线」控制
  pattern.setLayerVisible('cut', chkEdges.checked);
  // 山折/谷折由「显示折线」控制
  const foldsOn = chkFolds.checked;
  pattern.setLayerVisible('valley', foldsOn);
  pattern.setLayerVisible('mountain', foldsOn);
}
chkFolds.addEventListener('change', applyLayerToggles);
chkEdges.addEventListener('change', applyLayerToggles);

// ---- 重置视角 ----
btnReset.addEventListener('click', () => {
  viewer._frame();
});
