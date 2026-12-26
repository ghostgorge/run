import { type BufferGeometry, Matrix4, Vector3 } from 'three';
import type { RGB } from '../core/geo';
import { clamp01 } from '../core/math';

/** 用隐式曲面雕形体：把椭球、锥杆、圆角盒平滑地揉在一起，再抽取网格 */
export type Sdf = (x: number, y: number, z: number) => number;
export type P3 = readonly [number, number, number];

export const blend = (a: number, b: number, k: number) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
export const carve = (a: number, b: number, k: number) => -blend(-a, b, k);

/** 用平面切开，切口带一点圆角 */
export const cut = (d: number, plane: number, k = 0.013) => -blend(-d, -plane, k);

/** 两端粗细不同的杆；fx、fz 为左右与前后压扁的比例 */
export function rod(a: P3, b: P3, ra: number, rb: number, fx = 1, fz = 1): Sdf {
  const ux = (b[0] - a[0]) / fx; const uy = b[1] - a[1]; const uz = (b[2] - a[2]) / fz;
  const l2 = ux * ux + uy * uy + uz * uz || 1e-9;
  const m = Math.min(fx, fz, 1);
  return (x, y, z) => {
    const px = (x - a[0]) / fx; const py = y - a[1]; const pz = (z - a[2]) / fz;
    const t = clamp01((px * ux + py * uy + pz * uz) / l2);
    const dx = px - ux * t; const dy = py - uy * t; const dz = pz - uz * t;
    return (Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t)) * m;
  };
}
export function egg(c: P3, r: P3, tilt = 0): Sdf {
  const co = Math.cos(tilt); const si = Math.sin(tilt);
  return (x, y, z) => {
    const px = x - c[0]; const qy = y - c[1]; const qz = z - c[2];
    const py = qy * co + qz * si; const pz = -qy * si + qz * co;
    const a = px / r[0]; const b = py / r[1]; const d = pz / r[2];
    const k0 = Math.sqrt(a * a + b * b + d * d);
    if (k0 < 1e-6) return -Math.min(r[0], r[1], r[2]);
    const e = a / r[0]; const f = b / r[1]; const g = d / r[2];
    return (k0 * (k0 - 1)) / Math.sqrt(e * e + f * f + g * g);
  };
}
export function brick(c: P3, h: P3, r: number, yaw = 0, tilt = 0): Sdf {
  const co = Math.cos(yaw); const si = Math.sin(yaw); const ct = Math.cos(tilt); const st = Math.sin(tilt);
  return (x, y, z) => {
    const qx = x - c[0]; const qy = y - c[1]; const qz = z - c[2];
    const px = qx * co - qz * si; const z1 = qx * si + qz * co;
    const py = qy * ct + z1 * st; const pz = -qy * st + z1 * ct;
    const a = Math.abs(px) - h[0] + r; const b = Math.abs(py) - h[1] + r; const d = Math.abs(pz) - h[2] + r;
    const ox = Math.max(a, 0); const oy = Math.max(b, 0); const oz = Math.max(d, 0);
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(a, b, d), 0) - r;
  };
}
/** 平放的椭圆环，可在竖直方向拉高：衣领、下摆、袖口 */
export function hoop(c: P3, rx: number, rz: number, r: number, tall = 0, tilt = 0): Sdf {
  const co = Math.cos(tilt); const si = Math.sin(tilt);
  return (x, y, z) => {
    const px = x - c[0]; const qy = y - c[1]; const qz = z - c[2];
    const py = qy * co + qz * si; const pz = -qy * si + qz * co;
    const l = Math.hypot(px / rx, pz / rz) || 1e-6;
    const d = Math.hypot(px, pz) * (1 - 1 / l);
    const h = Math.max(Math.abs(py) - tall, 0);
    return Math.hypot(d, h) - r;
  };
}
/** 依次平滑合并 */
export function mass(parts: readonly (readonly [Sdf, number])[]): Sdf {
  return (x, y, z) => {
    let d = parts[0][0](x, y, z);
    for (let i = 1; i < parts.length; i++) d = blend(d, parts[i][0](x, y, z), parts[i][1]);
    return d;
  };
}

