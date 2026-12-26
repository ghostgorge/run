import { type Batcher, type BoxCollider, type CylCollider, dirQuat, rgb, type RGB, yawQuat } from '../core/geo';
import type { Footprints } from './footprints';
import { type Dock, DOCK_GATE, dockPoint, DOCKS, riverHalf, riverX } from './layout';
import type { Lamp } from './nightmap';
import { LAMP_TINT } from './nightmap';
import { signUv } from './signs';
import type { Terrain } from './terrain';

type V3 = [number, number, number];
/** 浮码头：沿河 28 米，面高 0.62 */
export const PONTOON = { a0: -14, a1: 14, top: 0.62, near: 3.2, far: 7.8 };
/** 河道到这里为止 */
const RIVER_STOP = 1052;
const STAIR = { a0: DOCK_GATE.at + DOCK_GATE.half, a1: 7.2, b: 4.3, half: 1 };
const PLANK: RGB[] = [0x9b7b55, 0x8d6f4c, 0xa58560, 0x84684a].map(rgb);
const PILE = rgb(0x5b4632); const STEEL = rgb(0xc4cacc); const RAIL = rgb(0xe8e6de); const CONCRETE = rgb(0xb7b3a8); const ORANGE = rgb(0xe2571f); const WHITE = rgb(0xf4f2ea); const TIRE = rgb(0x1a1b1d); const RED = rgb(0xc22f22);

export interface Berth { x: number; y: number; z: number; yaw: number; dock: number }
/** 停船的位置：靠着浮码头外侧，船头顺着河 */
export const berths = (d: Dock, i: number): Berth[] => [-8.4, 2.6].map((a) => { const p = dockPoint(d, a, d.half - PONTOON.far - 1.42); return { x: p.x, y: 0.08, z: p.z, yaw: Math.atan2(d.tx, d.tz), dock: i }; });
/** 浮码头上站人、放东西的地方 */
export const dockSpot = (d: Dock, a = 10, b = 6.3) => { const p = dockPoint(d, a, d.half - b); return { x: p.x, y: PONTOON.top, z: p.z, yaw: Math.atan2(-d.mx, -d.mz) }; };
/** 码头岸上的入口 */
export const dockTop = (d: Dock, more = 0) => dockPoint(d, DOCK_GATE.at, (d.side < 0 ? 72 : 68) + more);

