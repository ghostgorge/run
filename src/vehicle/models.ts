import {
  BoxGeometry, BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, SphereGeometry, TorusGeometry, Vector3,
} from 'three';
import { Geo, rgb, type RGB } from '../core/geo';
import { clamp01, lerp, smoothstep } from '../core/math';
import { decalTexture } from './decals';
import type { ShapeId, VehicleSpec } from './specs';

/**
 * 参数化车模：侧面轮廓 × 俯视收窄 × 截面曲线放样出车身，再用贴合曲面的薄片加上车窗、车灯和接缝。
 * 局部坐标与物理一致：+Z 车头，+X 左侧，y=0 为地面。
 */

type P3 = [number, number, number];
type Curve = [number, number][];
type Part = 'paint' | 'trim' | 'metal' | 'glass' | 'head' | 'tail';
export type Parts = Record<Part, Geo>;
const newParts = (): Parts => ({ paint: new Geo(), trim: new Geo(), metal: new Geo(), glass: new Geo(), head: new Geo(), tail: new Geo() });

const BLACK = rgb(0x15171a);
const RUBBER = rgb(0x1b1c1e);
const DARK = rgb(0x26292d);
const CHROME = rgb(0xd5dadd);
const STEEL = rgb(0x8d949a);

function curve(c: Curve, x: number) {
  if (x <= c[0][0]) return c[0][1];
  const n = c.length;
  if (x >= c[n - 1][0]) return c[n - 1][1];
  let i = 0;
  while (x > c[i + 1][0]) i++;
  const [x0, y0] = c[i];
  const [x1, y1] = c[i + 1];
  const t = (x - x0) / (x1 - x0);
  // 单调三次：避免过冲
  const d = (k: number) => {
    if (k <= 0 || k >= n - 1) return 0;
    const a = (c[k][1] - c[k - 1][1]) / (c[k][0] - c[k - 1][0]);
    const b = (c[k + 1][1] - c[k][1]) / (c[k + 1][0] - c[k][0]);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = x1 - x0;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * d(i) + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * d(i + 1);
}

interface CarShape {
  /** 引擎盖—腰线—后备箱 */
  top: Curve;
  /** 裙边高度 */
  bottom: Curve;
  /** 截面：高度比例 → 宽度比例 */
  section: Curve;
  planTaper: number; planPow: number;
  noseSlant: Curve; tailSlant: Curve;
  bulge: number;
  crown: number;
  cab: { a: number; b: number; c: number; d: number; roof: number; half: number; windows: [number, number][] };
  arch: number;
  flare: number;
  bed?: { z0: number; z1: number; floor: number };
}

const SHAPES: Partial<Record<ShapeId, CarShape>> = {
  sport: {
    top: [[-2.25, 0.84], [-1.95, 0.9], [-1.3, 0.92], [-0.6, 0.85], [0.7, 0.82], [1.36, 0.8], [1.8, 0.69], [2.25, 0.52]],
    bottom: [[-2.25, 0.36], [-1.85, 0.2], [1.85, 0.17], [2.25, 0.22]],
    section: [[0, 0.93], [0.18, 0.985], [0.42, 1], [0.62, 0.985], [0.82, 0.94], [1, 0.84]],
    planTaper: 0.14, planPow: 4.2, noseSlant: [[0, -0.1], [0.3, 0.02], [1, -0.3]], tailSlant: [[0, 0.16], [0.4, 0.02], [0.85, -0.03], [1, 0.03]], bulge: 0.15, crown: 0.045,
    cab: { a: 0.92, b: 0.1, c: -0.52, d: -1.66, roof: 1.175, half: 0.56, windows: [[0.36, 0.9]] }, arch: 0.4, flare: 0.045,
  },
  sedan: {
    top: [[-2.37, 0.9], [-2.05, 1.0], [-1.4, 1.02], [-0.7, 0.97], [0.8, 0.94], [1.4, 0.92], [2.0, 0.83], [2.37, 0.7]],
    bottom: [[-2.37, 0.34], [-1.95, 0.22], [1.95, 0.2], [2.37, 0.26]],
    section: [[0, 0.94], [0.16, 0.985], [0.42, 1], [0.64, 0.995], [0.86, 0.96], [1, 0.88]],
    planTaper: 0.12, planPow: 5, noseSlant: [[0, -0.05], [0.35, 0.02], [1, -0.18]], tailSlant: [[0, 0.1], [0.4, 0], [1, 0.08]], bulge: 0.13, crown: 0.04,
    cab: { a: 0.98, b: 0.22, c: -0.98, d: -1.78, roof: 1.425, half: 0.62, windows: [[0.17, 0.485], [0.52, 0.9]] }, arch: 0.385, flare: 0.02,
  },
  suv: {
    top: [[-2.32, 1.13], [-2, 1.15], [0.6, 1.13], [1.5, 1.12], [2.05, 1.07], [2.32, 0.99]],
    bottom: [[-2.32, 0.52], [-1.9, 0.4], [1.9, 0.4], [2.32, 0.5]],
    section: [[0, 0.95], [0.12, 0.985], [0.4, 1], [0.7, 1], [0.92, 0.975], [1, 0.93]],
    planTaper: 0.07, planPow: 7, noseSlant: [[0, -0.05], [0.4, 0], [1, -0.07]], tailSlant: [[0, 0.06], [0.4, 0], [1, 0]], bulge: 0.06, crown: 0.035,
    cab: { a: 0.92, b: 0.5, c: -2.12, d: -2.26, roof: 1.86, half: 0.76, windows: [[0.05, 0.3], [0.34, 0.6], [0.64, 0.92]] }, arch: 0.51, flare: 0.055,
  },
  pickup: {
    top: [[-2.7, 1.12], [-2.4, 1.15], [0.9, 1.15], [1.7, 1.15], [2.35, 1.09], [2.7, 0.99]],
    bottom: [[-2.7, 0.52], [-2.2, 0.4], [2.2, 0.38], [2.7, 0.44]],
    section: [[0, 0.95], [0.14, 0.99], [0.42, 1], [0.68, 0.99], [0.9, 0.97], [1, 0.92]],
    planTaper: 0.08, planPow: 7, noseSlant: [[0, -0.06], [0.4, 0.01], [1, -0.1]], tailSlant: [[0, 0.05], [1, 0]], bulge: 0.08, crown: 0.05,
    cab: { a: 1.22, b: 0.56, c: -0.52, d: -0.7, roof: 1.83, half: 0.73, windows: [[0.09, 0.42], [0.46, 0.88]] }, arch: 0.5, flare: 0.06,
    bed: { z0: -2.58, z1: -0.78, floor: 0.72 },
  },
  van: {
    top: [[-2.45, 1.1], [-2, 1.12], [1.4, 1.12], [1.95, 1.05], [2.45, 0.86]],
    bottom: [[-2.45, 0.42], [-2, 0.3], [2, 0.28], [2.45, 0.36]],
    section: [[0, 0.95], [0.14, 0.985], [0.45, 1], [0.8, 0.99], [1, 0.96]],
    planTaper: 0.07, planPow: 7, noseSlant: [[0, -0.04], [0.4, 0.01], [1, -0.16]], tailSlant: [[0, 0.04], [1, 0]], bulge: 0.12, crown: 0.03,
    cab: { a: 1.86, b: 1.02, c: -2.28, d: -2.4, roof: 1.93, half: 0.79, windows: [[0.05, 0.32], [0.36, 0.63], [0.68, 0.93]] }, arch: 0.385, flare: 0.01,
  },
  truck: {
    top: [[-3.4, 1.0], [1, 1.0], [1.4, 1.3], [2.9, 1.3], [3.4, 1.16]],
    bottom: [[-3.4, 0.62], [-2.9, 0.52], [2.9, 0.42], [3.4, 0.46]],
    section: [[0, 0.95], [0.14, 0.99], [0.5, 1], [1, 0.98]],
    planTaper: 0.04, planPow: 9, noseSlant: [[0, 0], [1, -0.05]], tailSlant: [[0, 0], [1, 0]], bulge: 0.05, crown: 0.02,
    cab: { a: 3.24, b: 2.86, c: 1.5, d: 1.42, roof: 2.35, half: 0.92, windows: [[0.2, 0.86]] }, arch: 0.5, flare: 0.01,
    bed: { z0: -3.34, z1: 1.2, floor: 0.92 },
  },
  armor: {
    top: [[-2.95, 1.5], [-2.6, 1.52], [1.7, 1.52], [2.5, 1.44], [2.95, 1.26]],
    bottom: [[-2.95, 0.62], [-2.4, 0.5], [2.4, 0.5], [2.95, 0.6]],
    section: [[0, 0.93], [0.2, 0.985], [0.45, 1], [0.8, 0.985], [1, 0.95]],
    planTaper: 0.06, planPow: 8, noseSlant: [[0, -0.05], [0.4, 0.03], [1, -0.14]], tailSlant: [[0, 0.05], [1, 0]], bulge: 0.04, crown: 0.02,
    cab: { a: 1.74, b: 1.34, c: -2.78, d: -2.88, roof: 2.62, half: 0.98, windows: [[0.1, 0.22], [0.32, 0.44], [0.54, 0.66], [0.78, 0.93]] }, arch: 0.6, flare: 0.05,
  },
};

type Surf = (u: number, v: number) => P3;
/** 在曲面上铺网格；法线取自曲面本身，off 为沿法线外移 */
function patch(g: Geo, f: Surf, u0: number, u1: number, v0: number, v1: number, nu: number, nv: number, col: RGB, off = 0, flip = false) {
  const base = g.count;
  const e = 1e-3;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = lerp(u0, u1, i / nu);
    const v = lerp(v0, v1, j / nv);
    const p = f(u, v);
    const a = f(u + e, v); const b = f(u - e, v); const c = f(u, v + e); const d = f(u, v - e);
    let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
    let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
    let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
    const l = (Math.hypot(nx, ny, nz) || 1) * (flip ? -1 : 1);
    nx /= l; ny /= l; nz /= l;
    g.v(p[0] + nx * off, p[1] + ny * off, p[2] + nz * off, nx, ny, nz, 0, 0, col);
  }
  const w = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = base + j * w + i;
    if (flip) g.idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1);
    else g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
  }
}

