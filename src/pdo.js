// PDO 解析器（从 pepakura-pdo-toolkit 的 Python 实现移植）
// PDO 是 Pepakura Designer 的二进制格式（version 3 / 5 / 6）。
// 这里只读几何段：部件、顶点、面、边（含 f1/f2 邻接、b1 折线标记）。

class Reader {
  constructor(bytes) {
    this.d = bytes;      // Uint8Array
    this.o = 0;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  u8() { return this.d[this.o++]; }
  u32() { const v = this.dv.getUint32(this.o, true); this.o += 4; return v; }
  i32() { const v = this.dv.getInt32(this.o, true); this.o += 4; return v; }
  f64() { const v = this.dv.getFloat64(this.o, true); this.o += 8; return v; }
  bytes(n) { const b = this.d.subarray(this.o, this.o + n); this.o += n; return b; }
  skip(n) { this.o += n; }
}

function u32At(d, o) {
  return new DataView(d.buffer, d.byteOffset).getUint32(o, true);
}
function f64At(d, o) {
  return new DataView(d.buffer, d.byteOffset).getFloat64(o, true);
}

function decodeName(raw, key, utf16) {
  const b = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) b[i] = (raw[i] - key) & 0xff;
  let s;
  if (utf16) {
    // UTF-16LE
    let out = '';
    for (let i = 0; i + 1 < b.length; i += 2) {
      out += String.fromCharCode(b[i] | (b[i + 1] << 8));
    }
    s = out;
    return s.replace(/\u0000+$/, '');
  }
  // ANSI：末字节是未加密 NUL
  s = '';
  for (let i = 0; i < b.length - 1; i++) s += String.fromCharCode(b[i]);
  return s;
}

// 指纹 32 hex 校验
function fpIsHex(d, off, n, key) {
  if (off + n > d.length) return false;
  let s = '';
  if (n === 66) {
    for (let i = 0; i < 64; i += 2) {
      const v = (d[off + i] - key) & 0xff;
      s += String.fromCharCode(v);
    }
  } else {
    for (let i = 0; i < 32; i++) {
      const v = (d[off + i] - key) & 0xff;
      s += String.fromCharCode(v);
    }
  }
  return /^[0-9a-f]+$/.test(s);
}

function locatePwRecord(d) {
  if (d.length < 0x60) return { F: -1, end: -1, legacy: false };
  const hdr = u32At(d, 0x16);
  const ko = 0x1a + hdr;
  if (ko + 8 > d.length) return { F: -1, end: -1, legacy: false };
  let key = d[ko];
  const V = u32At(d, 0x0a);

  if (V === 6 && hdr >= 0 && hdr <= 0x100) {
    const n = u32At(d, ko + 4);
    const p = ko + 8 + n;
    if (n >= 0 && n < 0x4000 && p + 4 <= d.length) {
      const sz = u32At(d, p);
      if (sz >= 0 && sz <= 0x100) {
        const cand = p + 4 + sz;
        if (cand + 80 <= d.length) {
          const flen = u32At(d, cand + 6);
          const flag = u32At(d, cand);
          if ((flag === 0 || flag === 1 || flag === 2) &&
              (flen === 33 || flen === 66) && fpIsHex(d, cand + 10, flen, key)) {
            const rec = 6 + 4 + flen;
            const nDbl = u32At(d, cand + rec);
            return { F: cand, end: cand + rec + 4 + nDbl * 8, legacy: false };
          }
        }
      }
    }
  }

  // legacy 锚点
  if (d[0x1a] === 0x50 && d[0x1b] === 0x65 && d[0x1c] === 0x70 && d[0x1d] === 0x61 &&
      d[0x1e] === 0x6b && d[0x1f] === 0x75 && d[0x20] === 0x72 && d[0x21] === 0x61) {
    key = u32At(d, 0x2e) & 0xff;
  }
  let C = 0x14;
  while (true) {
    // 查找 0x21 0x00
    let found = -1;
    for (let i = C; i + 1 < Math.min(0x300, d.length); i++) {
      if (d[i] === 0x21 && d[i + 1] === 0x00) { found = i; break; }
    }
    if (found < 0) return { F: -1, end: -1, legacy: false };
    if (fpIsHex(d, found + 4, 32, key)) {
      const F = found - 6;
      return { F, end: F + 42, legacy: true };
    }
    C = found + 1;
  }
}