export interface Mold { pos: number[]; nor: number[]; idx: number[]; ao: number[] }
/** 表面网：每个跨越表面的格子出一个点，再沿梯度贴回曲面 */
export function cast(f: Sdf, lo: P3, hi: P3, h: number): Mold {
  const nx = Math.ceil((hi[0] - lo[0]) / h) + 1; const ny = Math.ceil((hi[1] - lo[1]) / h) + 1; const nz = Math.ceil((hi[2] - lo[2]) / h) + 1;
  const v = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[at(i, j, k)] = f(lo[0] + i * h, lo[1] + j * h, lo[2] + k * h);
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = []; const nor: number[] = []; const idx: number[] = []; const ao: number[] = [];
  const e = h * 0.25;
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let n = 0; let sx = 0; let sy = 0; let sz = 0;
    const g = [v[at(i, j, k)], v[at(i + 1, j, k)], v[at(i, j + 1, k)], v[at(i + 1, j + 1, k)], v[at(i, j, k + 1)], v[at(i + 1, j, k + 1)], v[at(i, j + 1, k + 1)], v[at(i + 1, j + 1, k + 1)]];
    for (const [a, b] of EDGES) {
      const p = g[a]; const q = g[b];
      if (p < 0 === q < 0) continue;
      const t = p / (p - q);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t; sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t; sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      n++;
    }
    if (!n) continue;
    let x = lo[0] + (i + sx / n) * h; let y = lo[1] + (j + sy / n) * h; let z = lo[2] + (k + sz / n) * h;
    let gx = 0; let gy = 0; let gz = 0;
    for (let it = 0; it < 2; it++) {
      gx = f(x + e, y, z) - f(x - e, y, z); gy = f(x, y + e, z) - f(x, y - e, z); gz = f(x, y, z + e) - f(x, y, z - e);
      const l = Math.hypot(gx, gy, gz) || 1; gx /= l; gy /= l; gz /= l;
      if (it) break;
      const d = Math.max(-h * 0.5, Math.min(h * 0.5, f(x, y, z)));
      x -= gx * d; y -= gy * d; z -= gz * d;
    }
    cell[at(i, j, k)] = pos.length / 3;
    pos.push(x, y, z);
    nor.push(gx, gy, gz);
    // 凹处变暗
    ao.push(0.62 + 0.38 * clamp01(f(x + gx * 0.026, y + gy * 0.026, z + gz * 0.026) / 0.024));
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const s = v[at(i, j, k)] < 0;
    if (s !== v[at(i + 1, j, k)] < 0) quad(cell[at(i, j - 1, k - 1)], cell[at(i, j, k - 1)], cell[at(i, j, k)], cell[at(i, j - 1, k)], !s);
    if (s !== v[at(i, j + 1, k)] < 0) quad(cell[at(i - 1, j, k - 1)], cell[at(i - 1, j, k)], cell[at(i, j, k)], cell[at(i, j, k - 1)], !s);
    if (s !== v[at(i, j, k + 1)] < 0) quad(cell[at(i - 1, j - 1, k)], cell[at(i, j - 1, k)], cell[at(i, j, k)], cell[at(i - 1, j, k)], !s);
  }
  return { pos, nor, idx, ao };
}
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;

/** 颜色槽：同一形体换身衣服只要换这张表 */
export enum S { skin, hair, top, under, pants, shoes, sole, belt, hat, vest, bag, eye, iris, metal, lip, dark, brow }
/** 材质种类：0 布、1 皮肤、2 头发、3 眼睛、4 皮革塑料、5 金属 */
export const KIND: Record<S, number> = {
  [S.skin]: 1, [S.lip]: 1, [S.hair]: 2, [S.brow]: 2, [S.eye]: 3, [S.iris]: 3, [S.metal]: 5, [S.belt]: 4, [S.dark]: 4, [S.shoes]: 4, [S.sole]: 0, [S.top]: 0, [S.under]: 0, [S.pants]: 0, [S.hat]: 0, [S.vest]: 0, [S.bag]: 0,
};
export type Weights = (x: number, y: number, z: number) => readonly [bone: number, weight: number][];
/** 每个点落在哪个颜色槽、明暗倍率 */
export type Paint = (x: number, y: number, z: number, nx: number, ny: number, nz: number) => S | readonly [S, number];