function buildCar(spec: VehicleSpec, sh: CarShape) {
  const style: ShapeId = spec.shape ?? spec.id;
  const parts = newParts();
  const cab = newParts();
  const H = spec.length / 2;
  const W = spec.width / 2;
  const zw = [spec.axleF, -spec.axleR];
  const plan = (z: number) => 1 - sh.planTaper * Math.abs(z / H) ** sh.planPow;
  const flare = (z: number) => sh.flare * zw.reduce((a, c) => Math.max(a, Math.exp(-(((z - c) / (sh.arch * 1.15)) ** 4))), 0);
  const topY = (z: number) => curve(sh.top, z);
  const sill = (z: number) => curve(sh.bottom, z);
  const archY = (z: number) => {
    let y = sill(z);
    for (const c of zw) {
      const d = Math.abs(z - c);
      if (d < sh.arch) y = Math.max(y, spec.wheelR + Math.sqrt(sh.arch ** 2 - d * d));
    }
    return y;
  };
  /** 车侧：u 为车长方向坐标 z，v 从裙边到腰线 */
  const side = (sx: number, arches = true) => (z: number, v: number): P3 => {
    const yb = arches ? archY(z) : sill(z);
    const yt = topY(z);
    const y = lerp(yb, yt, v);
    const vv = clamp01((y - sill(z)) / (yt - sill(z)));
    const x = W * plan(z) * curve(sh.section, vv) + flare(z) * (1 - Math.abs(vv - 0.5) * 1.6);
    const f = smoothstep(H * 0.8, H, z);
    const r = smoothstep(H * 0.8, H, -z);
    return [sx * x, y, z + f * curve(sh.noseSlant, vv) + r * curve(sh.tailSlant, vv)];
  };
  // 截面位置：均匀分布 + 轮拱处加密
  const zs: number[] = [];
  for (let i = 0; i <= 26; i++) zs.push(-H + (i / 26) * spec.length);
  for (const c of zw) for (let i = 0; i <= 14; i++) zs.push(c - sh.arch * Math.cos((i / 14) * Math.PI) * 0.9999);
  zs.sort((a, b) => a - b);
  const zz = zs.filter((z, i) => i === 0 || z - zs[i - 1] > 0.012);
  const rows = [0, 0.1, 0.24, 0.4, 0.55, 0.68, 0.8, 0.9, 1];

  const grid = (g: Geo, us: number[], vs: number[], f: Surf, flip: boolean, col: RGB) => {
    const pts = vs.map((v) => us.map((u) => f(u, v)));
    const base = g.count;
    for (let j = 0; j < vs.length; j++) for (let i = 0; i < us.length; i++) {
      const p = pts[j][i];
      const a = pts[j][Math.min(i + 1, us.length - 1)]; const b = pts[j][Math.max(i - 1, 0)];
      const c = pts[Math.min(j + 1, vs.length - 1)][i]; const d = pts[Math.max(j - 1, 0)][i];
      let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
      let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
      let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
      const l = (Math.hypot(nx, ny, nz) || 1) * (flip ? -1 : 1);
      nx /= l; ny /= l; nz /= l;
      g.v(p[0], p[1], p[2], nx, ny, nz, 0, 0, col);
    }
    const w = us.length;
    for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < w - 1; i++) {
      const k = base + j * w + i;
      if (flip) g.idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1);
      else g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
    }
  };
  const ONE: RGB = [1, 1, 1];
  // u 沿 +z、v 向上：+z × +y = -x，因此左侧(+x)需要翻转
  grid(parts.paint, zz, rows, side(1), true, ONE);
  grid(parts.paint, zz, rows, side(-1), false, ONE);

  // 上表面
  const across = [-1, -0.72, -0.4, 0, 0.4, 0.72, 1];
  const topF: Surf = (z, u) => {
    const e = side(1, false)(z, 1);
    return [e[0] * u, e[1] + sh.crown * (1 - u * u), e[2]];
  };
  // 座舱覆盖的部分归到 cab，车内视角时一起隐藏
  const cut0 = sh.cab.d + 0.04;
  const cut1 = sh.cab.a - 0.03;
  const span = (a: number, b: number) => [a, ...zz.filter((z) => z > a + 0.02 && z < b - 0.02), b];
  grid(cab.paint, span(cut0, cut1), across, topF, false, ONE);
  grid(parts.paint, span(cut1, H), across, topF, false, ONE);
  if (!sh.bed) grid(parts.paint, span(-H, cut0), across, topF, false, ONE);
  else {
    const { z0, z1, floor } = sh.bed;
    grid(parts.paint, [-H, z0], across, topF, false, ONE);
    grid(parts.paint, [z1, cut0], across, topF, false, ONE);
    const bz = [z0, ...zz.filter((z) => z > z0 + 0.02 && z < z1 - 0.02), z1];
    const xi = W * 0.8;
    for (const sx of [1, -1]) {
      const rim: Surf = (z, u) => { const e = side(1, false)(z, 1); return [sx * lerp(e[0], xi, u), e[1], e[2]]; };
      grid(parts.trim, bz, [0, 1], rim, sx > 0, DARK);
      const wall: Surf = (z, u) => [sx * xi, lerp(topY(z), floor, u), z];
      grid(parts.trim, bz, [0, 1], wall, sx > 0, DARK);
    }
    parts.trim.quad([-xi, floor, z1], [xi, floor, z1], [xi, floor, z0], [-xi, floor, z0], undefined, rgb(0x2f3236));
    parts.trim.quad([-xi, topY(z1), z1], [xi, topY(z1), z1], [xi, floor, z1], [-xi, floor, z1], undefined, DARK);
    parts.trim.quad([xi, topY(z0), z0], [-xi, topY(z0), z0], [-xi, floor, z0], [xi, floor, z0], undefined, DARK);
    for (let k = 0; k < 7; k++) parts.trim.box(-xi + 0.2 + k * ((xi * 2 - 0.4) / 6), floor, (z0 + z1) / 2, 0.08, 0.02, z1 - z0 - 0.06, 0, BLACK);
  }

  // 前后脸
  const front: Surf = (u, v) => { const e = side(1, false)(H, v); return [e[0] * u, e[1] + (v > 0.9 ? sh.crown * (1 - u * u) * ((v - 0.9) / 0.1) : 0), e[2] + sh.bulge * (1 - u * u)]; };
  const rear: Surf = (u, v) => { const e = side(1, false)(-H, v); return [e[0] * u, e[1] + (v > 0.9 ? sh.crown * (1 - u * u) * ((v - 0.9) / 0.1) : 0), e[2] - sh.bulge * 0.55 * (1 - u * u)]; };
  const us = [-1, -0.85, -0.6, -0.3, 0, 0.3, 0.6, 0.85, 1];
  // 顶面在车头车尾要跟随前后脸的弧度
  grid(parts.paint, us, rows, front, false, ONE);
  grid(parts.paint, us, rows, rear, true, ONE);
  for (const [f, sgn] of [[front, 1], [rear, -1]] as const) {
    const lip: Surf = (u, v) => { const a = topF(sgn * H, u); const b = f(u, 1); return [a[0], lerp(a[1], b[1], v), lerp(a[2], b[2], v)]; };
    grid(parts.paint, us, [0, 1], lip, sgn > 0, ONE);
  }

  // 底盘与轮拱内衬
  const t = parts.trim;
  const y0 = Math.min(...sh.bottom.map((q) => q[1])) + 0.03;
  t.quad([W * 0.9, y0, -H * 0.95], [-W * 0.9, y0, -H * 0.95], [-W * 0.9, y0, H * 0.95], [W * 0.9, y0, H * 0.95], undefined, BLACK);
  for (const c of zw) for (const sx of [1, -1]) {
    const n = 12;
    const xo = side(1)(c, 0)[0] - 0.012;
    const xi = xo - 0.42;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI; const b = ((i + 1) / n) * Math.PI;
      const A: P3 = [0, spec.wheelR + Math.sin(a) * sh.arch, c + Math.cos(a) * sh.arch];
      const B: P3 = [0, spec.wheelR + Math.sin(b) * sh.arch, c + Math.cos(b) * sh.arch];
      const q = (x: number, p: P3): P3 => [sx * x, p[1], p[2]];
      if (sx > 0) { t.quad(q(xo, B), q(xo, A), q(xi, A), q(xi, B), undefined, BLACK); t.quad(q(xi, A), q(xi, B), [sx * xi, 0.2, c], [sx * xi, 0.2, c], undefined, BLACK); }
      else { t.quad(q(xo, A), q(xo, B), q(xi, B), q(xi, A), undefined, BLACK); t.quad(q(xi, B), q(xi, A), [sx * xi, 0.2, c], [sx * xi, 0.2, c], undefined, BLACK); }
      // 轮眉
      if (sh.flare > 0.05) {
        const s1 = side(sx)(c + Math.cos(a) * sh.arch * 0.999, 0); const s2 = side(sx)(c + Math.cos(b) * sh.arch * 0.999, 0);
        t.beam([s1[0] + sx * 0.015, Math.max(s1[1], A[1]), A[2]], [s2[0] + sx * 0.015, Math.max(s2[1], B[1]), B[2]], 0.05, 0.1, DARK);
      }
    }
  }

  // ── 座舱 ──
  const { a: za, b: zb, c: zc, d: zd, roof, half, windows } = sh.cab;
  const baseX = (z: number) => side(1, false)(z, 1)[0] * 0.985;
  const cabSide = (sx: number): Surf => (u, v) => {
    const z0 = lerp(zd, za, u);
    const z1 = lerp(zc, zb, u);
    const x = lerp(baseX(z0), half, v) + 0.035 * Math.sin(v * Math.PI);
    const y = lerp(topY(z0) - 0.015, roof - 0.035 * (2 * u - 1) ** 2, v);
    return [sx * x, y, lerp(z0, z1, v)];
  };
  const screen = (u01: number): Surf => (u, v) => {
    const s = cabSide(1)(u01, v);
    const dir = u01 > 0.5 ? 1 : -1;
    return [s[0] * u, s[1] + lerp(sh.crown, 0.045, v) * (1 - u * u), s[2] + dir * lerp(0.13, 0.05, v) * (1 - u * u)];
  };
  const roofF: Surf = (u, v) => { const e = cabSide(1)(u, 1); const f0 = screen(1)(v, 1); const r0 = screen(0)(v, 1); return [e[0] * v, e[1] + 0.045 * (1 - v * v) + 0.03 * Math.sin(u * Math.PI) * (1 - v * v), lerp(r0[2], f0[2], u)]; };
  const cu = [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1];
  const cv = [0, 0.3, 0.65, 1];
  grid(cab.paint, cu, cv, cabSide(1), true, ONE);
  grid(cab.paint, cu, cv, cabSide(-1), false, ONE);
  grid(cab.paint, [-1, -0.6, -0.2, 0.2, 0.6, 1], cv, screen(1), false, ONE);
  grid(cab.paint, [-1, -0.6, -0.2, 0.2, 0.6, 1], cv, screen(0), true, ONE);
  grid(cab.paint, cu, [-1, -0.7, -0.35, 0, 0.35, 0.7, 1], roofF, false, ONE);
  const GL: RGB = [1, 1, 1];
  patch(cab.glass, screen(1), -0.93, 0.93, 0.03, 0.95, 8, 4, GL, 0.007);
  patch(cab.glass, screen(0), -0.9, 0.9, style === 'pickup' ? 0.2 : 0.06, 0.92, 8, 4, GL, 0.007, true);
  for (const [w0, w1] of windows) {
    patch(cab.glass, cabSide(1), w0, w1, 0.09, 0.92, 5, 4, GL, 0.008, true);
    patch(cab.glass, cabSide(-1), w0, w1, 0.09, 0.92, 5, 4, GL, 0.008);
  }
  // 窗沿饰条
  for (const sx of [1, -1]) patch(cab.trim, cabSide(sx), 0.03, 0.97, 0.0, 0.05, 10, 1, style === 'sedan' ? CHROME : BLACK, 0.012, sx > 0);

  // ── 细节 ──
  const sideP = (part: Geo, z0: number, z1: number, v0: number, v1: number, col: RGB, off = 0.006, nu = 6, nv = 3) => {
    patch(part, side(1, false), z0, z1, v0, v1, nu, nv, col, off, true);
    patch(part, side(-1, false), z0, z1, v0, v1, nu, nv, col, off);
  };
  const seam = (z: number, v0: number, v1: number) => sideP(t, z, z + 0.014, v0, v1, BLACK, 0.004, 1, 8);
  const L1: RGB = [1, 1, 1];
  const doorF = za - (style === 'sport' ? 0.12 : 0.02);
  seam(doorF, 0.12, 1);
  if (style === 'sport') { seam(-0.62, 0.14, 1); } else { seam(lerp(zd, za, windows.length > 2 ? 0.62 : 0.5), 0.12, 1); seam(Math.max(-spec.axleR + sh.arch + 0.02, zd + 0.1), 0.35, 1); }
  // 裙边
  sideP(t, -spec.axleR + sh.arch, spec.axleF - sh.arch, 0, 0.11, DARK, 0.012, 12, 1);
  // 把手与后视镜
  for (const sx of [1, -1]) {
    for (const z of style === 'sport' ? [-0.42] : [lerp(zd, za, 0.56), lerp(zd, za, 0.2)]) {
      const p = side(sx, false)(z, 0.86);
      (style === 'sedan' ? parts.metal : t).box(p[0] + sx * 0.015, p[1], p[2], 0.035, 0.035, 0.17, 0, style === 'sedan' ? CHROME : BLACK, { bottom: true });
    }
    const m = cabSide(sx)(0.93, 0.12);
    cab.paint.box(m[0] + sx * 0.17, m[1] + 0.01, m[2] - 0.06, 0.2, spec.height > 1.7 ? 0.24 : 0.14, 0.1, sx * 0.25, ONE, { bottom: true });
    cab.trim.box(m[0] + sx * 0.06, m[1], m[2] - 0.04, 0.14, 0.05, 0.06, 0, BLACK, { bottom: true });
    cab.glass.quad([m[0] + sx * 0.17 - 0.085, m[1] + 0.02, m[2] - 0.125], [m[0] + sx * 0.17 + 0.085, m[1] + 0.02, m[2] - 0.125], [m[0] + sx * 0.17 + 0.085, m[1] + (spec.height > 1.7 ? 0.23 : 0.13), m[2] - 0.125], [m[0] + sx * 0.17 - 0.085, m[1] + (spec.height > 1.7 ? 0.23 : 0.13), m[2] - 0.125]);
  }
  const F = (part: Geo, u0: number, u1: number, v0: number, v1: number, col: RGB, off = 0.008) => patch(part, front, Math.min(u0, u1), Math.max(u0, u1), v0, v1, 8, 2, col, off);
  const R = (part: Geo, u0: number, u1: number, v0: number, v1: number, col: RGB, off = 0.008) => patch(part, rear, Math.min(u0, u1), Math.max(u0, u1), v0, v1, 8, 2, col, off, true);
  const plate = (f: Surf, v: number, sgn: number) => {
    const p = f(0, v);
    parts.metal.box(p[0], p[1] - 0.06, p[2] + sgn * 0.02, 0.44, 0.13, 0.02, 0, rgb(0x1f56b8), { bottom: true });
  };
  if (style === 'sport') {
    F(t, -0.62, 0.62, 0.06, 0.34, BLACK); F(t, -0.96, -0.7, 0.1, 0.36, BLACK); F(t, 0.7, 0.96, 0.1, 0.36, BLACK);
    for (const s of [1, -1]) { F(parts.head, s * 0.56, s * 0.99, 0.7, 0.84, L1); }
    sideP(parts.head, H - 0.32, H - 0.005, 0.7, 0.84, L1);
    sideP(t, -spec.axleR + sh.arch + 0.04, -spec.axleR + sh.arch + 0.34, 0.5, 0.76, BLACK, 0.008);
    R(parts.tail, -0.97, 0.97, 0.76, 0.86, L1); sideP(parts.tail, -H + 0.003, -H + 0.16, 0.76, 0.86, L1);
    R(t, -0.86, 0.86, 0.02, 0.36, BLACK);
    for (const s of [1, -1]) for (const o of [0.3, 0.42]) { const g = new Geo(); g.cyl(0, 0, 0, 0.05, 0.055, 0.12, 12, CHROME); rotX(g, -Math.PI / 2); move(g, s * o, 0.36, -H - 0.02); append(parts.metal, g); }
    // 尾翼与前铲
    for (const s of [1, -1]) t.box(s * 0.62, 0.88, -1.98, 0.05, 0.2, 0.18, 0, BLACK);
    const wing: Surf = (u, v) => [u * 0.86, 1.08 + 0.05 * v - 0.02 * u * u, -2.16 + v * 0.3];
    patch(parts.paint, (u, v) => { const p = wing(u, 1 - v); return [p[0], p[1] + 0.022, p[2]]; }, -1, 1, 0, 1, 6, 2, ONE);
    patch(t, wing, -1, 1, 0, 1, 6, 2, BLACK);
    t.beam([-0.86, 1.07, -2.16], [0.86, 1.07, -2.16], 0.04, 0.03, BLACK);
    t.box(0, 0.15, H - 0.12, 1.5, 0.03, 0.5, 0, BLACK, { bottom: true });
    for (const s of [1, -1]) { const p = topF(1.25, s * 0.42); t.box(p[0], p[1] + 0.002, p[2], 0.2, 0.014, 0.36, 0, BLACK); }
    plate(rear, 0.5, -1);
  } else if (style === 'sedan') {
    F(t, -0.5, 0.5, 0.46, 0.76, BLACK); F(t, -0.85, 0.85, 0.05, 0.22, DARK);
    for (let k = 0; k < 4; k++) F(parts.metal, -0.48, 0.48, 0.5 + k * 0.065, 0.515 + k * 0.065, CHROME, 0.014);
    for (const s of [1, -1]) F(parts.head, s * 0.55, s * 0.99, 0.62, 0.8, L1);
    sideP(parts.head, H - 0.26, H - 0.005, 0.62, 0.8, L1);
    for (const s of [1, -1]) R(parts.tail, s * 0.48, s * 0.99, 0.66, 0.84, L1);
    sideP(parts.tail, -H + 0.003, -H + 0.24, 0.66, 0.84, L1);
    R(parts.metal, -0.46, 0.46, 0.74, 0.77, CHROME); R(t, -0.9, 0.9, 0.02, 0.2, DARK);
    plate(front, 0.34, 1); plate(rear, 0.5, -1);
  } else {
    const pick = style === 'pickup';
    const heavy = style === 'armor';
    F(t, -0.62, 0.62, 0.5, 0.86, BLACK);
    for (let k = -3; k <= 3; k++) F(pick ? parts.metal : parts.paint, k * 0.165 - 0.02, k * 0.165 + 0.02, 0.5, 0.86, pick ? CHROME : ONE, 0.016);
    for (const s of [1, -1]) F(parts.head, s * 0.68, s * 0.96, 0.56, 0.84, L1);
    for (const s of [1, -1]) R(parts.tail, s * 0.84, s * 0.98, 0.42, 0.86, L1);
    sideP(parts.tail, -H + 0.003, -H + 0.1, 0.42, 0.86, L1);
    // 保险杠
    const bf = front(0, 0.2); const br = rear(0, 0.2);
    (pick ? parts.metal : t).box(0, bf[1] - 0.12, bf[2] + 0.02, spec.width * 0.96, 0.26, 0.2, 0, pick ? CHROME : DARK, { bottom: true });
    (pick ? parts.metal : t).box(0, br[1] - 0.12, br[2] - 0.03, spec.width * 0.94, 0.24, 0.18, 0, pick ? CHROME : DARK, { bottom: true });
    plate(front, 0.32, 1);
    if (pick) {
      // 防滚架与射灯
      for (const s of [1, -1]) { t.beam([s * 0.8, 1.12, -0.92], [s * 0.72, 1.86, -0.86], 0.08, 0.08, BLACK); t.beam([s * 0.72, 1.86, -0.86], [s * 0.8, 1.14, -1.9], 0.07, 0.07, BLACK); }
      t.beam([-0.72, 1.86, -0.86], [0.72, 1.86, -0.86], 0.08, 0.08, BLACK);
      for (const x of [-0.5, -0.17, 0.17, 0.5]) { t.box(x, 1.9, -0.86, 0.24, 0.17, 0.12, 0, BLACK, { bottom: true }); parts.head.box(x, 1.915, -0.79, 0.2, 0.13, 0.02, 0, L1); }
      plate(rear, 0.55, -1);
    } else if (style === 'truck') {
      const box = rgb(0xe6e4dc);
      t.box(0, 0.94, -1.08, 2.26, 1.92, 4.56, 0, box);
      for (let k = 0; k < 7; k++) for (const s of [1, -1]) t.box(s * 1.135, 1.0, -3.1 + k * 0.67, 0.03, 1.8, 0.06, 0, rgb(0xc9c7bf));
      for (const s of [1, -1]) t.box(s * 0.56, 1.0, -3.375, 1.06, 1.78, 0.03, 0, rgb(0xd4d2ca));
      t.box(0, 1.4, -3.4, 0.05, 0.9, 0.03, 0, STEEL);
      plate(rear, 0.4, -1);
    } else if (style === 'van') {
      for (const s of [1, -1]) sideP(t, s > 0 ? 0.62 : -1.9, s > 0 ? 0.64 : -0.55, 0.86, 0.88, BLACK, 0.006, 4, 1);
      plate(rear, 0.55, -1);
    } else if (heavy) {
      // 防撞铲、射击口、爬梯
      const f = front(0, 0.3);
      t.beam([-1.1, 0.62, H + 0.34], [1.1, 0.62, H + 0.34], 0.16, 0.5, BLACK);
      t.beam([-1.1, 0.98, H + 0.2], [1.1, 0.98, H + 0.2], 0.14, 0.12, BLACK);
      for (const s of [1, -1]) { t.beam([s * 0.8, 0.8, H - 0.1], [s * 0.8, 0.72, H + 0.36], 0.14, 0.14, BLACK); t.beam([s * 0.72, 1.5, 2.2], [s * 0.72, 2.5, 1.5], 0.05, 0.05, BLACK); }
      for (const z of [-2.1, -1.2, -0.3]) for (const s of [1, -1]) cab.trim.box(s * 1.07, 1.72, z, 0.05, 0.12, 0.2, 0, BLACK, { bottom: true });
      t.box(0, 0.7, -H - 0.12, 1.5, 0.1, 0.3, 0, BLACK, { bottom: true });
      plate(front, f[1] > 0 ? 0.62 : 0.6, 1); plate(rear, 0.5, -1);
    } else {
      for (const s of [1, -1]) { cab.trim.beam([s * 0.68, roof + 0.07, zc + 0.15], [s * 0.68, roof + 0.07, zb - 0.1], 0.05, 0.05, BLACK); for (const z of [zc + 0.2, (zb + zc) / 2, zb - 0.15]) cab.trim.box(s * 0.68, roof - 0.02, z, 0.05, 0.09, 0.08, 0, BLACK); }
      for (const z of [-1.6, -1.05, -0.5, 0.05]) cab.trim.beam([-0.68, roof + 0.075, z], [0.68, roof + 0.075, z], 0.05, 0.03, BLACK);
      // 备胎
      const w = wheelGeometry(spec); const g = new Geo().add(w); scaleGeo(g, 0.92); rotY(g, -Math.PI / 2); move(g, 0.12, 0.98, -H - 0.13); append(t, g);
      // 防撞杠与涉水喉
      t.beam([-0.55, 0.62, H + 0.12], [0.55, 0.62, H + 0.12], 0.08, 0.08, BLACK); t.beam([-0.42, 0.98, H + 0.1], [0.42, 0.98, H + 0.1], 0.07, 0.07, BLACK);
      for (const s of [1, -1]) t.beam([s * 0.55, 0.62, H + 0.12], [s * 0.42, 0.98, H + 0.1], 0.07, 0.07, BLACK);
      t.beam([-0.98, 1.05, 1.0], [-0.84, 1.85, 0.52], 0.07, 0.07, BLACK);
    }
  }

  // ── 涂装 ──
  const decal = new Geo();
  if (spec.livery) {
    const zF = spec.axleF - sh.arch - 0.05;
    const zR = -spec.axleR + sh.arch + 0.05;
    const mid = (zb + zc) / 2;
    if (spec.livery === 'taxi') {
      cab.trim.box(0, roof + 0.03, mid + 0.2, 0.62, 0.17, 0.2, 0, rgb(0xf6f4ec), { bottom: true });
      sideP(t, -H + 0.35, H - 0.45, 0.1, 0.3, rgb(0xf3efe2), 0.007, 20, 1);
    } else {
      const swat = spec.livery === 'swat';
      const band = swat ? rgb(0xe9ecee) : rgb(0x1746a2);
      sideP(t, zR, zF, 0.4, 0.74, band, 0.007, 14, 2);
      sideP(t, -H + 0.12, H - 0.2, 0.88, 0.93, band, 0.007, 24, 1);
      if (!swat) sideP(t, zR, zF, 0.33, 0.37, rgb(0xd8231a), 0.007, 14, 1);
      const w = Math.min(0.62, (zF - zR) * 0.32);
      const zc0 = (zF + zR) / 2;
      const u0 = swat ? 0.5 : 0;
      for (const sx of [1, -1]) {
        const f: Surf = (u, v) => side(sx, false)(zc0 + (u - 0.5) * 2 * w * -sx, lerp(0.42, 0.72, v));
        decalPatch(decal, f, u0, sx);
      }
      cab.trim.box(0, roof + 0.02, mid + 0.1, spec.width * 0.6, 0.07, 0.34, 0, BLACK, { bottom: true });
      // 车顶的字给航拍视角看
      const rw = half * 0.8;
      const rf: Surf = (u, v) => [(0.5 - u) * 2 * rw, roof + 0.056, mid - 0.62 + (v - 0.5) * rw];
      if (style !== 'sport') decalPatch(decal, rf, u0, 1, swat ? 0 : 0.5);
    }
  }
  return { parts, cab, decal };
}
/** 带贴图坐标的薄片；字图集：左半“警察”，右半“特警”；下排白字、上排蓝字 */
function decalPatch(g: Geo, f: Surf, u0: number, sx: number, v0 = 0) {
  const base = g.count;
  const n = 6;
  const e = 1e-3;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = f(u, j);
    const a = f(u + e, j); const b = f(u - e, j); const c = f(u, j + e); const d = f(u, j - e);
    const nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
    const ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
    const nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
    const l = Math.hypot(nx, ny, nz) || 1;
    g.v(p[0] + (nx / l) * 0.014, p[1] + (ny / l) * 0.014, p[2] + (nz / l) * 0.014, nx / l, ny / l, nz / l, u0 + u * 0.5, v0 + j * 0.5);
  }
  void sx;
  const w = n + 1;
  for (let i = 0; i < n; i++) { const k = base + i; g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w); }
}


