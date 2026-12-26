import { Vector3 } from 'three';
import { Geo, rgb, type RGB } from '../core/geo';
import { lerp } from '../core/math';
import type { VehicleSpec } from './specs';

/**
 * 底盘：封闭的地板、大梁、发动机油底壳、变速箱、传动轴、排气、油箱和悬挂。
 * 车翻过来、飞起来、从桥下往上看时，底部都是立体的。
 */
type P3 = [number, number, number];
export interface FloorPlan {
  /** 半长 */
  H: number;
  arch: number;
  /** 裙边处的半宽与高度 */
  edge(z: number): number;
  sill(z: number): number;
  /** 轮拱边缘处车身的半宽 */
  rim(z: number): number;
  /** 前后脸的下沿，u 为 -1..1 */
  front(u: number): P3;
  rear(u: number): P3;
}
export type Engine = 'front' | 'mid';
/** 一根会跟着车轮上下摆的悬挂摆臂；geo 以内侧铰点为原点 */
export interface Arm { x: number; y: number; z: number; len: number; trim: Geo; metal: Geo }

const PAN = rgb(0x5d636a);
const PAN2 = rgb(0x474c52);
const RIB = rgb(0x6a7179);
const RAIL = rgb(0x35393e);
const LINER = rgb(0x1a1c1f);
const CAST = rgb(0x9aa0a4);
const CAST2 = rgb(0x7d8388);
const PIPE = rgb(0xa39a90);
const TANK = rgb(0x1f2225);
const ARM = rgb(0x6d7378);
const SHIELD = rgb(0xc3c8cb);

/** 沿折线走的圆管，每个点可以有不同粗细 */
export function tube(g: Geo, path: readonly P3[], r: number | readonly number[], col: RGB, seg = 8, caps = true) {
  const n = path.length;
  const rad = (i: number) => (typeof r === 'number' ? r : r[i]);
  const base = g.count;
  const d = new Vector3(); const s = new Vector3(); const u = new Vector3(); const last = new Vector3();
  path.forEach((p, i) => {
    const a = path[Math.max(0, i - 1)]; const b = path[Math.min(n - 1, i + 1)];
    d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    if (!i) { s.set(0, 1, 0).cross(d); if (s.lengthSq() < 1e-3) s.set(1, 0, 0); } else s.copy(last).addScaledVector(d, -last.dot(d));
    s.normalize(); last.copy(s);
    u.crossVectors(d, s);
    // 粗细变化处的法线略微倾斜
    const k = (rad(Math.max(0, i - 1)) - rad(Math.min(n - 1, i + 1))) / (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1);
    for (let j = 0; j <= seg; j++) {
      const q = (j / seg) * Math.PI * 2; const c = Math.cos(q); const e = Math.sin(q);
      const x = s.x * c + u.x * e; const y = s.y * c + u.y * e; const z = s.z * c + u.z * e;
      const l = Math.hypot(1, k);
      g.v(p[0] + x * rad(i), p[1] + y * rad(i), p[2] + z * rad(i), (x + d.x * k) / l, (y + d.y * k) / l, (z + d.z * k) / l, 0, 0, col);
    }
    if (caps && (i === 0 || i === n - 1)) {
      const o = i ? 1 : -1;
      const m = g.v(p[0], p[1], p[2], d.x * o, d.y * o, d.z * o, 0, 0, col);
      for (let j = 0; j <= seg; j++) { const q = (j / seg) * Math.PI * 2; const c = Math.cos(q) * rad(i); const e = Math.sin(q) * rad(i); g.v(p[0] + s.x * c + u.x * e, p[1] + s.y * c + u.y * e, p[2] + s.z * c + u.z * e, d.x * o, d.y * o, d.z * o, 0, 0, col); }
      for (let j = 0; j < seg; j++) if (i) g.idx.push(m, m + 1 + j, m + 2 + j); else g.idx.push(m, m + 2 + j, m + 1 + j);
    }
  });
  const w = seg + 1;
  // 首尾的端盖插在环之间，逐环记录起点
  let at = base;
  for (let i = 0; i < n - 1; i++) {
    const next = at + w + (caps && i === 0 ? w + 1 : 0);
    for (let j = 0; j < seg; j++) g.idx.push(at + j, at + j + 1, next + j, at + j + 1, next + j + 1, next + j);
    at = next;
  }
}

