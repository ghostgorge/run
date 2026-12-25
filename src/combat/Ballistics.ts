import { Vector3 } from 'three';
import { GROUPS, type Physics, RAPIER } from '../core/physics';
import type { Walker } from '../foot/Walker';

type Body = InstanceType<typeof RAPIER.RigidBody>;
/** 子弹打中了什么 */
export interface Hit {
  kind: 'none' | 'world' | 'body' | 'person';
  at: Vector3;
  normal: Vector3;
  distance: number;
  /** 打中的刚体（车或散落的道具） */
  body?: Body;
  person?: Walker;
  head?: boolean;
}
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
const _a = new Vector3();
const _b = new Vector3();

/** 射线到线段的最近距离；返回沿射线的位置和距离 */
function nearSegment(o: Vector3, d: Vector3, ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
  // 射线 o+d·t 与线段 a+u·s
  _a.set(bx - ax, by - ay, bz - az);
  _b.set(o.x - ax, o.y - ay, o.z - az);
  const uu = _a.dot(_a);
  const du = d.dot(_a);
  const dw = d.dot(_b);
  const uw = _a.dot(_b);
  const den = uu - du * du;
  let s = den > 1e-6 ? (uw - du * dw) / den : 0;
  s = Math.min(1, Math.max(0, s));
  const t = Math.max(0, s * du - dw);
  const x = o.x + d.x * t - ax - _a.x * s;
  const y = o.y + d.y * t - ay - _a.y * s;
  const z = o.z + d.z * t - az - _a.z * s;
  return { t, d: Math.hypot(x, y, z) };
}
/** 射线打人：头是球，身体是胶囊 */
export function hitPerson(o: Vector3, d: Vector3, p: Walker): { t: number; head: boolean } | null {
  const { pos } = p;
  if (p.down > 0) {
    const q = nearSegment(o, d, pos.x, pos.y + 0.18, pos.z, pos.x - Math.sin(p.yaw) * 0.9, pos.y + 0.18, pos.z - Math.cos(p.yaw) * 0.9);
    return q.d < 0.24 ? { t: Math.max(0, q.t - 0.2), head: false } : null;
  }
  const top = pos.y + p.tall;
  const h = nearSegment(o, d, pos.x, top - 0.12, pos.z, pos.x, top - 0.11, pos.z);
  if (h.d < 0.135) return { t: Math.max(0, h.t - 0.1), head: true };
  const b = nearSegment(o, d, pos.x, pos.y + 0.2, pos.z, pos.x, top - 0.42, pos.z);
  return b.d < 0.235 ? { t: Math.max(0, b.t - 0.2), head: false } : null;
}

/** 发出一条弹道。skip 是射手自己（和他坐的车） */
export function trace(physics: Physics, from: Vector3, dir: Vector3, range: number, people: Iterable<Walker>, skip?: { person?: Walker; body?: Body }): Hit {
  _ray.origin = { x: from.x, y: from.y, z: from.z };
  _ray.dir = { x: dir.x, y: dir.y, z: dir.z };
  const h = physics.world.castRayAndGetNormal(_ray, range, true, undefined, GROUPS.shot, undefined, skip?.body);
  let best = h ? h.timeOfImpact : range;
  let who: Walker | undefined;
  let head = false;
  for (const p of people) {
    if (p === skip?.person) continue;
    const dx = p.pos.x - from.x;
    const dz = p.pos.z - from.z;
    if (dx * dir.x + dz * dir.z < -1 || dx * dx + dz * dz > (best + 1) ** 2) continue;
    const q = hitPerson(from, dir, p);
    if (q && q.t < best) { best = q.t; who = p; head = q.head; }
  }
  const at = new Vector3().copy(from).addScaledVector(dir, best);
  if (who) return { kind: 'person', at, normal: dir.clone().negate(), distance: best, person: who, head };
  if (!h) return { kind: 'none', at, normal: dir.clone().negate(), distance: range };
  const body = h.collider.parent() ?? undefined;
  return { kind: body ? 'body' : 'world', at, normal: new Vector3(h.normal.x, h.normal.y, h.normal.z), distance: best, body };
}
/** 在 dir 周围按散布随机偏一点 */
export function scatter(dir: Vector3, spread: number, rand: () => number, out: Vector3) {
  const a = rand() * Math.PI * 2;
  // 平方根分布让弹着点在圆内均匀，再往中间收一点
  const r = spread * rand() ** 0.7;
  _a.set(dir.z, 0, -dir.x).normalize();
  _b.crossVectors(dir, _a);
  return out.copy(dir).addScaledVector(_a, Math.cos(a) * r).addScaledVector(_b, Math.sin(a) * r).normalize();
}