// ───────────────────────── 小工具 ─────────────────────────

function append(to: Geo, from: Geo) { to.add(from.geometry()); }
function mapGeo(g: Geo, f: (x: number, y: number, z: number, n: boolean) => P3) {
  for (let i = 0; i < g.pos.length; i += 3) {
    [g.pos[i], g.pos[i + 1], g.pos[i + 2]] = f(g.pos[i], g.pos[i + 1], g.pos[i + 2], false);
    [g.nor[i], g.nor[i + 1], g.nor[i + 2]] = f(g.nor[i], g.nor[i + 1], g.nor[i + 2], true);
  }
}
const move = (g: Geo, dx: number, dy: number, dz: number) => mapGeo(g, (x, y, z, n) => (n ? [x, y, z] : [x + dx, y + dy, z + dz]));
const scaleGeo = (g: Geo, k: number) => mapGeo(g, (x, y, z, n) => (n ? [x, y, z] : [x * k, y * k, z * k]));
const rotX = (g: Geo, a: number) => { const c = Math.cos(a); const s = Math.sin(a); mapGeo(g, (x, y, z) => [x, y * c - z * s, y * s + z * c]); };
const rotY = (g: Geo, a: number) => { const c = Math.cos(a); const s = Math.sin(a); mapGeo(g, (x, y, z) => [x * c + z * s, y, -x * s + z * c]); };