/** 六面都画的方块，(x,y,z) 为中心 */
const block = (g: Geo, x: number, y: number, z: number, w: number, h: number, d: number, col: RGB) => g.box(x, y - h / 2, z, w, h, d, 0, col, { bottom: true });
/** 朝下的四边形：给出俯视的四个角 */
const down = (g: Geo, x0: number, x1: number, z0: number, z1: number, y: (x: number, z: number) => number, col: RGB) =>
  g.quad([x0, y(x0, z0), z0], [x1, y(x1, z0), z0], [x1, y(x1, z1), z1], [x0, y(x0, z1), z1], undefined, col);

export function buildChassis(spec: VehicleSpec, f: FloorPlan, trim: Geo, metal: Geo, o: { engine: Engine; ladder: boolean; aero: boolean; pipes: readonly [number, number][]; tail?: number; fine?: boolean }): Arm[] {
  const { H, arch } = f;
  const zf = spec.axleF; const zr = -spec.axleR; const R = spec.wheelR;
  const xo = (z: number) => f.edge(z) - 0.012;
  const xi = Math.min(xo(zf), xo(zr)) - (spec.width > 2.1 ? 0.56 : 0.47);
  const lift = o.ladder ? 0.05 : 0.032;
  const tun = o.ladder ? 0.06 : 0.12;
  const pan = (z: number) => f.sill(z) + lift;

  // ── 地板：中间是传动轴通道，两侧有凹槽，边上是门槛的包边 ──
  const strip = (z0: number, z1: number, half: (z: number) => number, lip: boolean, n: number) => {
    for (let k = 0; k < n; k++) {
      const a = lerp(z0, z1, k / n); const b = lerp(z0, z1, (k + 1) / n);
      const cols = (z: number): [number, number][] => {
        const h = half(z); const s = f.sill(z); const p = pan(z);
        const body: [number, number][] = [[h * 0.62, p + 0.02], [h * 0.56, p], [0.21, p], [0.15, p + tun]];
        const edge: [number, number][] = lip ? [[h, s], [h - 0.05, s], [h - 0.075, p]] : [[h, p]];
        const l = [...edge, ...body];
        return [...l.map(([x, y]): [number, number] => [-x, y]), ...l.reverse()];
      };
      const A = cols(a); const B = cols(b);
      for (let i = 0; i < A.length - 1; i++) {
        const m = Math.abs(A[i][0] + A[i + 1][0]) / 2;
        const c = lip && (i < 2 || i > A.length - 4) ? RAIL : m < 0.2 ? PAN2 : PAN;
        trim.quad([A[i][0], A[i][1], a], [A[i + 1][0], A[i + 1][1], a], [B[i + 1][0], B[i + 1][1], b], [B[i][0], B[i][1], b], undefined, c);
      }
    }
  };
  // 地板上冲压出来的长筋
  const ribs = (z0: number, z1: number, x0: number, x1: number, n: number) => {
    for (let k = 0; k < n; k++) for (const s of [1, -1]) {
      const x = s * lerp(x0, x1, (k + 0.5) / n); const y = (z: number) => pan(z) + (Math.abs(x) > xo(z) * 0.56 ? 0.02 : 0);
      const c = (z: number) => y(z) - 0.016;
      trim.quad([x - 0.024, y(z0), z0], [x - 0.012, c(z0), z0], [x - 0.012, c(z1), z1], [x - 0.024, y(z1), z1], undefined, RIB);
      trim.quad([x - 0.012, c(z0), z0], [x + 0.012, c(z0), z0], [x + 0.012, c(z1), z1], [x - 0.012, c(z1), z1], undefined, RIB);
      trim.quad([x + 0.012, c(z0), z0], [x + 0.024, y(z0), z0], [x + 0.024, y(z1), z1], [x + 0.012, c(z1), z1], undefined, RIB);
    }
  };
  const nose = Math.min(f.front(1)[2], f.front(0)[2]) - 0.1; const back = Math.max(f.rear(1)[2], f.rear(0)[2]) + 0.1;
  if (back < zr - arch) strip(back, zr - arch, xo, true, 2);
  strip(zr - arch, zr + arch, () => xi, false, 2);
  strip(zr + arch, zf - arch, xo, true, 6);
  strip(zf - arch, zf + arch, () => xi, false, 2);
  if (nose > zf + arch) strip(zf + arch, nose, xo, true, 2);
  // 车头车尾：地板收到保险杠下沿
  const us = [-1, -0.7, -0.35, 0, 0.35, 0.7, 1];
  for (let i = 0; i < us.length - 1; i++) {
    const [a, b] = [us[i], us[i + 1]];
    const e = (z: number, u: number): P3 => [xo(z) * u, f.sill(z) + (Math.abs(u) < 0.9 ? lift : 0), z];
    trim.quad(e(nose, a), e(nose, b), f.front(b), f.front(a), undefined, RAIL);
    trim.quad(f.rear(a), f.rear(b), e(back, b), e(back, a), undefined, RAIL);
  }

  // ── 轮拱内衬：拱面、内壁、前后挡板 ──
  for (const c of [zf, zr]) for (const s of [1, -1]) {
    const n = 14; const floor = pan(c);
    const lip = (a: number) => f.rim(c + Math.cos(a) * arch * 0.9999) - 0.003;
    const q = (x: number, a: number): P3 => [s * x, R + Math.sin(a) * arch, c + Math.cos(a) * arch];
    const face = (g: Geo, a: P3, b: P3, d: P3, e: P3, col: RGB) => (s > 0 ? g.quad(a, b, d, e, undefined, col) : g.quad(b, a, e, d, undefined, col));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI; const b = ((i + 1) / n) * Math.PI;
      face(trim, q(lip(b), b), q(lip(a), a), q(xi, a), q(xi, b), LINER);
      const A = q(xi, a); const B = q(xi, b);
      face(trim, B, A, [A[0], floor, A[2]], [B[0], floor, B[2]], LINER);
    }
    for (const e of [1, -1]) {
      const z = c + e * arch; const y = f.sill(z); const x1 = lip(e > 0 ? 0 : Math.PI);
      const w: [P3, P3, P3, P3] = [[s * xi, y, z], [s * x1, y, z], [s * x1, R, z], [s * xi, R, z]];
      if (s * e > 0) trim.quad(w[1], w[0], w[3], w[2], undefined, LINER); else trim.quad(w[0], w[1], w[2], w[3], undefined, LINER);
    }
  }

  // ── 大梁与横梁 ──
  const mid = (zf + zr) / 2;
  const low = Math.min(f.sill(mid), f.sill(zf), f.sill(zr));
  if (o.ladder) {
    const x = Math.min(0.46, xi - 0.1);
    for (const s of [1, -1]) block(trim, s * x, low - 0.01, 0, 0.09, 0.13, H * 1.84, RAIL);
    for (const z of [H * 0.8, zf - 0.5, mid, zr + 0.62, zr - 0.3, -H * 0.84]) block(trim, 0, low + 0.01, z, x * 2, 0.07, 0.1, RAIL);
  } else {
    for (const s of [1, -1]) {
      block(trim, s * (xi - 0.07), low + 0.02, (zf + 0.55 + zr - 0.5) / 2, 0.085, 0.055, zf - zr + 1.0, RAIL);
      // 地板加强筋和堵盖
      for (const z of [mid - 0.55, mid, mid + 0.5]) block(trim, s * (xi - 0.07 + xo(z) - 0.08) / 2, pan(z) - 0.008, z, xo(z) - xi - 0.02, 0.022, 0.05, RAIL);
    }
    // 前后副车架
    for (const [z, e] of [[zf, 1], [zr, -1]] as const) {
      block(trim, 0, low + 0.035, z + e * 0.2, xi * 2 - 0.12, 0.05, 0.08, RAIL);
      block(trim, 0, low + 0.035, z - e * 0.2, xi * 2 - 0.12, 0.05, 0.08, RAIL);
    }
    for (const s of [1, -1]) { trim.beam([s * 0.1, low + 0.03, mid + 0.25], [s * (xi - 0.1), low + 0.02, zf - 0.3], 0.045, 0.02, RAIL); trim.beam([s * 0.1, low + 0.03, mid - 0.3], [s * (xi - 0.1), low + 0.02, zr + 0.3], 0.045, 0.02, RAIL); }
  }

  {
    const a = zr + arch + 0.1; const b = zf - arch - 0.1; const w = xo(mid) * 0.62;
    ribs(a, lerp(a, b, 0.46), xi + 0.02, w + 0.08, 2); ribs(lerp(a, b, 0.54), b, xi + 0.02, w + 0.08, 2);
    if (-H * 0.86 < zr - arch - 0.16) ribs(Math.max(back, -H * 0.9), zr - arch - 0.06, 0.24, xi, 3);
  }

  // ── 动力总成 ──
  const top = pan(mid) + tun - 0.03;
  const ez = o.engine === 'front' ? zf - (o.ladder ? 0.02 : 0.1) : zr + 0.62;
  const ey = low + (o.ladder ? 0.0 : 0.035);
  // 油底壳：上宽下窄，带散热筋
  const sump = (x: number, z: number) => ey + (Math.abs(x) > 0.15 || Math.abs(z - ez) > 0.2 ? 0.09 : 0);
  for (const [x0, x1] of [[-0.2, -0.14], [-0.14, 0.14], [0.14, 0.2]] as const) for (const [z0, z1] of [[-0.27, -0.18], [-0.18, 0.18], [0.18, 0.27]] as const) down(metal, x0, x1, ez + z0, ez + z1, sump, CAST2);
  for (let k = -3; k <= 3; k++) block(trim, 0, ey - 0.004, ez + k * 0.05, 0.25, 0.016, 0.014, CAST2);
  metal.cyl(0.08, ey - 0.02, ez - 0.1, 0.016, 0.016, 0.02, 6, SHIELD); down(metal, 0.066, 0.094, ez - 0.114, ez - 0.086, () => ey - 0.02, SHIELD);
  tube(trim, [[-0.24, ey + 0.05, ez + 0.1], [-0.24, ey + 0.05, ez - 0.02]], 0.04, rgb(0xb5531f), 10);
  const cy = top - 0.02;
  if (o.engine === 'front') {
    const g0 = ez - 0.27;
    tube(metal, [[0, cy, g0], [0, cy, g0 - 0.16], [0, cy + 0.01, g0 - 0.22], [0, cy + 0.02, g0 - 0.6], [0, cy + 0.03, g0 - 0.66]], [0.15, 0.145, 0.105, 0.085, 0.05], CAST, 12);
    for (let k = 0; k < 4; k++) tube(trim, [[0, cy + 0.016, g0 - 0.27 - k * 0.08], [0, cy + 0.016, g0 - 0.285 - k * 0.08]], 0.106, CAST2, 12);
    if (spec.drive !== 'fwd') {
      const a = g0 - 0.66; const b = zr + 0.2;
      tube(trim, [[0, cy + 0.03, a], [0, cy + 0.02, b]], o.ladder ? 0.045 : 0.036, CAST2, 10);
      for (const z of [a - 0.02, (a + b) / 2, b + 0.04]) tube(metal, [[0, cy + 0.025, z + 0.035], [0, cy + 0.025, z - 0.035]], 0.056, CAST, 10);
      block(trim, 0, cy - 0.005, (a + b) / 2, 0.3, 0.03, 0.06, RAIL);
    }
  } else {
    tube(metal, [[0, cy + 0.02, ez - 0.25], [0, cy + 0.02, zr - 0.02], [0, cy + 0.03, zr - 0.34], [0, cy + 0.04, zr - 0.4]], [0.16, 0.14, 0.11, 0.05], CAST, 12);
    for (let k = 0; k < 5; k++) tube(trim, [[0, cy + 0.02, zr - 0.02 - k * 0.07], [0, cy + 0.02, zr - 0.035 - k * 0.07]], 0.15 - k * 0.009, CAST2, 12);
  }
  // 差速器与桥
  const dy = R - 0.02;
  const axle = (z: number) => {
    if (o.ladder) tube(trim, [[-xi - 0.05, dy, z], [-0.17, dy, z], [-0.12, dy, z], [0.12, dy, z], [0.17, dy, z], [xi + 0.05, dy, z]], [0.05, 0.055, 0.12, 0.12, 0.055, 0.05], RAIL, 10);
    tube(metal, [[0, Math.min(dy, cy + 0.06), z + 0.17], [0, Math.min(dy, cy + 0.06), z + 0.1], [0, Math.min(dy, cy + 0.06), z], [0, Math.min(dy, cy + 0.06), z - 0.12], [0, Math.min(dy, cy + 0.06), z - 0.16]], [0.05, 0.1, 0.135, 0.12, 0.05], CAST2, 12);
  };
  if (o.engine === 'front') { if (spec.drive !== 'fwd') axle(zr); if (spec.drive === 'awd' && o.ladder) axle(zf); }

  // ── 油箱 ──
  if (o.engine === 'front') {
    const z = zr + arch + (o.ladder ? 0.36 : 0.2); const w = xi - 0.22; const d = o.ladder ? 0.7 : 0.34;
    const x = -(0.2 + w / 2);
    block(trim, x, low + 0.05, z, w, 0.12, d, TANK);
    for (const k of [-0.28, 0.28]) block(metal, x, low + 0.045, z + k * d, w + 0.02, 0.125, 0.03, CAST2);
  }

  // ── 排气：歧管 → 三元催化 → 中段 → 消声器 → 尾管 ──
  const tz = o.tail ?? -H; const py = low + 0.045;
  const two = o.pipes.length > 1 && !o.ladder;
  const over = Math.max(py, Math.min(R + 0.02, pan(zr) + 0.02));
  if (o.engine === 'front') {
    const cz = zf - 0.85;
    for (const s of two ? [1, -1] : [1]) {
      const x = s * (o.ladder ? 0.28 : 0.115); const px = s * 0.24;
      tube(metal, [[s * 0.22, ey + 0.1, ez - 0.05], [px, py + 0.03, ez - 0.3], [px, py, cz + 0.17]], 0.028, PIPE, 8);
      tube(metal, [[px, py, cz + 0.2], [px, py, cz + 0.13], [px, py, cz - 0.13], [px, py, cz - 0.2]], [0.03, 0.062, 0.062, 0.03], PIPE, 10);
      tube(metal, [[px, py, cz - 0.18], [x + s * 0.02, py, cz - 0.42], [x, py, mid - 0.2], [x, py, zr + 0.36], [s * 0.2, over, zr + 0.12], [s * 0.24, over, zr - 0.16], [s * 0.26, py + 0.03, zr - 0.36]], 0.03, PIPE, 8);
      block(metal, s * 0.24, pan(cz) - 0.004, cz, 0.24, 0.006, 0.46, SHIELD);
    }
  }
  const mz = Math.min(zr - 0.46, lerp(zr, tz, 0.62)); const my = Math.max(pan(mz) - 0.02, py + 0.04);
  if (two || o.engine === 'mid') tube(metal, [[-0.44, my, mz], [-0.4, my, mz], [0.4, my, mz], [0.44, my, mz]], [0.05, 0.1, 0.1, 0.05], PIPE, 14);
  else tube(metal, [[0.36, my, mz + 0.3], [0.36, my, mz + 0.26], [0.36, my, mz - 0.18], [0.36, my, mz - 0.22]], [0.05, 0.1, 0.1, 0.05], PIPE, 14);
  for (const [x, y] of o.pipes) tube(metal, [[Math.sign(x) * Math.min(0.36, Math.abs(x)), my, mz], [x, lerp(my, y, 0.6), lerp(mz, tz, 0.5)], [x, y, tz + 0.02]], 0.03, PIPE, 8);

  // ── 空气动力底板 ──
  if (o.aero) {
    const w = xo(nose) - 0.12;
    for (const x of [-0.5, -0.17, 0.17, 0.5]) block(trim, x * w * 1.5, f.sill(nose) + 0.012, nose - 0.14, 0.02, 0.05, 0.3, LINER);
    for (let k = -3; k <= 3; k++) { const x = k * 0.17; trim.beam([x, low + 0.03, zr - 0.44], [x, f.sill(back) + 0.0, back - 0.02], 0.014, 0.1, LINER); }
    for (const s of [1, -1]) for (const z of [mid + 0.4, mid - 0.5]) block(metal, s * (xi + 0.18), pan(z) - 0.004, z, 0.16, 0.006, 0.1, SHIELD);
  }

  // ── 悬挂 ──
  const arms: Arm[] = [];
  const hx = spec.track / 2 - spec.wheelW / 2 - 0.015;
  [zf, zr].forEach((z, i) => {
    // 稳定杆
    const e = i ? -1 : 1;
    const bx = xi - 0.03; const by = low + 0.075;
    tube(metal, [[-bx, by + 0.02, z + e * 0.04], [-bx, by, z + e * 0.27], [bx, by, z + e * 0.27], [bx, by + 0.02, z + e * 0.04]], 0.014, ARM, 6);
    if (!i) tube(metal, [[-0.3, low + 0.1, z - 0.24], [0.3, low + 0.1, z - 0.24]], 0.03, CAST2, 8);
    for (const s of [1, -1]) {
      // 避震筒与弹簧，上端顶进轮拱
      const sx = s * (xi + 0.07); const y0 = R - 0.06; const y1 = R + arch * 0.86;
      tube(trim, [[sx, y0, z], [sx, lerp(y0, y1, 0.5), z]], 0.03, RAIL, 8); tube(metal, [[sx, lerp(y0, y1, 0.5), z], [sx, y1, z]], 0.014, SHIELD, 6);
      const turns = 5; const per = o.fine ? 10 : 0; const spring = rgb(o.aero ? 0xd8331f : o.ladder ? 0xd9a21c : 0x4d5358);
      if (per) tube(trim, Array.from({ length: turns * per + 1 }, (_, k): P3 => { const a = (k / per) * Math.PI * 2; return [sx + Math.cos(a) * 0.055, lerp(y0 + 0.1, y1 - 0.02, k / (turns * per)), z + Math.sin(a) * 0.055]; }), 0.0095, spring, 5);
      else tube(trim, [[sx, y0 + 0.1, z], [sx, y1 - 0.02, z]], 0.055, spring, 8);
      // 下摆臂（A 字形）、转向拉杆、半轴、轮毂座
      const px = xi - 0.1; const len = hx - px; const arm: Arm = { x: s * px, y: R - 0.09, z, len, trim: new Geo(), metal: new Geo() };
      const t = arm.trim; const m = arm.metal; const tip: P3 = [s * len, 0, 0];
      for (const d of [0.19, -0.19]) { t.beam([0, 0, d], tip, 0.04, 0.035, ARM); tube(t, [[0, 0, d + 0.035], [0, 0, d - 0.035]], 0.03, LINER, 8); }
      t.beam([s * len * 0.45, 0, 0.1], [s * len * 0.45, 0, -0.1], 0.04, 0.03, ARM);
      t.beam([s * 0.04, 0.2, 0], [s * len, 0.2, 0], 0.03, 0.03, ARM);
      if (!i) tube(m, [[s * -0.02, 0.03, -0.22], [s * len, 0.03, -0.12]], 0.011, CAST, 6);
      const driven = spec.drive === 'awd' || (i ? spec.drive === 'rwd' : spec.drive === 'fwd');
      if (driven && !o.ladder) { tube(m, [[s * -0.1, 0.09, 0], [s * len, 0.09, 0]], 0.022, CAST2, 8); tube(t, [[s * (len - 0.14), 0.09, 0], [s * (len - 0.1), 0.09, 0], [s * (len - 0.01), 0.09, 0]], [0.026, 0.045, 0.055], LINER, 8); }
      block(t, s * len, 0.08, 0, 0.05, 0.24, 0.1, CAST2);
      arms.push(arm);
    }
  });
  return arms;
}
