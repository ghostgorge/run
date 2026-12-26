import type { LaneGraph, Spot } from '../ai/LaneGraph';
import { clamp } from '../core/math';
import { riverX } from '../world/layout';

/** 一条带路的线 */
export interface Trail { x: number[]; z: number[]; length: number }
type At = { x: number; y: number; z: number };
const close = (t: Omit<Trail, 'length'>): Trail => { let length = 0; for (let i = 1; i < t.x.length; i++) length += Math.hypot(t.x[i] - t.x[i - 1], t.z[i] - t.z[i - 1]); return { ...t, length }; };

/** 顺着路走到目标；找不到路就直直指过去 */
export function byRoad(graph: LaneGraph, from: At & { yaw?: number }, to: At): Trail {
  const straight = () => close({ x: [from.x, to.x], z: [from.z, to.z] });
  if (Math.hypot(to.x - from.x, to.z - from.z) < 24) return straight();
  const starts: Spot[] = []; const goals: Spot[] = [];
  const s = graph.locate(from.x, from.z, from.y, from.yaw, starts); const g = graph.locate(to.x, to.z, to.y, undefined, goals);
  if (!s || !g) return straight();
  // 开车的人想掉头就能掉头：两个方向都能出发，只是要多花点时间
  const near = Math.min(...goals.map((q) => q.dist)) + 9;
  const r = graph.route([{ spot: s, extra: 0 }, ...starts.filter((q) => q.link !== s.link && q.dist < s.dist + 14).map((spot) => ({ spot, extra: 4 }))], goals.filter((q) => q.dist < near));
  if (!r) return straight();
  const x = [from.x]; const z = [from.z];
  r.links.forEach((l, i) => {
    const a = i ? 0 : r.from; const b = i === r.links.length - 1 ? r.to : l.length;
    for (let d = a; d <= b; d += Math.max(l.step, 5)) { const k = clamp(Math.round(d / l.step), 0, l.x.length - 1); x.push(l.x[k]); z.push(l.z[k]); }
  });
  x.push(to.x); z.push(to.z);
  return close({ x, z });
}
/** 顺着河走 */
export function byRiver(from: At, to: At): Trail {
  const x = [from.x]; const z = [from.z];
  const d = Math.sign(to.z - from.z);
  for (let q = from.z + d * 16; d && (to.z - q) * d > 12; q += d * 14) { x.push(riverX(q)); z.push(q); }
  x.push(to.x); z.push(to.z);
  return close({ x, z });
}