/** 轮子：轴向为 x，外侧朝 +x */
export function wheelGeometry(spec: VehicleSpec): BufferGeometry {
  const g = new Geo();
  const R = spec.wheelR;
  const w = spec.wheelW / 2;
  const seg = 26;
  const ring = (prof: [number, number][], col: RGB) => {
    const base = g.count;
    for (let k = 0; k < prof.length - 1; k++) {
      const [x0, r0] = prof[k]; const [x1, r1] = prof[k + 1];
      const l = Math.hypot(x1 - x0, r1 - r0) || 1;
      const nx = -(r1 - r0) / l; const nr = (x1 - x0) / l;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2; const c = Math.cos(a); const s = Math.sin(a);
        g.v(x0, r0 * c, r0 * s, nx, nr * c, nr * s, 0, 0, col);
        g.v(x1, r1 * c, r1 * s, nx, nr * c, nr * s, 0, 0, col);
      }
      const b = base + k * (seg + 1) * 2;
      for (let i = 0; i < seg; i++) { const q = b + i * 2; g.idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    }
  };
  const rr = R * (spec.bike ? 0.76 : spec.wheelR > 0.4 ? 0.62 : 0.71);
  ring([[-w, rr], [-w, R * 0.93], [-w * 0.72, R], [w * 0.72, R], [w, R * 0.93], [w, rr]], RUBBER);
  const RIM = spec.id === 'sport' ? rgb(0x34383d) : spec.id === 'pickup' ? rgb(0x9aa1a7) : spec.id === 'suv' ? rgb(0x44494e) : rgb(0xb9c0c5);
  ring([[w, rr], [w * 0.92, rr * 0.93], [-w * 0.6, rr * 0.9]], RIM);
  ring([[-w * 0.95, rr * 0.9], [-w, rr]], RIM);
  // 辐条
  const n = spec.bike ? 6 : spec.id === 'sport' ? 10 : 5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a); const s = Math.sin(a);
    const off = spec.id === 'sport' ? 0.02 : 0;
    for (const f of [w * 0.7, ...(spec.bike ? [-w * 0.7] : [])]) g.beam([f * 0.9, c * rr * 0.16, s * rr * 0.16], [f + off, c * rr * 0.95, s * rr * 0.95], rr * (n > 6 ? 0.13 : 0.24), 0.035, RIM);
  }
  const disc = (x: number, r: number, col: RGB, sgn: number) => {
    const b = g.v(x, 0, 0, sgn, 0, 0, 0, 0, col);
    for (let i = 0; i <= 18; i++) { const a = (i / 18) * Math.PI * 2; g.v(x, Math.cos(a) * r, Math.sin(a) * r, sgn, 0, 0, 0, 0, col); }
    for (let i = 0; i < 18; i++) if (sgn > 0) g.idx.push(b, b + i + 1, b + i + 2); else g.idx.push(b, b + i + 2, b + i + 1);
  };
  disc(w * 0.72, rr * 0.22, RIM, 1);
  disc(w * 0.12, rr * 0.72, STEEL, 1);
  disc(-w * 0.8, rr * 0.9, BLACK, -1);
  if (spec.bike) disc(-w * 0.72, rr * 0.22, RIM, -1);
  return g.geometry();
}

