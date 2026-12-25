// 3D 视图（three.js）
// 显示模型的实体面，不显示三角网格线（保持干净，像 Pepakura 那样）

import * as THREE from '../vendor/three.module.js';
import { OrbitControls } from '../vendor/addons/controls/OrbitControls.js';

export class Viewer3D {
  constructor(container) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(window.devicePixelRatio || 1);
    this.renderer.setSize(container.clientWidth || 600, container.clientHeight || 600);
    this.renderer.setClearColor(0x2a2a2e);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 10000);
    this.camera.position.set(2, 2, 3);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.enablePan = true;

    // 光照
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.6);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.8);
    dir.position.set(3, 5, 4);
    this.scene.add(dir);
    const dir2 = new THREE.DirectionalLight(0xffffff, 0.8);
    dir2.position.set(-3, -2, -4);
    this.scene.add(dir2);

    this.meshes = [];       // 每个部件一个 mesh
    this.highlightMats = [];
    this.selected = -1;

    this._resize = this._resize.bind(this);
    window.addEventListener('resize', this._resize);
    this._animate = this._animate.bind(this);
    this._animate();
    requestAnimationFrame(this._resize);
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(this._resize);
      this._ro.observe(container);
    }

    // 点击检测（pointerdown → pointerup 且位移很小才算点击，避免拖动旋转误触发）
    this.raycaster = new THREE.Raycaster();
    this._pointer = new THREE.Vector2();
    this._downX = 0; this._downY = 0;
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => { this._downX = e.clientX; this._downY = e.clientY; });
    el.addEventListener('pointerup', (e) => {
      const dx = e.clientX - this._downX, dy = e.clientY - this._downY;
      if (Math.hypot(dx, dy) > 4) return;   // 拖动 → 不算点击
      this._onClick(e);
    });
  }

  _resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate() {
    this._raf = requestAnimationFrame(this._animate);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  clear() {
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    this.meshes = [];
    this.highlightMats = [];
    this.selected = -1;
  }

  /** 加载 PDO 几何数据 */
  load(geom) {
    this.clear();
    this._geomPart = geom.parts[0];  // 边高亮用
    this._partsData = geom.parts;
    const baseColor = 0xb8b0a4;

    this.faceRanges = [];   // [{start, count, part}]
    this.faceVertexRanges = [];  // per part: [{start, count}]
    geom.parts.forEach((part, pi) => {
      const fvr = [];
      this.faceVertexRanges.push(fvr);
      const positions = [];
      const normals = [];
      const indices = [];
      let vbase = 0;

      for (let fi = 0; fi < part.faces.length; fi++) {
        const f = part.faces[fi];
        const idxs = f.corners.map(c => c.idx);
        const k = idxs.length;
        // 每个面单独给顶点（不共享），法线用面法线保证平面着色清晰
        // 但这样顶点数翻倍；对显示来说没问题
        for (let j = 0; j < k; j++) {
          const p = part.A[idxs[j]];
          positions.push(p[0], p[1], p[2]);
          normals.push(f.n[0], f.n[1], f.n[2]);
        }
        // 三角化（扇形）
        const start = indices.length;
        for (let j = 1; j < k - 1; j++) {
          indices.push(vbase, vbase + j, vbase + j + 1);
        }
        this.faceRanges.push({ start, count: indices.length - start, part: pi, face: fi });
        fvr.push({ start: vbase, count: k });
        vbase += k;
      }

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      g.setIndex(indices);

      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.85,
        metalness: 0.05,
        side: THREE.DoubleSide,
        flatShading: true,
      });

      const mesh = new THREE.Mesh(g, mat);
      mesh.userData.partIndex = pi;
      mesh.userData.baseColor = baseColor;
      this.scene.add(mesh);
      this.meshes.push(mesh);
    });

    // 让模型居中并适配视距
    this._frame();
    this.renderer.render(this.scene, this.camera);
  }

  _frame() {
    const box = new THREE.Box3();
    for (const m of this.meshes) {
      m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox);
    }
    if (box.isEmpty()) return;

    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z) || 1;

    // 把模型移到原点（先 reset 再减，避免多次调用 _frame 时累积偏移）
    for (const m of this.meshes) {
      m.position.set(0, 0, 0).sub(center);
    }

    this.controls.target.set(0, 0, 0);
    const dist = maxDim * 2.0;
    this.camera.position.set(dist * 0.6, dist * 0.55, dist * 0.7);
    this.camera.near = maxDim / 500;
    this.camera.far = maxDim * 50;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this._resize();
  }



  /** 高亮单个面（partIndex, faceIndex）—— 用在 2D 悬停三联 */


  /** 折线悬停：两级高亮 —— 折线本身（亮黄）+ 两侧面（暗橙），亮度不同便于区分 */
  highlightFold(partIndex, v1, v2, face1, face2) {
    this.clearHighlight();
    this.clearEdgeHighlight();
    const mesh = this.meshes[partIndex];
    if (!mesh) return;
    // 两侧面：亮度稍暗的橙色
    this.highlightFaces(partIndex, [face1, face2], { r: 0.75, g: 0.28, b: 0.10 });
    // 折线本身：亮黄粗线 + 端点球
    this._drawFoldEdge(partIndex, v1, v2);
  }

  _drawFoldEdge(partIndex, v1, v2) {
    const geomPart = this._partsData?.[partIndex] || this._geomPart;
    if (!geomPart) return;
    const A = geomPart.A;
    if (v1 == null || v2 == null || !A[v1] || !A[v2]) return;
    const p1 = new THREE.Vector3(...A[v1]);
    const p2 = new THREE.Vector3(...A[v2]);
    const mesh = this.meshes[partIndex];
    const off = mesh ? mesh.position : new THREE.Vector3();

    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 1e-6) return;
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    const cylGeo = new THREE.CylinderGeometry(len * 0.025, len * 0.025, len, 8);
    const cylMat = new THREE.MeshBasicMaterial({ color: 0xffe04a, depthTest: false });
    const cyl = new THREE.Mesh(cylGeo, cylMat);
    cyl.position.copy(mid).add(off);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    cyl.renderOrder = 1000;
    this.scene.add(cyl);

    const sphGeo = new THREE.SphereGeometry(len * 0.06, 12, 12);
    const sphMat = new THREE.MeshBasicMaterial({ color: 0xff8a3d, depthTest: false });
    const s1 = new THREE.Mesh(sphGeo, sphMat); s1.position.copy(p1).add(off); s1.renderOrder = 1001;
    const s2 = new THREE.Mesh(sphGeo, sphMat); s2.position.copy(p2).add(off); s2.renderOrder = 1001;
    this.scene.add(s1); this.scene.add(s2);

    this._edgeHighlight = [cyl, s1, s2];
  }

  /** 高亮一条 3D 边（v1-v2），画粗线 + 端点小球，方便在 3D 里看清位置 */
  highlightEdge(partIndex, v1, v2) {
    this.clearEdgeHighlight();
    const geomPart = this._partsData?.[partIndex] || this._geomPart;
    if (!geomPart) return;
    const A = geomPart.A;
    if (v1 == null || v2 == null || !A[v1] || !A[v2]) return;
    const p1 = new THREE.Vector3(...A[v1]);
    const p2 = new THREE.Vector3(...A[v2]);

    // 但模型被居中过，需要同样的平移；这里用 mesh.position 的反向
    const mesh = this.meshes[partIndex];
    const off = mesh ? mesh.position : new THREE.Vector3();

    // 线：用一个细长圆柱（粗线）
    const dir = new THREE.Vector3().subVectors(p2, p1);
    const len = dir.length();
    if (len < 1e-6) return;
    const mid = new THREE.Vector3().addVectors(p1, p2).multiplyScalar(0.5);
    const cylGeo = new THREE.CylinderGeometry(len * 0.02, len * 0.02, len, 8);
    const cylMat = new THREE.MeshBasicMaterial({ color: 0xffdd33, depthTest: false });
    const cyl = new THREE.Mesh(cylGeo, cylMat);
    // 对齐方向
    cyl.position.copy(mid).add(off);
    cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    cyl.renderOrder = 1000;
    this.scene.add(cyl);

    // 端点小球
    const sphGeo = new THREE.SphereGeometry(len * 0.05, 12, 12);
    const sphMat = new THREE.MeshBasicMaterial({ color: 0xff5555, depthTest: false });
    const s1 = new THREE.Mesh(sphGeo, sphMat); s1.position.copy(p1).add(off); s1.renderOrder = 1001;
    const s2 = new THREE.Mesh(sphGeo, sphMat); s2.position.copy(p2).add(off); s2.renderOrder = 1001;
    this.scene.add(s1); this.scene.add(s2);

    this._edgeHighlight = [cyl, s1, s2];
  }

  clearEdgeHighlight() {
    if (!this._edgeHighlight) return;
    for (const o of this._edgeHighlight) {
      this.scene.remove(o);
      o.geometry?.dispose?.();
      o.material?.dispose?.();
    }
    this._edgeHighlight = null;
  }

  _onClick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this._pointer.set(x, y);
    this.raycaster.setFromCamera(this._pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.meshes, false);
    if (!hits.length) {
      if (this.onFaceClick) this.onFaceClick(null);
      return;
    }
    const hit = hits[0];
    const mesh = hit.object;
    const partIndex = mesh.userData.partIndex;
    const triIndex = hit.faceIndex;   // 三角形序号（不是 index buffer 下标）
    // faceRanges.start 是 index buffer 下标（= 三角形序号 × 3）
    const idxPos = triIndex * 3;
    let faceIndex = -1;
    for (const r of this.faceRanges) {
      if (r.part === partIndex && idxPos >= r.start && idxPos < r.start + r.count) {
        faceIndex = r.face; break;
      }
    }
    if (this.onFaceClick) this.onFaceClick({ part: partIndex, face: faceIndex });
  }

  /** 高亮一组面（同一个部件内），传 [faceIndex, ...] */
  highlightFaces(partIndex, faceIndexes, color) {
    this.clearHighlight();
    const mesh = this.meshes[partIndex];
    if (!mesh || !faceIndexes.length) return;

    const geo = mesh.geometry;
    const count = geo.attributes.position.count;

    // 用 THREE.Color 转换（sRGB 输入 → 线性工作空间），与 material.color 的语义一致
    const baseCol = new THREE.Color(0xb8b0a4);
    const hlCol = color
      ? new THREE.Color(color.r, color.g, color.b)
      : new THREE.Color(0xffd633);
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colors[i*3] = baseCol.r; colors[i*3+1] = baseCol.g; colors[i*3+2] = baseCol.b;
    }

    for (const faceIndex of faceIndexes) {
      const vr = this.faceVertexRanges[partIndex]?.[faceIndex];
      if (!vr) continue;
      for (let i = 0; i < vr.count; i++) {
        const idx = vr.start + i;
        colors[idx*3] = hlCol.r; colors[idx*3+1] = hlCol.g; colors[idx*3+2] = hlCol.b;
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // 统一材质：任何高亮都改 vertexColors，不碰 material.color（避免白灰跳变）
    mesh.material.vertexColors = true;
    mesh.material.needsUpdate = true;
    this._highlighted = { part: partIndex, faces: faceIndexes.slice() };
  }

  highlightFace(partIndex, faceIndex) {
    this.highlightFaces(partIndex, [faceIndex]);
  }

  clearHighlight() {
    if (!this._highlighted) return;
    const { part } = this._highlighted;
    const mesh = this.meshes[part];
    if (mesh) {
      // 不用删 color attribute（避免 vertexColors 开关切换造成的渲染中间态），
      // 直接把颜色重置成底色，并保持 vertexColors=true 稳定
      const geo = mesh.geometry;
      const count = geo.attributes.position.count;
      const col = new Float32Array(count * 3);
      const baseCol = new THREE.Color(0xb8b0a4);
      for (let i = 0; i < count; i++) {
        col[i*3] = baseCol.r; col[i*3+1] = baseCol.g; col[i*3+2] = baseCol.b;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      mesh.material.needsUpdate = true;
    }
    this._highlighted = null;
  }

  /** 高亮某个部件（传 -1 取消） */
  selectPart(pi) {
    this.selected = pi;
    for (const m of this.meshes) {
      const on = (m.userData.partIndex === pi);
      m.material.color.setHex(on ? 0xff6a3d : m.userData.baseColor);
      m.material.emissive.setHex(on ? 0x331a10 : 0x000000);
    }
  }
}