/** 栈桥从岸上伸到水面上方，沿河下楼梯到浮码头 */
export function buildDocks(terrain: Terrain, batch: Batcher, feet?: Footprints) {
  const boxes: BoxCollider[] = []; const cyls: CylCollider[] = []; const lamps: Lamp[] = [];
  for (const d of DOCKS) {
    const yaw = Math.atan2(d.tx, d.tz);
    const q = yawQuat(yaw);
    const at = (a: number, b: number, y: number): V3 => { const p = dockPoint(d, a, b); return [p.x, y, p.z]; };
    const mid = dockPoint(d, 0, d.half - 5);
    const g = (m: string) => batch.get(m, mid.x, mid.z);
    const gate = d.side < 0 ? 72.2 : 68;
    const end = d.half - STAIR.b - STAIR.half;
    const c0 = dockPoint(d, DOCK_GATE.at, gate);
    const top = d.side < 0 ? 9.14 : terrain.height(c0.x, c0.z) + 0.06;
    const solid = (a: number, b: number, y: number, la: number, lb: number, h: number, kind: BoxCollider['kind'] = 'building') => { const p = at(a, b, y); boxes.push({ x: p[0], y: p[1], z: p[2], hx: lb / 2, hy: h / 2, hz: la / 2, q, kind }); };
    /** 一排木板：沿 a 或沿 b 铺 */
    const boards = (a0: number, a1: number, b0: number, b1: number, y: number, alongA: boolean) => {
      const w = 0.32; const [s0, s1] = alongA ? [b0, b1] : [a0, a1];
      const n = Math.round((s1 - s0) / w);
      for (let i = 0; i < n; i++) {
        const u = s0 + ((s1 - s0) * i) / n; const v = s0 + ((s1 - s0) * (i + 0.93)) / n;
        const col = PLANK[(i * 7 + (i >> 2)) % 4];
        if (alongA) g('painted').quad(at(a0, v, y), at(a1, v, y), at(a1, u, y), at(a0, u, y), undefined, col); else g('painted').quad(at(u, b1, y), at(v, b1, y), at(v, b0, y), at(u, b0, y), undefined, col);
      }
    };
    const block = (a: number, b: number, y: number, la: number, lb: number, h: number, col: RGB, m = 'painted') => { const p = at(a, b, y); g(m).box(p[0], p[1], p[2], lb, h, la, yaw, col, { bottom: true }); };
    /** 栏杆：两端高度可以不同 */
    const rail = (a0: number, b0: number, y0: number, a1: number, b1: number, y1: number) => {
      const p = at(a0, b0, y0); const r = at(a1, b1, y1);
      const len = Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]);
      const lift = (v: V3, h: number): V3 => [v[0], v[1] + h, v[2]];
      g('metal').beam(lift(p, 1.02), lift(r, 1.02), 0.07, 0.06, RAIL);
      for (const h of [0.36, 0.69]) g('metal').beam(lift(p, h), lift(r, h), 0.035, 0.035, RAIL);
      const n = Math.max(1, Math.round(len / 1.9));
      for (let i = 0; i <= n; i++) { const t = i / n; g('metal').box(p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t - 0.05, p[2] + (r[2] - p[2]) * t, 0.06, 1.07, 0.06, yaw, RAIL); }
      boxes.push({ x: (p[0] + r[0]) / 2, y: (p[1] + r[1]) / 2 + 0.5, z: (p[2] + r[2]) / 2, hx: 0.05, hy: 0.52, hz: len / 2, q: dirQuat(r[0] - p[0], r[1] - p[1], r[2] - p[2]), kind: 'prop' });
    };
    const pile = (a: number, b: number, y: number, r = 0.19, low = -7) => { const p = at(a, b, low); g('painted').cyl(p[0], low, p[2], r, r * 0.92, y - low, 9, PILE); };

    // ── 栈桥 ──
    const ga = DOCK_GATE.at; const gh = DOCK_GATE.half;
    boards(ga - gh, ga + gh, end, gate, top, false);
    block(ga, (end + gate) / 2, top - 0.34, gh * 2, gate - end, 0.32, PLANK[3]);
    solid(ga, (end + gate) / 2, top - 0.17, gh * 2, gate - end, 0.34);
    for (let b = end + 0.4; b < gate - 4; b += 6) for (const s of [1, -1]) { const p = at(ga + s * (gh - 0.2), b, 0); const y = Math.min(top - 1, terrain.height(p[0], p[2]) - 0.8); pile(ga + s * (gh - 0.2), b, top - 0.3, 0.2, y); cyls.push({ x: p[0], y: (top + y) / 2, z: p[2], r: 0.2, hh: (top - y) / 2 }); }
    rail(ga - gh + 0.06, end + 0.06, top, ga - gh + 0.06, gate - 1.2, top);
    rail(ga + gh - 0.06, end + STAIR.half * 2 + 0.1, top, ga + gh - 0.06, gate - 1.2, top);
    rail(ga - gh + 0.06, end + 0.06, top, ga + gh, end + 0.06, top);
    if (feet) { const p = dockPoint(d, ga, (end + gate) / 2); feet.add(p.x, p.z, gate - end, gh * 2, yaw); const o = dockPoint(d, 0, d.half - (PONTOON.near + PONTOON.far) / 2); feet.add(o.x, o.z, PONTOON.far - PONTOON.near, PONTOON.a1 - PONTOON.a0, yaw); }

    // ── 楼梯 ──
    const sb = d.half - STAIR.b;
    const drop = top - PONTOON.top; const run = STAIR.a1 - STAIR.a0; const steps = Math.round(drop / 0.24);
    for (let i = 0; i < steps; i++) block(STAIR.a0 + ((i + 0.5) / steps) * run, sb, top - ((i + 1) / steps) * drop - 0.03, run / steps + 0.1, STAIR.half * 2, 0.07, PLANK[i % 4]);
    for (const s of [1, -1]) {
      const p = at(STAIR.a0, sb + s * (STAIR.half + 0.03), top - 0.2); const r = at(STAIR.a1, sb + s * (STAIR.half + 0.03), PONTOON.top - 0.1);
      g('painted').beam(p, r, 0.08, 0.34, PILE);
      rail(STAIR.a0, sb + s * STAIR.half, top, STAIR.a1, sb + s * STAIR.half, PONTOON.top);
    }
    { const p = at(STAIR.a0, sb, top); const r = at(STAIR.a1, sb, PONTOON.top); const len = Math.hypot(run, drop); const n = 0.12; boxes.push({ x: (p[0] + r[0]) / 2, y: (p[1] + r[1]) / 2 - n / (run / len), z: (p[2] + r[2]) / 2, hx: STAIR.half, hy: n, hz: len / 2 + 0.08, q: dirQuat(r[0] - p[0], r[1] - p[1], r[2] - p[2]), kind: 'prop' }); }
    pile(STAIR.a0 + run * 0.45, sb + 1.1, top - drop * 0.45 - 0.2); pile(STAIR.a0 + run * 0.45, sb - 1.1, top - drop * 0.45 - 0.2);

    // ── 浮码头 ──
    const pm = d.half - (PONTOON.near + PONTOON.far) / 2; const pw = PONTOON.far - PONTOON.near; const pl = PONTOON.a1 - PONTOON.a0;
    boards(PONTOON.a0, PONTOON.a1, d.half - PONTOON.far, d.half - PONTOON.near, PONTOON.top, false);
    block(0, pm, PONTOON.top - 0.26, pl, pw, 0.24, PLANK[1]);
    for (let i = 0; i < 5; i++) block(PONTOON.a0 + 2.8 + i * 5.6, pm, -0.4, 4.2, pw - 0.5, 0.78, CONCRETE, 'concrete');
    solid(0, pm, PONTOON.top - 0.5, pl, pw, 1);
    for (const a of [-13.7, -5.2, 4.2, 13.7]) { pile(a, d.half - PONTOON.near + 0.12, 2.1, 0.17); if (Math.abs(a) > 10) pile(a, d.half - PONTOON.far - 0.02, 1.9, 0.17); }
    // 外沿的轮胎护垫和系缆桩
    for (let a = -12; a <= 12; a += 3) { const p = at(a, d.half - PONTOON.far - 0.06, 0.24); for (let k = 0; k < 10; k++) { const u = (k / 10) * 6.283; const v = ((k + 1) / 10) * 6.283; const e = (w: number): V3 => [p[0] + d.tx * Math.cos(w) * 0.27, p[1] + Math.sin(w) * 0.27, p[2] + d.tz * Math.cos(w) * 0.27]; g('painted').beam(e(u), e(v), 0.17, 0.15, TIRE); } }
    for (const a of [-11.2, -5.4, -0.2, 5.8, 11.2]) { const p = at(a, d.half - PONTOON.far + 0.3, PONTOON.top); g('metal').cyl(p[0], p[1], p[2], 0.09, 0.07, 0.26, 10, STEEL); g('metal').cyl(p[0], p[1] + 0.26, p[2], 0.14, 0.14, 0.07, 10, STEEL); }
    // 救生圈、货箱、加油桩
    { const p = at(12.9, d.half - PONTOON.near - 0.3, PONTOON.top); g('metal').box(p[0], p[1], p[2], 0.07, 1.6, 0.07, yaw, STEEL); for (let k = 0; k < 14; k++) { const e = (w: number): V3 => [p[0] + d.tx * Math.cos(w) * 0.3 - d.mx * 0.08, p[1] + 1.25 + Math.sin(w) * 0.3, p[2] + d.tz * Math.cos(w) * 0.3 - d.mz * 0.08]; g('painted').beam(e((k / 14) * 6.283), e(((k + 1) / 14) * 6.283), 0.1, 0.11, k % 7 < 5 ? ORANGE : WHITE); } }
    { const p = at(8.6, d.half - PONTOON.near - 0.55, PONTOON.top); g('painted').box(p[0], p[1], p[2], 0.5, 1.35, 0.62, yaw, RED); g('painted').box(p[0], p[1] + 1.35, p[2], 0.56, 0.12, 0.68, yaw, WHITE); solid(8.6, d.half - PONTOON.near - 0.55, PONTOON.top + 0.7, 0.62, 0.5, 1.45, 'prop'); }
    for (const [a, b, s] of [[-12.6, 3.95, 0.85], [-11.6, 3.85, 0.7], [-12.2, 4.95, 0.6]] as const) { const p = at(a, d.half - b, PONTOON.top); g('painted').box(p[0], p[1], p[2], s, s * 0.8, s, yaw + a, PLANK[2]); solid(a, d.half - b, PONTOON.top + s * 0.4, s, s, s * 0.8, 'prop'); }

    // ── 招牌与灯 ──
    const face = at(ga, gate - 0.7, top);
    for (const s of [1, -1]) { const p = at(ga + s * (gh - 0.05), gate - 0.7, top); g('metal').box(p[0], p[1] - 0.6, p[2], 0.1, 3.7, 0.1, yaw, STEEL); cyls.push({ x: p[0], y: top + 1.2, z: p[2], r: 0.08, hh: 1.6 }); }
    const w = gh - 0.02; const S = (s: number, h: number, k: number): V3 => [face[0] + d.tx * s + d.mx * k, face[1] + h, face[2] + d.tz * s + d.mz * k];
    g('sign').quad(S(w, 2.42, 0.06), S(-w, 2.42, 0.06), S(-w, 3.12, 0.06), S(w, 3.12, 0.06), signUv(d.id as 'north'));
    g('sign').quad(S(-w, 2.42, -0.06), S(w, 2.42, -0.06), S(w, 3.12, -0.06), S(-w, 3.12, -0.06), signUv(d.id as 'north'));
    for (const [a, b, y] of [[-13.2, 3.7, PONTOON.top], [9.8, 3.7, PONTOON.top]] as const) {
      const p = at(a, d.half - b, y);
      g('metal').cyl(p[0], y, p[2], 0.06, 0.045, 3.3, 8, STEEL, false);
      g('lantern').cyl(p[0], y + 3.3, p[2], 0.13, 0.1, 0.3, 8);
      cyls.push({ x: p[0], y: y + 1.6, z: p[2], r: 0.07, hh: 1.7 });
      lamps.push({ x: p[0], y, z: p[2], h: 3.45, color: LAMP_TINT.old, r: 17, glow: 0.75 });
    }
    lamps.push({ x: face[0], y: top, z: face[2], h: 3.4, color: LAMP_TINT.city, r: 14, glow: 0.6 });
    { const p = S(0, 3.2, 0); g('lantern').box(p[0], p[1], p[2], 0.14, 0.12, 0.8, yaw); }
  }
  // 地图两头：一串浮筒拦着，船开不出去
  for (const z of [-RIVER_STOP, RIVER_STOP]) {
    const slope = (riverX(z + 2) - riverX(z - 2)) / 4;
    const l = Math.hypot(1, slope); const ax = 1 / l; const az = -slope / l;
    const half = riverHalf(z) + 9; const n = Math.round((half * 2) / 3.4);
    const g = batch.get('painted', riverX(z), z);
    const p = (k: number, y: number): V3 => { const d = -half + (k / n) * half * 2; return [riverX(z) + ax * d, y, z + az * d]; };
    for (let k = 0; k <= n; k++) { const q = p(k, -0.28); g.cyl(q[0], q[1], q[2], 0.42, 0.42, 0.62, 12, k % 2 ? WHITE : ORANGE); g.cyl(q[0], q[1] + 0.62, q[2], 0.42, 0.12, 0.2, 12, k % 2 ? WHITE : ORANGE); if (k < n) g.beam(p(k, 0.06), p(k + 1, 0.06), 0.09, 0.09, PILE); }
    const c = p(n / 2, 0.4); boxes.push({ x: c[0], y: c[1], z: c[2], hx: half, hy: 1.4, hz: 1.7, q: yawQuat(Math.atan2(slope, 1)), kind: 'prop' });
  }
  return { boxes, cyls, lamps };
}