/** 沿 z 排列的椭圆截面放样 */
function loft(g: Geo, secs: { z: number; y: number; w: number; h: number }[], col: RGB, pow = 2.4) {
  const n = 16;
  const base = g.count;
  const pt = (s: (typeof secs)[number], i: number): P3 => {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a); const q = Math.sin(a);
    return [Math.sign(c) * Math.abs(c) ** (2 / pow) * s.w, s.y + Math.sign(q) * Math.abs(q) ** (2 / pow) * s.h, s.z];
  };
  secs.forEach((s, k) => {
    for (let i = 0; i <= n; i++) {
      const p = pt(s, i);
      const a = pt(s, i + 1); const b = pt(s, i - 1);
      const c = pt(secs[Math.min(k + 1, secs.length - 1)], i); const d = pt(secs[Math.max(k - 1, 0)], i);
      let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
      let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
      let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      g.v(p[0], p[1], p[2], nx, ny, nz, 0, 0, col);
    }
  });
  const w = n + 1;
  for (let k = 0; k < secs.length - 1; k++) for (let i = 0; i < n; i++) {
    const q = base + k * w + i;
    g.idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
  }
  for (const [k, flip] of [[0, true], [secs.length - 1, false]] as const) {
    const s = secs[k];
    const c = g.v(0, s.y, s.z, 0, 0, flip ? -1 : 1, 0, 0, col);
    for (let i = 0; i <= n; i++) { const p = pt(s, i); g.v(p[0], p[1], p[2], 0, 0, flip ? -1 : 1, 0, 0, col); }
    for (let i = 0; i < n; i++) if (flip) g.idx.push(c, c + i + 2, c + i + 1); else g.idx.push(c, c + i + 1, c + i + 2);
  }
}
/** 两端半径不同的肢体 */
export function limb(g: Geo, a: P3, b: P3, ra: number, rb: number, col: RGB) {
  const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  d.divideScalar(len);
  const s = new Vector3(0, 1, 0).cross(d);
  if (s.lengthSq() < 1e-4) s.set(1, 0, 0);
  s.normalize();
  const u = new Vector3().crossVectors(d, s);
  const n = 10;
  const rings: [number, number][] = [[-ra * 0.7, ra * 0.55], [0, ra], [len, rb], [len + rb * 0.7, rb * 0.55]];
  const base = g.count;
  for (const [t, r] of rings) for (let i = 0; i <= n; i++) {
    const q = (i / n) * Math.PI * 2;
    const nx = s.x * Math.cos(q) + u.x * Math.sin(q); const ny = s.y * Math.cos(q) + u.y * Math.sin(q); const nz = s.z * Math.cos(q) + u.z * Math.sin(q);
    g.v(a[0] + d.x * t + nx * r, a[1] + d.y * t + ny * r, a[2] + d.z * t + nz * r, nx, ny, nz, 0, 0, col);
  }
  const w = n + 1;
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) { const q = base + k * w + i; g.idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w); }
}