// 解析几何段
function parseGeom(d) {
  const { F, end, legacy } = locatePwRecord(d);
  if (F < 0) throw new Error('不是可识别的 PDO 文件（定位不到密码记录）');

  const hdr = u32At(d, 0x16);
  const key = d[0x1a + hdr];
  const utf16 = hdr === 40;
  const start = legacy ? end + 3 : end;

  const r = new Reader(d);
  r.o = start;

  // 头部 4 个 f64
  const head4 = [r.f64(), r.f64(), r.f64(), r.f64()];
  const nparts = r.u32();
  if (nparts > 100000) throw new Error('部件数异常: ' + nparts);

  const parts = [];
  for (let pi = 0; pi < nparts; pi++) {
    const ln = r.u32();
    const rawName = r.bytes(ln);
    const name = decodeName(rawName, key, utf16);
    r.u8(); // part flag

    const nA = r.u32();
    const A = [];
    for (let i = 0; i < nA; i++) {
      A.push([r.f64(), r.f64(), r.f64()]);
    }

    const nB = r.u32();
    const faces = [];
    for (let i = 0; i < nB; i++) {
      const f1 = r.u32();
      const f2 = r.u32();
      const nx = r.f64(), ny = r.f64(), nz = r.f64();
      const dpl = r.f64();
      const cnt = r.u32();
      const cs = [];
      for (let j = 0; j < cnt; j++) {
        const idx = r.u32();
        const x2d = r.f64();
        const y2d = r.f64();
        const u = r.f64();
        const v = r.f64();
        r.u8();          // flag
        r.f64();         // C_file
        r.f64(); r.f64(); // π/4
        r.skip(24);      // 6×u32
        cs.push({ idx, x: x2d, y: y2d, u, v });
      }
      faces.push({ f1, f2, n: [nx, ny, nz], d: dpl, corners: cs });
    }

    const nC = r.u32();
    const edges = [];
    for (let i = 0; i < nC; i++) {
      edges.push({
        f1: r.u32(), f2: r.u32(),
        v1: r.u32(), v2: r.u32(),
        b1: r.u8(), b2: r.u8(), x: r.u32(),
      });
    }

    parts.push({ name, A, faces, edges });
  }

  return {
    parts,
    geomEnd: r.o,
    legacy,
    head4x64: head4,
    key,
    utf16,
    V: u32At(d, 0x0a),
    build: u32At(d, 0x12),
    hdrExt: hdr,
  };
}

// 便捷：从 ArrayBuffer 解析
function parsePdoBuffer(buffer) {
  const d = new Uint8Array(buffer);
  const geom = parseGeom(d);
  geom.meta = parseMeta(d, geom.geomEnd, geom.key, geom.utf16);
  return geom;
}

// 浏览器文件读取
async function parsePdoFile(file) {
  const buf = await file.arrayBuffer();
  const geom = parsePdoBuffer(buf);
  geom.fileName = file.name;
  geom.fileSize = file.size;
  return geom;
}



export { parsePdoBuffer, parsePdoFile, parseGeom, locatePwRecord };

// ─────────────────────────────────────────────────────────────
// 尾部元数据解析（纸片位置 rect 等）
// 移植自 pdo_to_image.py 的 parse_meta
// ─────────────────────────────────────────────────────────────

function skipName(r, key, utf16) {
  const ln = r.u32();
  const raw = r.bytes(ln);
  return decodeName(raw, key, utf16);
}

