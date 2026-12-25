import type { LaneGraph, Link, Spot } from '../ai/LaneGraph';
import { clamp, type Rng } from '../core/math';
import type { Road, RoadNetwork } from '../world/network';
import { type VariantId, VARIANTS } from '../vehicle/variants';
import type { BlockKind } from './response';

export interface Placed { x: number; y: number; z: number; yaw: number }
export interface Strip extends Placed { half: number }
export interface BlockPlan {
  kind: BlockKind;
  road: Road; s: number; dir: 1 | -1;
  center: Placed;
  /** 横向可行驶范围（沿行驶方向向右为正） */
  from: number; to: number;
  /** 特意留出的缺口；null 表示完全封死 */
  gap: [number, number] | null;
  cars: (Placed & { variant: VariantId })[];
  cones: Placed[];
  barriers: Placed[];
  signs: Placed[];
  strips: Strip[];
}

/** 该位置适不适合设卡：离路口够远、路够直 */
export function goodSpot(l: Link, s: number) {
  if (l.kind !== 'lane' || !l.road || l.road.kind === 'ramp' || l.road.kind === 'dirt') return false;
  const margin = l.road.kind === 'highway' ? 30 : 24;
  if (s < margin || s > l.length - margin) return false;
  for (let d = -24; d <= 24; d += 6) if (l.r[clamp(Math.round((s + d) / l.step), 0, l.r.length - 1)] < 55) return false;
  return true;
}
/** 在玩家前方找设卡点 */
export function findSpot(g: LaneGraph, from: Spot, near: number, far: number): Spot | null {
  for (let d = near; d <= far; d += 15) {
    const p = g.ahead(from, d);
    if (p && goodSpot(p.link, p.s)) return p;
  }
  return null;
}

/** 设计一处路障。dir 为玩家的行驶方向 */
export function planBlock(net: RoadNetwork, kind: BlockKind, road: Road, s: number, dir: 1 | -1, r: Rng): BlockPlan {
  const W = road.spec.width / 2;
  const highway = road.kind === 'highway';
  const from = highway ? 1.9 : -W + 0.35;
  const to = W - (highway ? 0.5 : 0.35);
  const width = to - from;
  /** along：沿行驶方向的偏移（负数为玩家先到的一侧），u：横向 */
  const put = (along: number, u: number, turn = 0): Placed => {
    let q = s + along * dir;
    q = road.closed ? ((q % road.length) + road.length) % road.length : clamp(q, 0, road.length);
    const p = net.sampleAt(road, q);
    const tx = p.tx * dir;
    const tz = p.tz * dir;
    return { x: p.x - tz * u, y: p.y, z: p.z + tx * u, yaw: Math.atan2(tx, tz) + turn };
  };
  const plan: BlockPlan = { kind, road, s, dir, center: put(0, (from + to) / 2), from, to, gap: null, cars: [], cones: [], barriers: [], signs: [], strips: [] };
  const strip = (along: number, a: number, b: number) => plan.strips.push({ ...put(along, (a + b) / 2, 0), half: (b - a) / 2 });
  const side = r() < 0.5 ? -1 : 1;
  /** 横停一辆车占多宽 */
  const span = (v: VariantId) => VARIANTS[v].length * 0.987 + VARIANTS[v].width * 0.16;
  /** 把一段宽度用横停的车填满；放不下时前后错开 */
  const fill = (along: number, a: number, b: number, kinds: VariantId[]) => {
    const w = b - a;
    const list: VariantId[] = [];
    let sum = 0;
    do { const v = kinds[list.length % kinds.length]; list.push(v); sum += span(v); } while (w - sum > 2.1);
    const spare = (w - sum) / Math.max(1, list.length - 1);
    const step = spare < 0.15 ? 1.65 : 0.7;
    let u = list.length > 1 ? a : a + (w - sum) / 2;
    list.forEach((variant, i) => {
      const e = span(variant);
      plan.cars.push({ ...put(along + (i % 2 ? step : -step), u + e / 2, (i % 2 ? 1 : -1) * (Math.PI / 2 - 0.16)), variant });
      u += e + spare;
    });
  };
  if (kind === 'check') {
    // 检查站：留一个能开过去的口子，前面锥桶收窄
    const g = width > 9 ? 4.8 : 3.6;
    const mid = highway ? (from + to) / 2 + side * 2.5 : side * (width / 2 - g / 2 - (width > 9 ? 0.4 : 0.05));
    plan.gap = [mid - g / 2, mid + g / 2];
    for (const [a, b] of [[from, plan.gap[0]], [plan.gap[1], to]]) {
      // 够宽就横着停，窄路贴边顺着停
      if (b - a >= 5.1) fill(2, a, b, ['patrol']);
      else if (b - a >= 2.4) plan.cars.push({ ...put(2.5, (a + b) / 2, 0.08), variant: 'patrol' });
      else if (b - a >= 1.6) plan.barriers.push(put(1, (a + b) / 2));
      for (const [k, e] of [[plan.gap[0], a], [plan.gap[1], b]] as const) {
        if (e !== a && e !== b) continue;
        if ((k === b) || (k === a)) for (let i = 0; i < 6; i++) { const t = i / 5; const outer = k === b ? a : b; plan.cones.push(put(-6 - i * 4.5, k + (outer - k) * t * 0.92)); }
      }
      if (b - a > 3) plan.barriers.push(put(-4, (a + b) / 2));
    }
    plan.signs.push(put(-38, to + 0.8, Math.PI), put(-38, from - (highway ? -0.7 : 0.8), Math.PI));
  } else if (kind === 'spikes') {
    // 地刺：铺住大部分路面，一侧留出可以躲开的空
    const free = clamp(width * 0.24, 2.7, 3.6);
    if (side > 0) { strip(0, from, to - free); plan.gap = [to - free, to]; } else { strip(0, from + free, to); plan.gap = [from, from + free]; }
    const u = side > 0 ? from + 1.1 : to - 1.1;
    plan.cars.push({ ...put(11, u, side > 0 ? 0.2 : -0.2), variant: 'patrol' });
  } else {
    const heavy = kind === 'fortress';
    fill(2, from, to, heavy ? ['armor', 'swat', 'swat'] : ['patrol', 'interceptor', 'patrol']);
    const n = Math.max(1, Math.floor(width / 3.2));
    for (let i = 0; i < n; i++) plan.barriers.push(put(-5, from + (width * (i + 0.5)) / n));
    if (heavy || r() < 0.6) {
      const free = heavy ? 2.6 : 3;
      if (side > 0) strip(-20, from, to - free); else strip(-20, from + free, to);
      if (heavy && width > 9) { if (side > 0) strip(-29, from + free, to); else strip(-29, from, to - free); }
    }
  }
  return plan;
}