function buildBike(spec: VehicleSpec) {
  const parts = newParts();
  const rider = new Geo();
  const helmet = new Geo();
  const { paint, trim, metal, head, tail, glass } = parts;
  const ONE: RGB = [1, 1, 1];
  // 油箱、整流罩、尾部
  loft(paint, [{ z: -0.18, y: 0.8, w: 0.1, h: 0.08 }, { z: -0.05, y: 0.84, w: 0.16, h: 0.12 }, { z: 0.16, y: 0.87, w: 0.19, h: 0.14 }, { z: 0.34, y: 0.86, w: 0.14, h: 0.12 }, { z: 0.42, y: 0.84, w: 0.09, h: 0.08 }], ONE);
  loft(paint, [{ z: 0.36, y: 0.86, w: 0.16, h: 0.16 }, { z: 0.52, y: 0.88, w: 0.19, h: 0.16 }, { z: 0.68, y: 0.84, w: 0.15, h: 0.11 }, { z: 0.8, y: 0.78, w: 0.07, h: 0.05 }], ONE);
  loft(paint, [{ z: -0.16, y: 0.5, w: 0.13, h: 0.12 }, { z: 0.1, y: 0.47, w: 0.18, h: 0.16 }, { z: 0.36, y: 0.52, w: 0.17, h: 0.2 }, { z: 0.5, y: 0.62, w: 0.13, h: 0.14 }], ONE, 3);
  loft(paint, [{ z: -0.92, y: 0.98, w: 0.05, h: 0.03 }, { z: -0.72, y: 0.94, w: 0.1, h: 0.06 }, { z: -0.4, y: 0.84, w: 0.13, h: 0.07 }], ONE);
  loft(trim, [{ z: -0.62, y: 0.955, w: 0.1, h: 0.035 }, { z: -0.4, y: 0.88, w: 0.14, h: 0.05 }, { z: -0.12, y: 0.86, w: 0.12, h: 0.05 }], BLACK);
  // 发动机与车架
  loft(trim, [{ z: -0.24, y: 0.52, w: 0.14, h: 0.16 }, { z: 0.02, y: 0.5, w: 0.15, h: 0.2 }, { z: 0.24, y: 0.52, w: 0.13, h: 0.16 }], DARK, 4);
  for (const s of [1, -1]) {
    metal.beam([s * 0.13, 0.86, 0.36], [s * 0.12, 0.46, -0.28], 0.04, 0.09, STEEL);
    metal.beam([s * 0.12, 0.44, -0.24], [s * 0.11, spec.wheelR, -spec.axleR], 0.04, 0.07, STEEL);
    trim.beam([s * 0.1, 0.8, -0.2], [s * 0.08, 0.9, -0.66], 0.03, 0.04, BLACK);
    trim.box(s * 0.2, 0.36, -0.24, 0.12, 0.03, 0.06, 0, BLACK, { bottom: true });
  }
  { const e = new Geo(); limb(e, [-0.17, 0.42, -0.2], [-0.2, 0.62, -0.86], 0.045, 0.062, STEEL); append(metal, e); }
  // 前叉、车把（随转向一起动）
  const fork = newParts();
  for (const s of [1, -1]) {
    fork.metal.beam([s * 0.105, spec.wheelR, spec.axleF], [s * 0.105, 0.98, 0.42], 0.045, 0.045, CHROME);
    fork.trim.beam([s * 0.08, 0.98, 0.42], [s * 0.34, 1.0, 0.33], 0.03, 0.03, BLACK);
    fork.trim.beam([s * 0.24, 0.99, 0.37], [s * 0.36, 1.0, 0.32], 0.045, 0.045, DARK);
    trim.beam([s * 0.14, 0.96, 0.52], [s * 0.3, 1.1, 0.46], 0.02, 0.02, BLACK);
    trim.box(s * 0.31, 1.08, 0.45, 0.13, 0.07, 0.03, 0, BLACK, { bottom: true });
  }
  { const f = new Geo(); loft(f, [{ z: -0.2, y: 0, w: 0.09, h: 0.03 }, { z: 0, y: 0.05, w: 0.095, h: 0.03 }, { z: 0.2, y: 0, w: 0.08, h: 0.025 }], ONE); move(f, 0, spec.wheelR * 2 - 0.0, spec.axleF); append(fork.paint, f); }
  // 风挡、灯
  patch(glass, (u, v) => [u * lerp(0.15, 0.1, v), lerp(0.99, 1.17, v), lerp(0.62, 0.4, v) - 0.1 * u * u], -1, 1, 0, 1, 6, 3, ONE);
  patch(glass, (u, v) => [u * lerp(0.15, 0.1, v), lerp(0.99, 1.17, v), lerp(0.62, 0.4, v) - 0.1 * u * u - 0.004], -1, 1, 0, 1, 6, 3, ONE, 0, true);
  for (const s of [1, -1]) head.quad([s * 0.09 - 0.055, 0.79, 0.795], [s * 0.09 + 0.055, 0.79, 0.795], [s * 0.1 + 0.05, 0.87, 0.74], [s * 0.1 - 0.05, 0.87, 0.74]);
  tail.box(0, 0.93, -0.93, 0.12, 0.04, 0.03, 0, ONE, { bottom: true });
  metal.box(0, 0.62, -0.93, 0.2, 0.13, 0.015, 0.0, rgb(0xe8c02c), { bottom: true });
  trim.beam([0, 0.9, -0.84], [0, 0.72, -0.94], 0.12, 0.02, BLACK);

  // 骑手
  const jacket = rgb(0x23272c); const jeans = rgb(0x2c3b52); const glove = rgb(0x141517); const boot = rgb(0x2a2018);
  loft(rider, [{ z: -0.4, y: 0.97, w: 0.15, h: 0.1 }, { z: -0.3, y: 1.05, w: 0.165, h: 0.13 }, { z: -0.14, y: 1.18, w: 0.18, h: 0.13 }, { z: 0.02, y: 1.29, w: 0.2, h: 0.12 }, { z: 0.1, y: 1.34, w: 0.13, h: 0.08 }], jacket);
  for (const s of [1, -1]) {
    limb(rider, [s * 0.19, 1.31, 0.02], [s * 0.3, 1.1, 0.12], 0.07, 0.055, jacket);
    limb(rider, [s * 0.3, 1.1, 0.12], [s * 0.3, 1.02, 0.33], 0.052, 0.042, jacket);
    limb(rider, [s * 0.3, 1.02, 0.33], [s * 0.3, 1.01, 0.38], 0.05, 0.045, glove);
    limb(rider, [s * 0.12, 0.96, -0.32], [s * 0.21, 0.8, 0.1], 0.1, 0.07, jeans);
    limb(rider, [s * 0.21, 0.8, 0.1], [s * 0.18, 0.46, -0.24], 0.068, 0.05, jeans);
    limb(rider, [s * 0.19, 0.4, -0.26], [s * 0.2, 0.37, -0.08], 0.055, 0.045, boot);
  }
  const sp = new SphereGeometry(1, 20, 14);
  const h = new Geo().add(sp, ONE); mapGeo(h, (x, y, z, n) => (n ? [x, y, z] : [x * 0.135, 1.5 + y * 0.15, 0.17 + z * 0.165])); append(helmet, h);
  const visor = new Geo();
  patch(visor, (u, v) => [Math.sin(u) * 0.139, 1.5 + v * 0.075, 0.17 + Math.cos(u) * 0.17], -1.15, 1.15, -0.55, 0.75, 10, 3, BLACK);
  append(rider, visor);
  return { parts, fork, rider, helmet };
}