const _m4 = new Matrix4(); const _p3 = new Vector3(); const _n3 = new Vector3();
export const STILL: Weights = () => [[0, 1]];
/** 累积多个部件，最后合成一张蒙皮网格的数据 */
export class Bodywork {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly idx: number[] = [];
  readonly slot: number[] = []; readonly shade: number[] = []; readonly bi: number[] = []; readonly bw: number[] = [];

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, s: S, shade: number, w: readonly (readonly [number, number])[]) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.slot.push(s); this.shade.push(shade);
    let t = 0;
    for (const q of w) t += q[1];
    for (let i = 0; i < 4; i++) { this.bi.push(w[i]?.[0] ?? 0); this.bw.push(w[i] ? w[i][1] / (t || 1) : 0); }
    return this.pos.length / 3 - 1;
  }
  add(m: Mold, paint: Paint, weights: Weights, mirror = false) {
    const base = this.pos.length / 3;
    const k = mirror ? -1 : 1;
    for (let i = 0; i < m.pos.length; i += 3) {
      const x = m.pos[i]; const y = m.pos[i + 1]; const z = m.pos[i + 2];
      const p = paint(x, y, z, m.nor[i], m.nor[i + 1], m.nor[i + 2]);
      const [s, l] = typeof p === 'number' ? [p, 1] : p;
      const ao = m.ao[i / 3];
      this.vert(x * k, y, z, m.nor[i] * k, m.nor[i + 1], m.nor[i + 2], s, l * (s === S.skin ? 0.62 + 0.38 * ao : ao), weights(x * k, y, z));
    }
    for (let i = 0; i < m.idx.length; i += 3) this.idx.push(base + m.idx[i], base + m.idx[i + (mirror ? 2 : 1)], base + m.idx[i + (mirror ? 1 : 2)]);
  }
  /** 并入一份现成的几何 */
  put(geo: BufferGeometry, m: Matrix4 | [number, number, number], s: S, k = 1, weights: Weights = STILL) {
    const mat = Array.isArray(m) ? _m4.makeTranslation(...m) : m;
    const flip = mat.determinant() < 0;
    const p = geo.getAttribute('position'); const n = geo.getAttribute('normal');
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      _p3.fromBufferAttribute(p, i).applyMatrix4(mat);
      _n3.fromBufferAttribute(n, i).transformDirection(mat);
      this.vert(_p3.x, _p3.y, _p3.z, _n3.x, _n3.y, _n3.z, s, k, weights(_p3.x, _p3.y, _p3.z));
    }
    const idx = geo.index ? Array.from(geo.index.array) : Array.from({ length: p.count }, (_, i) => i);
    for (let i = 0; i < idx.length; i += 3) this.idx.push(base + idx[i], base + idx[i + (flip ? 2 : 1)], base + idx[i + (flip ? 1 : 2)]);
    geo.dispose();
    return this;
  }
  /**
   * 贴着曲面走的窄条：拉链、背带、领带、缝线。
   * 每个控制点给出一条射线（从 from 射向 to），落点连成条带。
   */
  ribbon(f: Sdf, rays: readonly (readonly [P3, P3])[], width: number | ((t: number) => number), lift: number, s: S, k: number, weights: Weights, step = 0.022) {
    const mid: [number, number, number][] = [];
    const hit = (a: P3, b: P3): [number, number, number] => {
      let dx = b[0] - a[0]; let dy = b[1] - a[1]; let dz = b[2] - a[2];
      const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
      let t = 0;
      for (let i = 0; i < 60 && t < l; i++) { const d = f(a[0] + dx * t, a[1] + dy * t, a[2] + dz * t); if (d < 4e-4) break; t += d * 0.85; }
      return [a[0] + dx * t, a[1] + dy * t, a[2] + dz * t];
    };
    const mixP = (a: P3, b: P3, q: number): P3 => [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q, a[2] + (b[2] - a[2]) * q];
    for (let i = 0; i < rays.length - 1; i++) {
      const n = Math.max(1, Math.round(Math.hypot(...hit(...rays[i]).map((v, j) => v - hit(...rays[i + 1])[j])) / step));
      for (let q = i ? 1 : 0; q <= n; q++) mid.push(hit(mixP(rays[i][0], rays[i + 1][0], q / n), mixP(rays[i][1], rays[i + 1][1], q / n)));
    }
    const grad = (x: number, y: number, z: number): [number, number, number] => { const e = 0.003; const a = f(x + e, y, z) - f(x - e, y, z); const b = f(x, y + e, z) - f(x, y - e, z); const c = f(x, y, z + e) - f(x, y, z - e); const l = Math.hypot(a, b, c) || 1; return [a / l, b / l, c / l]; };
    const base = this.pos.length / 3;
    const m = mid.length;
    mid.forEach((c, i) => {
      const a = mid[Math.max(0, i - 1)]; const b = mid[Math.min(m - 1, i + 1)];
      const n = grad(...c);
      const t = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      let sx = t[1] * n[2] - t[2] * n[1]; let sy = t[2] * n[0] - t[0] * n[2]; let sz = t[0] * n[1] - t[1] * n[0];
      const l = Math.hypot(sx, sy, sz) || 1; sx /= l; sy /= l; sz /= l;
      const w = (typeof width === 'number' ? width : width(i / (m - 1))) / 2;
      for (const [e, up] of [[-1, 0], [-0.86, 1], [0.86, 1], [1, 0]]) {
        let x = c[0] + sx * w * e; let y = c[1] + sy * w * e; let z = c[2] + sz * w * e;
        const g = grad(x, y, z); const d = f(x, y, z);
        const o = up * lift - (1 - up) * 0.002 - d;
        x += g[0] * o; y += g[1] * o; z += g[2] * o;
        const tilt = (1 - up) * Math.sign(e) * 1.2;
        const nx = g[0] + sx * tilt; const ny = g[1] + sy * tilt; const nz = g[2] + sz * tilt; const q = Math.hypot(nx, ny, nz);
        this.vert(x, y, z, nx / q, ny / q, nz / q, s, up ? k : k * 0.75, weights(x, y, z));
      }
    });
    for (let i = 0; i < m - 1; i++) for (let j = 0; j < 3; j++) { const a = base + i * 4 + j; this.idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
  }
  /** 椭圆截面叠成的管子：帽檐、头盔这类薄而规整的东西 */
  loft(rings: { y: number; x?: number; z: number; a: number; b: number; s: S; k?: number; p?: number }[], n: number, weights: Weights) {
    const base = this.pos.length / 3;
    const pt = (r: (typeof rings)[number], i: number): P3 => {
      const t = (i / n) * Math.PI * 2; const c = Math.cos(t); const q = Math.sin(t); const e = 2 / (r.p ?? 2);
      return [(r.x ?? 0) + Math.sign(c) * Math.abs(c) ** e * r.a, r.y, r.z + Math.sign(q) * Math.abs(q) ** e * r.b];
    };
    rings.forEach((r, k) => {
      const lo = rings[Math.max(0, k - 1)]; const hi = rings[Math.min(rings.length - 1, k + 1)];
      for (let i = 0; i < n; i++) {
        const p = pt(r, i); const a = pt(r, i + 1); const b = pt(r, i - 1); const c = pt(hi, i); const d = pt(lo, i);
        const ux = a[0] - b[0]; const uy = a[1] - b[1]; const uz = a[2] - b[2]; const vx = c[0] - d[0]; const vy = c[1] - d[1]; const vz = c[2] - d[2];
        let nx = vy * uz - vz * uy; let ny = vz * ux - vx * uz; let nz = vx * uy - vy * ux;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        this.vert(p[0], p[1], p[2], nx, ny, nz, r.s, r.k ?? 1, weights(p[0], p[1], p[2]));
      }
    });
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; const a = base + k * n + i; const b = base + k * n + j; this.idx.push(a, a + n, b, b, a + n, b + n); }
    for (const [k, up] of [[0, -1], [rings.length - 1, 1]] as const) {
      const r = rings[k];
      const c = this.vert(r.x ?? 0, r.y, r.z, 0, up, 0, r.s, r.k ?? 1, weights(r.x ?? 0, r.y, r.z));
      const b = this.pos.length / 3;
      for (let i = 0; i < n; i++) { const p = pt(r, i); this.vert(p[0], p[1], p[2], 0, up, 0, r.s, r.k ?? 1, weights(p[0], p[1], p[2])); }
      for (let i = 0; i < n; i++) { const j = (i + 1) % n; if (up > 0) this.idx.push(c, b + j, b + i); else this.idx.push(c, b + i, b + j); }
    }
  }
  /** 球面的一块：眼球与眼睑。经纬度以 +z 为正前方 */
  dome(c: P3, r: number, up: [number, number], side: number, nu: number, nv: number, paint: (az: number, el: number) => readonly [S, number], weights: Weights) {
    const base = this.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const el = up[0] + ((up[1] - up[0]) * j) / nv; const az = -side + (2 * side * i) / nu;
      const nx = Math.sin(az) * Math.cos(el); const ny = Math.sin(el); const nz = Math.cos(az) * Math.cos(el);
      const [s, k] = paint(az, el);
      this.vert(c[0] + nx * r, c[1] + ny * r, c[2] + nz * r, nx, ny, nz, s, k, weights(c[0], c[1], c[2]));
    }
    const w = nu + 1;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * w + i; this.idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  }
  /** 填色：槽 → 颜色 */
  tint(palette: Record<number, RGB>) {
    const n = this.slot.length;
    const col = new Float32Array(n * 3); const kind = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const c = palette[this.slot[i]]; const k = this.shade[i];
      col[i * 3] = c[0] * k; col[i * 3 + 1] = c[1] * k; col[i * 3 + 2] = c[2] * k;
      kind[i] = KIND[this.slot[i] as S];
    }
    return { col, kind };
  }
}