function skipRecB(r, key, utf16) {
  r.skip(48);
  skipName(r, key, utf16);
  const n = r.u32();
  for (let i = 0; i < n; i++) skipName(r, key, utf16);
}

function skipRecC(r) {
  r.skip(32);
  const clen = u32At(r.d, r.o + 8);
  r.skip(12 + clen);
}

function skipRecD(r) {
  const n = r.u32();
  r.skip(4 * n);
}

function parseSettings(r, key, utf16) {
  const start = r.o;
  const st = {};
  st.bools = [];
  for (let i = 0; i < 5; i++) {
    const b = r.u8();
    if (b > 1) throw new Error('bool 非法');
    st.bools.push(b);
  }
  st.u0 = r.u32();
  r.u8();
  st.u14 = [r.u32(), r.u32(), r.u32(), r.u32()];
  st.u5 = r.u32();
  if (st.u5 > 11) throw new Error('iPaperType 非法');
  if (st.u5 === 11) {
    const w = r.f64(), h = r.f64();
    if (!(w > 1 && w < 5000 && h > 1 && h < 5000)) throw new Error('自定义纸张尺寸非法');
  }
  st.u68 = [r.u32(), r.u32(), r.u32()];
  if (st.u68[0] > 1 || st.u68[1] > 200 || st.u68[2] > 200) throw new Error('版面/边距非法');
  st.start = start;
  st.end = r.o;
  return st;
}

export function parseMeta(d, geomEnd, key, utf16) {
  try {
    const r = new Reader(d);
    r.o = geomEnd;
    const nNaming = r.u32();
    if (nNaming > 10000) return null;
    const names = [];
    for (let i = 0; i < nNaming; i++) {
      names.push(skipName(r, key, utf16));
      r.skip(80);
      if (r.u8() === 1) {
        r.skip(12);
        r.skip(u32At(d, r.o - 4));
      }
    }
    const namingEnd = r.o;
    const flagA = r.u8();
    if (!flagA) {
      return { nNaming, naming: names, flagA: 0, pieces: [], counts: {},
               settings: null, namingEnd };
    }
    const base = r.o + 41;
    for (const ncounts of [5, 4]) {
      try {
        const q = new Reader(d);
        q.o = base;
        const nD = q.u32();
        if (nD > 100000) throw new Error('nD 非法');
        const pieces = [];
        for (let i = 0; i < nD; i++) {
          const pid = q.u32();
          const rect = [q.f64(), q.f64(), q.f64(), q.f64()];
          const nm = skipName(q, key, utf16);
          const nsub = q.u32();
          for (let j = 0; j < nsub; j++) {
            q.u8(); q.u32();
            for (let k = 0; k < 2; k++) {
              if (d[q.o]) { q.u8(); q.u32(); q.u32(); }
              else q.u8();
            }
          }
          pieces.push({ id: pid, rect, name: nm });
        }
        const counts = { nD };
        const nE = q.u32();
        if (nE > 100000) throw new Error('nE 非法');
        counts.nE = nE;
        for (let i = 0; i < nE; i++) skipRecB(q, key, utf16);
        const nF = q.u32();
        if (nF > 100000) throw new Error('nF 非法');
        counts.nF = nF;
        for (let i = 0; i < nF; i++) skipRecC(q);
        const nG = q.u32();
        if (nG > 100000) throw new Error('nG 非法');
        counts.nG = nG;
        for (let i = 0; i < nG; i++) skipRecC(q);
        if (ncounts === 5) {
          const nH = q.u32();
          if (nH > 100000) throw new Error('nH 非法');
          counts.nH = nH;
          for (let i = 0; i < nH; i++) skipRecD(q);
        }
        const st = parseSettings(q, key, utf16);
        return { nNaming, naming: names, flagA: 1, pieces, counts, settings: st,
                 namingEnd, settingsAt: st.start, settingsEnd: st.end };
      } catch (e) {
        continue;
      }
    }
    return null;
  } catch (e) {
    return null;
  }
}