// ───────────────────────── 组装 ─────────────────────────

export interface CarMaterials {
  paint: MeshStandardMaterial; trim: MeshStandardMaterial; metal: MeshStandardMaterial; glass: MeshStandardMaterial; head: MeshStandardMaterial; tail: MeshStandardMaterial;
}
export function carMaterials(color: number, fancy: boolean): CarMaterials {
  const paint = fancy
    ? new MeshPhysicalMaterial({ color, metalness: 0.25, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.25 })
    : new MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.34, envMapIntensity: 1.2 });
  return {
    paint,
    trim: new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1 }),
    metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.85, envMapIntensity: 1.3 }),
    glass: new MeshStandardMaterial({ color: 0x141c22, roughness: 0.06, metalness: 0.6, envMapIntensity: 1.8 }),
    head: new MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.18, metalness: 0.2, emissive: new Color(0xfff2d8), emissiveIntensity: 0.55 }),
    tail: new MeshStandardMaterial({ color: 0x7d0d0a, roughness: 0.25, emissive: new Color(0xff1c0e), emissiveIntensity: 0.35 }),
  };
}

export interface VehicleModel {
  root: Group;
  /** 车身（受悬挂与压弯影响） */
  body: Group;
  /** 座舱外壳，车内视角时隐藏 */
  cabin: Group;
  wheels: Object3D[];
  mats: CarMaterials;
  fork?: Group;
  rider?: Group;
  cockpit?: Cockpit;
  /** 驾驶员眼睛位置 */
  eye: Vector3;
  setColor(hex: number): void;
  /** 警灯 */
  beacon?: { lamps: Mesh<BoxGeometry, MeshBasicMaterial>[]; x: number; y: number; z: number };
}

const addParts = (to: Group, parts: Parts, m: CarMaterials) => {
  for (const k of Object.keys(parts) as Part[]) {
    if (!parts[k].idx.length) continue;
    const mesh = new Mesh(parts[k].geometry(), m[k]);
    mesh.castShadow = k !== 'head' && k !== 'tail';
    mesh.receiveShadow = true;
    mesh.name = k;
    to.add(mesh);
  }
};

