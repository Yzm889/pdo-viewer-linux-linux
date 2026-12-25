// 2D 展开图视图（SVG）
// 显示：所有纸片轮廓（切线）、折线、以及悬停时的配对连线。

const SVGNS = 'http://www.w3.org/2000/svg';

export class PatternView {
  constructor(container) {
    this.container = container;
    this.svg = document.createElementNS(SVGNS, 'svg');
    this.svg.setAttribute('width', '100%');
    this.svg.setAttribute('height', '100%');
    this.svg.style.display = 'block';
    this.svg.style.cursor = 'grab';
    this.svg.style.userSelect = 'none';
    container.appendChild(this.svg);

    // 分层：底图（边）、高亮层、连线层
    this.gEdges = document.createElementNS(SVGNS, 'g');
    this.gHL = document.createElementNS(SVGNS, 'g');
    this.gLink = document.createElementNS(SVGNS, 'g');
    this.svg.appendChild(this.gEdges);
    this.svg.appendChild(this.gHL);
    this.svg.appendChild(this.gLink);

    // 视图变换
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.view = null;

    // 数据
    this.segs = [];      // {x1,y1,x2,y2, kind, face}
    this.pairs = [];     // {seg1:[a,b], seg2:[a,b], face1, face2, v1, v2}
    this.foldSegs = [];  // 折线命中区（load 后填充）
    this.pieces = [];    // 纸片
    this.hoverPair = null;
    this.hoverFold = null;
    this._pieceHL = null;
    this._layers = {};

    this._bindEvents();
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => {
        if (this.segs.length) this.fit();
      });
      this._ro.observe(this.container);
    }
  }

  worldToScreen(x, y) {
    return [x * this.scale + this.tx, -y * this.scale + this.ty];
  }
  screenToWorld(sx, sy) {
    return [(sx - this.tx) / this.scale, (this.ty - sy) / this.scale];
  }

  _bindEvents() {
    const svg = this.svg;
    let dragging = false, lx = 0, ly = 0;

    svg.addEventListener('mousedown', (e) => {
      dragging = true; lx = e.clientX; ly = e.clientY;
      svg.style.cursor = 'grabbing';
    });
    window.addEventListener('mouseup', () => {
      dragging = false; svg.style.cursor = 'grab';
    });
    svg.addEventListener('mousemove', (e) => {
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      if (dragging) {
        this.tx += e.clientX - lx;
        this.ty += e.clientY - ly;
        lx = e.clientX; ly = e.clientY;
        this._applyView();
      } else {
        this._hover(mx, my);
      }
    });
    svg.addEventListener('click', (e) => {
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const [wx, wy] = this.screenToWorld(mx, my);
      const piece = this._hitPiece(wx, wy);
      if (this.onPieceClick) this.onPieceClick(piece);
    });
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = svg.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      const [wx, wy] = this.screenToWorld(mx, my);
      this.scale *= factor;
      this.tx = mx - wx * this.scale;
      this.ty = my + wy * this.scale;
      this._applyView();
      this._hover(mx, my);
      // 缩放后如果还在悬停某条边，重画连线（屏幕坐标需要更新）
      if (this.hoverPair) this._drawHover(this.hoverPair);
    }, { passive: false });
  }

  _applyView() {
    const m = `matrix(${this.scale},0,0,${-this.scale},${this.tx},${this.ty})`;
    this.gEdges.setAttribute('transform', m);
    this.gHL.setAttribute('transform', m);
    if (this._pieceHL) this._pieceHL.setAttribute('transform', m);
    // 连线层用屏幕坐标，不设 transform
    this.gLink.removeAttribute('transform');
  }

  // 从 PDO 几何数据构建 2D 图
  load(geom) {
    this.geom = geom;
    this.segs = [];
    this.pairs = [];
    this.foldSegs = [];  // 折线（山/谷）命中区：{x1,y1,x2,y2, kind, face1, face2, v1, v2, part}
    this.pieces = [];   // [{part, f2, faces:[fi], outline:[[x,y],...]}]

    // 纸片偏移：faces 的 f2 是纸片下标，meta.pieces[f2].rect 给出该纸片在纸面上的左上角
    const pieces = (geom.meta && geom.meta.pieces) || [];
    const offsetFor = (f2) => {
      if (f2 >= 0 && f2 < pieces.length && pieces[f2] && pieces[f2].rect) {
        return [pieces[f2].rect[0], pieces[f2].rect[1]];
      }
      return [0, 0];
    };

    geom.parts.forEach((p, pi) => {
      // 每个面加上它所属纸片的偏移（页面坐标）
      const off = p.faces.map(f => offsetFor(f.f2));
      const face2d = (fi) => {
        const f = p.faces[fi];
        if (!f) return null;
        const [dx, dy] = off[fi];
        return f.corners.map(c => [c.x + dx, c.y + dy]);
      };

      // 折线（b1=1）与切线（b1=0）
      p.edges.forEach((e) => {
        const f1 = e.f1, f2 = e.f2;
        const f1c = p.faces[f1];
        if (!f1c) return;
        const [dx, dy] = off[f1];
        const get = (fi, vid) => {
          const f = p.faces[fi];
          if (!f) return null;
          const [ox, oy] = off[fi];
          const c = f.corners.find(c => c.idx === vid);
          return c ? [c.x + ox, c.y + oy] : null;
        };
        const a1 = get(f1, e.v1), b1 = get(f1, e.v2);
        const a2 = get(f2, e.v1), b2 = get(f2, e.v2);

        if (a1 && b1) {
          let kind = 'cut';
          if (e.b1 !== 0) {
            // b1=1 折线：用两侧面法线叉积判断山/谷
            kind = this._foldKind(p, e);
          }
          this.segs.push({
            x1: a1[0], y1: a1[1], x2: b1[0], y2: b1[1],
            kind,
          });
          if (kind === 'valley' || kind === 'mountain') {
            this.foldSegs.push({
              x1: a1[0], y1: a1[1], x2: b1[0], y2: b1[1],
              kind, face1: e.f1, face2: e.f2,
              v1: e.v1, v2: e.v2, part: pi,
            });
          }
        }
        // 切线：两侧分离 → 另一段也要画
        if (e.b1 === 0 && a2 && b2) {
          const same = (Math.hypot(a1[0]-a2[0], a1[1]-a2[1]) < 0.05 &&
                        Math.hypot(b1[0]-b2[0], b1[1]-b2[1]) < 0.05);
          if (!same) {
            this.segs.push({ x1: a2[0], y1: a2[1], x2: b2[0], y2: b2[1], kind: 'cut' });
            this.pairs.push({ seg1: [a1, b1], seg2: [a2, b2],
                              face1: e.f1, face2: e.f2, v1: e.v1, v2: e.v2, part: pi });
          }
        }
      });
    });

    // 构建纸片多边形（按 part + f2 分组，聚合所有面角点）
    const pieceMap = new Map();
    geom.parts.forEach((p, pi) => {
      const off = p.faces.map(f => offsetFor(f.f2));
      p.faces.forEach((f, fi) => {
        const key = pi + ':' + f.f2;
        if (!pieceMap.has(key)) pieceMap.set(key, { part: pi, f2: f.f2, faces: [], pts: [] });
        const rec = pieceMap.get(key);
        rec.faces.push(fi);
        const [dx, dy] = off[fi];
        for (const c of f.corners) rec.pts.push([c.x + dx, c.y + dy]);
      });
    });
    this.pieces = [...pieceMap.values()].map(r => {
      // 用角点做点击检测（point-in-polygon 简化：用 bbox + 所有面三角形）
      return { part: r.part, f2: r.f2, faces: r.faces, pts: r.pts };
    });
    this._buildPieceTriangles();

    this._renderEdges();
    this.fit();
    requestAnimationFrame(() => { this.fit(); });
  }

  // 给每个纸片建立「面三角形」列表用于点到检测
  _buildPieceTriangles() {
    this.pieceTris = [];   // [{pieceIdx, tri:[[x,y],[x,y],[x,y]]}]
    const geom = this.geom;
    const pieces = (geom.meta && geom.meta.pieces) || [];
    const offsetFor = (f2) => {
      if (f2 >= 0 && f2 < pieces.length && pieces[f2] && pieces[f2].rect) return [pieces[f2].rect[0], pieces[f2].rect[1]];
      return [0, 0];
    };
    this.pieces.forEach((pc, idx) => {
      const p = geom.parts[pc.part];
      for (const fi of pc.faces) {
        const f = p.faces[fi];
        const [dx, dy] = offsetFor(f.f2);
        const cs = f.corners.map(c => [c.x + dx, c.y + dy]);
        for (let i = 1; i < cs.length - 1; i++) {
          this.pieceTris.push({ pieceIdx: idx, tri: [cs[0], cs[i], cs[i+1]] });
        }
      }
    });
  }


  /** 山折/谷折判断：s = dot(cross(n1, n2), (p2 - p1))，s>0 -> valley，s<0 -> mountain */
  _foldKind(part, e) {
    const f1 = part.faces[e.f1], f2 = part.faces[e.f2];
    if (!f1 || !f2) return 'fold';
    const n1 = f1.n, n2 = f2.n;
    const a = part.A[e.v1], b = part.A[e.v2];
    if (!a || !b) return 'fold';
    // 先判二面角：夹角 <= 5° 视为共面（不需要折），不区分山/谷
    const dot = Math.max(-1, Math.min(1, n1[0]*n2[0] + n1[1]*n2[1] + n1[2]*n2[2]));
    const ang = Math.acos(dot) * 180 / Math.PI;
    if (ang <= 5.0) return 'flat';
    // 再用叉积符号判断山折/谷折
    const cx = n1[1]*n2[2] - n1[2]*n2[1];
    const cy = n1[2]*n2[0] - n1[0]*n2[2];
    const cz = n1[0]*n2[1] - n1[1]*n2[0];
    const dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2];
    const s = cx*dx + cy*dy + cz*dz;
    return s > 0 ? 'valley' : 'mountain';
  }

  _renderEdges() {
    this.gEdges.innerHTML = '';
    this._layers = {};   // kind -> <path>
    const buckets = { cut: [], valley: [], mountain: [], flat: [] };
    for (const s of this.segs) {
      const d = `M${s.x1.toFixed(2)},${s.y1.toFixed(2)}L${s.x2.toFixed(2)},${s.y2.toFixed(2)}`;
      (buckets[s.kind] || buckets.cut).push(d);
    }

    // 先画不显眼的：共面接缝（淡灰细虚线）
    if (buckets.flat.length) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', buckets.flat.join(''));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#6a6a6a');
      p.setAttribute('stroke-width', '0.35');
      p.setAttribute('stroke-dasharray', '1.5 2');
      this.gEdges.appendChild(p);
      this._layers.flat = p;
    }

    // 谷折（蓝色虚线）
    if (buckets.valley.length) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', buckets.valley.join(''));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#4a86e8');
      p.setAttribute('stroke-width', '0.8');
      p.setAttribute('stroke-dasharray', '3 1.5');
      this.gEdges.appendChild(p);
      this._layers.valley = p;
    }

    // 山折（红色虚线）
    if (buckets.mountain.length) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', buckets.mountain.join(''));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#e05050');
      p.setAttribute('stroke-width', '0.8');
      p.setAttribute('stroke-dasharray', '3 1.5');
      this.gEdges.appendChild(p);
      this._layers.mountain = p;
    }

    // 切线（白色实线）在上层
    if (buckets.cut.length) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', buckets.cut.join(''));
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', '#d8d8d8');
      p.setAttribute('stroke-width', '1');
      this.gEdges.appendChild(p);
      this._layers.cut = p;
    }
  }

  /** 图层显示开关：kind ∈ cut/valley/mountain/flat，或传 null 控制全部 */
  setLayerVisible(kind, visible) {
    if (!this._layers) return;
    const kinds = kind === null ? Object.keys(this._layers) : [kind];
    for (const k of kinds) {
      const el = this._layers[k];
      if (el) el.style.display = visible ? '' : 'none';
    }
  }

  fit() {
    const xs = [], ys = [];
    for (const s of this.segs) { xs.push(s.x1, s.x2); ys.push(s.y1, s.y2); }
    if (!xs.length) return;
    const minx = Math.min(...xs), maxx = Math.max(...xs);
    const miny = Math.min(...ys), maxy = Math.max(...ys);
    const w = maxx - minx, h = maxy - miny;

    const cw = this.container.clientWidth || 800;
    const ch = this.container.clientHeight || 800;
    this.scale = Math.min(cw / (w * 1.35), ch / (h * 1.35));
    this.tx = cw / 2 - (minx + w / 2) * this.scale;
    this.ty = ch / 2 + (miny + h / 2) * this.scale;
    this._applyView();
  }

  /** 高亮某个纸片（在 2D 上叠加填充色） */
  highlightPiece(piece) {
    if (this._pieceHL) { this._pieceHL.remove(); this._pieceHL = null; }
    if (!piece) return;
    const g = document.createElementNS(SVGNS, 'g');
    const geom = this.geom;
    const pieces = (geom.meta && geom.meta.pieces) || [];
    const offFor = (f2) => (f2 >= 0 && f2 < pieces.length && pieces[f2] && pieces[f2].rect) ? [pieces[f2].rect[0], pieces[f2].rect[1]] : [0,0];
    const p = geom.parts[piece.part];
    for (const fi of piece.faces) {
      const f = p.faces[fi];
      const [dx, dy] = offFor(f.f2);
      const pts = f.corners.map(c => `${(c.x+dx).toFixed(2)},${(c.y+dy).toFixed(2)}`).join(' ');
      const poly = document.createElementNS(SVGNS, 'polygon');
      poly.setAttribute('points', pts);
      poly.setAttribute('fill', '#ffd23c');
      poly.setAttribute('fill-opacity', '0.35');
      poly.setAttribute('stroke', 'none');
      g.appendChild(poly);
    }
    // 插入到 gEdges 之前（底层）
    this.svg.insertBefore(g, this.gEdges);
    this._pieceHL = g;
    // 应用当前 view
    g.setAttribute('transform', this.gEdges.getAttribute('transform'));
  }

  /** 点击检测：返回命中的纸片 {part, f2, faces, ...} 或 null */
  _hitPiece(wx, wy) {
    if (!this.pieceTris) return null;
    // 倒序：后画的在上
    for (let i = this.pieceTris.length - 1; i >= 0; i--) {
      const t = this.pieceTris[i].tri;
      if (pointInTri(wx, wy, t[0], t[1], t[2])) {
        const pc = this.pieces[this.pieceTris[i].pieceIdx];
        return pc;
      }
    }
    return null;
  }

  /** 悬停检测：鼠标屏幕坐标 (mx,my) */
  _hover(mx, my) {
    const [wx, wy] = this.screenToWorld(mx, my);
    const thr = 12 / this.scale;

    // 先检测折线（山/谷）——优先于切线配对，因为折线也可能离切线很近
    let folder = null, foldD = Infinity;
    for (const f of this.foldSegs) {
      const d = distPointSeg(wx, wy, [f.x1, f.y1], [f.x2, f.y2]);
      if (d < foldD) { foldD = d; folder = f; }
    }
    // 再检测切线配对
    let best = null, bestD = Infinity;
    for (const p of this.pairs) {
      for (const seg of [p.seg1, p.seg2]) {
        const d = distPointSeg(wx, wy, seg[0], seg[1]);
        if (d < bestD) { bestD = d; best = { p, seg }; }
      }
    }

    // 折线优先（距离更近才用）
    if (folder && foldD <= thr && foldD <= bestD) {
      if (this.hoverFold === folder) return;
      this.hoverFold = folder;
      // 清除切线配对高亮
      this.hoverPair = null;
      this.gHL.innerHTML = '';
      this.gLink.innerHTML = '';
      this._drawFoldHover(folder);
      if (this.onPairHover) this.onPairHover(null);   // 让 app 清掉切线联动
      if (this.onFoldHover) this.onFoldHover(folder);
      return;
    }

    // 否则走原来的切线配对逻辑
    if (!best || bestD > thr) {
      if (this.hoverPair || this.hoverFold) {
        this.hoverPair = null;
        this.hoverFold = null;
        this.gHL.innerHTML = '';
        this.gLink.innerHTML = '';
        if (this.onPairHover) this.onPairHover(null);
        if (this.onFoldHover) this.onFoldHover(null);
      }
      return;
    }
    if (this.hoverPair === best.p) return;
    this.hoverPair = best.p;
    this.hoverFold = null;
    this._drawHover(best.p);
  }

  /** 清掉所有悬停高亮状态（点击纸片时用） */
  clearHover() {
    this.hoverPair = null;
    this.hoverFold = null;
    if (this.gHL) this.gHL.innerHTML = '';
    if (this.gLink) this.gLink.innerHTML = '';
  }

  /** 折线悬停：高亮这条折线（世界坐标，用 gHL） */
  _drawFoldHover(f) {
    this.gHL.innerHTML = '';
    this.gLink.innerHTML = '';
    const l = document.createElementNS(SVGNS, 'line');
    l.setAttribute('x1', f.x1); l.setAttribute('y1', f.y1);
    l.setAttribute('x2', f.x2); l.setAttribute('y2', f.y2);
    l.setAttribute('stroke', '#ffe04a');
    l.setAttribute('stroke-width', '3');
    l.setAttribute('vector-effect', 'non-scaling-stroke');
    this.gHL.appendChild(l);
  }

  _drawHover(p) {
    this.gHL.innerHTML = '';
    this.gLink.innerHTML = '';

    // 高亮两段
    for (const seg of [p.seg1, p.seg2]) {
      const l = document.createElementNS(SVGNS, 'line');
      l.setAttribute('x1', seg[0][0]); l.setAttribute('y1', seg[0][1]);
      l.setAttribute('x2', seg[1][0]); l.setAttribute('y2', seg[1][1]);
      l.setAttribute('stroke', '#ffd23c');
      l.setAttribute('stroke-width', '3');
      l.setAttribute('vector-effect', 'non-scaling-stroke');
      this.gHL.appendChild(l);
    }

    // 连线（屏幕坐标）
    const c1 = [(p.seg1[0][0] + p.seg1[1][0]) / 2, (p.seg1[0][1] + p.seg1[1][1]) / 2];
    const c2 = [(p.seg2[0][0] + p.seg2[1][0]) / 2, (p.seg2[0][1] + p.seg2[1][1]) / 2];
    const [sx1, sy1] = this.worldToScreen(c1[0], c1[1]);
    const [sx2, sy2] = this.worldToScreen(c2[0], c2[1]);

    const ln = document.createElementNS(SVGNS, 'line');
    ln.setAttribute('x1', sx1); ln.setAttribute('y1', sy1);
    ln.setAttribute('x2', sx2); ln.setAttribute('y2', sy2);
    ln.setAttribute('stroke', '#ff5a5a');
    ln.setAttribute('stroke-width', '2');
    this.gLink.appendChild(ln);

    for (const [cx, cy] of [[sx1, sy1], [sx2, sy2]]) {
      const c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', cx); c.setAttribute('cy', cy);
      c.setAttribute('r', '4');
      c.setAttribute('fill', '#ff5a5a');
      this.gLink.appendChild(c);
    }

    // 回调给 app 显示信息
    if (this.onPairHover) this.onPairHover(p);
  }
}

function distPointSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  if (L2 < 1e-12) return Math.hypot(px - a[0], py - a[1]);
  let t = ((px - a[0]) * dx + (py - a[1]) * dy) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a[0] + t * dx), py - (a[1] + t * dy));
}


function pointInTri(px, py, a, b, c) {
  const sign = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  const d1 = sign([px, py], a, b), d2 = sign([px, py], b, c), d3 = sign([px, py], c, a);
  const neg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const pos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(neg && pos);
}