export function createVehicleModel(spec: VehicleSpec, color: number): VehicleModel {
  const root = new Group();
  const body = new Group();
  const cabin = new Group();
  const mats = carMaterials(color, true);
  root.add(body);
  body.add(cabin);
  const wg = wheelGeometry(spec);
  const wheelMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
  const model: VehicleModel = {
    root, body, cabin, wheels: [], mats, eye: new Vector3(),
    setColor(hex) { mats.paint.color.setHex(hex); },
  };
  if (spec.bike) {
    const b = buildBike(spec);
    addParts(body, b.parts, mats);
    model.fork = new Group();
    addParts(model.fork, b.fork, mats);
    body.add(model.fork);
    const rider = new Group();
    const rm = new Mesh(b.rider.geometry(), new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    const hm = new Mesh(b.helmet.geometry(), mats.paint);
    rm.castShadow = hm.castShadow = true;
    rider.add(rm, hm);
    cabin.add(rider);
    model.rider = rider;
    model.eye.set(0, 1.42, -0.14);
    // 前后各一个真实的轮子
    for (let i = 0; i < 2; i++) {
      const hub = new Group();
      const w = new Mesh(wg, wheelMat);
      w.castShadow = true;
      hub.add(w);
      body.add(hub);
      model.wheels.push(hub);
    }
  } else {
    const sh = SHAPES[spec.shape ?? spec.id]!;
    const { parts, cab, decal } = buildCar(spec, sh);
    addParts(body, parts, mats);
    addParts(cabin, cab, mats);
    if (decal.idx.length) {
      // 抢来的警车：贴花和警灯
      cabin.add(new Mesh(decal.geometry(), new MeshStandardMaterial({ map: decalTexture(), transparent: true, alphaTest: 0.3, roughness: 0.5 })));
      const y = sh.cab.roof + 0.1;
      const z = (sh.cab.b + sh.cab.c) / 2 + 0.1;
      const x = spec.width * 0.17;
      const lamps = [1, -1].map((s) => { const m = new Mesh(new BoxGeometry(x * 1.72, 0.11, 0.26), new MeshBasicMaterial()); m.position.set(s * x, y, z); cabin.add(m); return m; });
      model.beacon = { lamps, x, y, z };
    }
    for (let i = 0; i < 4; i++) {
      const hub = new Group();
      const w = new Mesh(wg, wheelMat);
      w.castShadow = true;
      if (i % 2 === 1) hub.scale.x = -1;
      hub.add(w);
      root.add(hub);
      model.wheels.push(hub);
    }
    const { a, b, roof, half } = sh.cab;
    model.eye.set(half * 0.56, Math.min(roof - 0.19, curve(sh.top, a) + 0.32), Math.min(b - 0.05, a - 0.78));
    model.cockpit = createCockpit(spec, sh, model.eye);
    model.cockpit.group.visible = false;
    body.add(model.cockpit.group);
  }
  return model;
}

/** 实例化绘制用的合并几何：路边停车、车流与警车共用 */
export function fleetGeometry(spec: VehicleSpec) {
  const sh = SHAPES[spec.shape ?? spec.id]!;
  const { parts, cab, decal } = buildCar(spec, sh);
  const paint = new Geo();
  const detail = new Geo();
  const glass = new Geo();
  const tail = new Geo();
  for (const p of [parts, cab]) {
    append(paint, p.paint); append(glass, p.glass); append(detail, p.trim); append(detail, p.metal); append(tail, p.tail);
    detail.add(p.head.geometry(), rgb(0xdfe6ea));
  }
  const { b, c, roof } = sh.cab;
  return {
    paint: paint.geometry(), detail: detail.geometry(), glass: glass.geometry(), tail: tail.geometry(), wheel: wheelGeometry(spec),
    decal: decal.idx.length ? decal.geometry() : null,
    /** 警灯位置 */
    beacon: { y: roof + 0.1, z: (b + c) / 2 + 0.1, x: spec.width * 0.17 },
  };
}

// ───────────────────────── 车内 ─────────────────────────

export interface Cockpit { group: Group; wheel: Group; speed: Object3D; rpm: Object3D }
function createCockpit(spec: VehicleSpec, sh: CarShape, eye: Vector3): Cockpit {
  const group = new Group();
  const g = new Geo();
  const { a, b, roof, half } = sh.cab;
  const belt = curve(sh.top, a);
  const lx = half * 1.28;
  const dashZ = eye.z + 0.6;
  const LEATHER = rgb(0x4a4039); const SOFT = rgb(0x33373b);
  const top = belt + 0.015;
  // 仪表台：上沿、斜面、立面
  const prof: [number, number][] = [[a - 0.02, top], [dashZ + 0.06, top + 0.035], [dashZ, top - 0.01], [dashZ - 0.05, top - 0.16], [dashZ + 0.04, top - 0.42]];
  for (let i = 0; i < prof.length - 1; i++) {
    const [z0, y0] = prof[i]; const [z1, y1] = prof[i + 1];
    g.quad([lx, y0, z0], [-lx, y0, z0], [-lx, y1, z1], [lx, y1, z1], undefined, i < 2 ? SOFT : LEATHER);
  }
  // 仪表罩
  const ex = eye.x;
  loftHood(g, ex, top + 0.02, dashZ - 0.03, SOFT);
  // A 柱、门板、车顶前沿
  for (const s of [1, -1]) {
    g.beam([s * half * 1.24, belt, a - 0.05], [s * half * 0.98, roof - 0.04, b + 0.02], 0.07, 0.07, SOFT);
    g.beam([s * half * 0.98, roof - 0.04, b + 0.02], [s * half * 0.98, roof - 0.04, b - 1.2], 0.06, 0.07, SOFT);
    g.quad(s > 0 ? [lx, belt - 0.5, a] : [-lx, belt - 0.5, eye.z - 0.6], s > 0 ? [lx, belt - 0.5, eye.z - 0.6] : [-lx, belt - 0.5, a], s > 0 ? [lx, belt - 0.02, eye.z - 0.6] : [-lx, belt - 0.02, a], s > 0 ? [lx, belt - 0.02, a] : [-lx, belt - 0.02, eye.z - 0.6], undefined, LEATHER);
  }
  g.quad([half, roof - 0.035, b + 0.05], [-half, roof - 0.035, b + 0.05], [-half, roof - 0.035, b - 1.4], [half, roof - 0.035, b - 1.4], undefined, rgb(0x5b564e));
  g.beam([-half, roof - 0.05, b + 0.03], [half, roof - 0.05, b + 0.03], 0.05, 0.05, SOFT);
  // 中控屏与后视镜
  g.box(0, top - 0.17, dashZ - 0.06, 0.3, 0.19, 0.03, Math.PI, BLACK, { bottom: true });
  g.beam([0, roof - 0.05, b - 0.05], [0, roof - 0.13, b - 0.08], 0.02, 0.02, BLACK);
  g.box(0, roof - 0.2, b - 0.1, 0.26, 0.08, 0.03, 0, BLACK, { bottom: true });
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: 2 });
  group.add(new Mesh(g.geometry(), mat));
  const screen = new Geo();
  screen.quad([0.13, top - 0.155, dashZ - 0.077], [-0.13, top - 0.155, dashZ - 0.077], [-0.13, top + 0.005, dashZ - 0.077], [0.13, top + 0.005, dashZ - 0.077], undefined, [0.012, 0.045, 0.065]);
  screen.quad([0.13, top - 0.155, dashZ - 0.078], [0.03, top - 0.155, dashZ - 0.078], [0.03, top - 0.06, dashZ - 0.078], [0.13, top - 0.06, dashZ - 0.078], undefined, [0.2, 0.24, 0.25]);
  screen.quad([0.12, roof - 0.19, b - 0.118], [-0.12, roof - 0.19, b - 0.118], [-0.12, roof - 0.13, b - 0.118], [0.12, roof - 0.13, b - 0.118], undefined, [0.3, 0.36, 0.4]);
  const glow = new MeshBasicMaterial({ vertexColors: true, fog: false });
  const sm = new Mesh(screen.geometry(), glow);
  group.add(sm);
  // 仪表：两个表盘 + 指针
  const needle = (x: number) => {
    const d = new Geo();
    const c = d.v(x, top - 0.045, dashZ - 0.075, 0, 0, -1, 0, 0, [0.02, 0.022, 0.026]);
    for (let i = 0; i <= 24; i++) { const q = (i / 24) * Math.PI * 2; d.v(x + Math.cos(q) * 0.058, top - 0.045 + Math.sin(q) * 0.058, dashZ - 0.075, 0, 0, -1, 0, 0, [0.02, 0.022, 0.026]); }
    for (let i = 0; i < 24; i++) d.idx.push(c, c + i + 2, c + i + 1);
    for (let i = 0; i <= 8; i++) { const q = (225 - i * 33.75) * (Math.PI / 180); const k = -Math.cos(q); d.beam([x + k * 0.046, top - 0.045 + Math.sin(q) * 0.046, dashZ - 0.077], [x + k * 0.055, top - 0.045 + Math.sin(q) * 0.055, dashZ - 0.077], 0.003, 0.004, [0.85, 0.86, 0.84]); }
    const face = new Mesh(d.geometry(), glow);
    group.add(face);
    const n = new Geo();
    n.box(0, 0, 0, 0.005, 0.05, 0.002, 0, [1.4, 0.12, 0.05], { bottom: true });
    const m = new Mesh(n.geometry(), glow);
    m.position.set(x, top - 0.045, dashZ - 0.08);
    group.add(m);
    return m;
  };
  const speed = needle(ex + 0.072);
  const rpm = needle(ex - 0.072);
  // 方向盘
  const wheel = new Group();
  const wgeo = new Geo();
  wgeo.add(new TorusGeometry(0.175, 0.0155, 10, 36), rgb(0x1a1b1d));
  wgeo.box(0, -0.045, -0.01, 0.13, 0.085, 0.03, 0, rgb(0x212326), { bottom: true });
  wgeo.beam([-0.17, 0.0, 0], [0.17, 0.0, 0], 0.02, 0.03, rgb(0x3a3e43));
  wgeo.beam([0, 0, 0], [0, -0.17, 0], 0.03, 0.02, rgb(0x3a3e43));
  wheel.add(new Mesh(wgeo.geometry(), mat));
  wheel.position.set(ex, top - 0.13, dashZ - 0.2);
  wheel.rotation.x = 0.32;
  const spinner = new Group();
  spinner.add(wheel.children[0]);
  wheel.add(spinner);
  group.add(wheel);
  group.traverse((o) => { if ((o as Mesh).isMesh) o.receiveShadow = true; });
  return { group, wheel: spinner, speed, rpm };
}
function loftHood(g: Geo, x: number, y: number, z: number, col: RGB) {
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI; const b = ((i + 1) / n) * Math.PI;
    const p = (q: number, dz: number): P3 => [x + Math.cos(q) * 0.17, y - 0.07 + Math.sin(q) * 0.085, z + dz];
    g.quad(p(a, 0.13), p(b, 0.13), p(b, -0.05), p(a, -0.05), undefined, col);
  }
}
