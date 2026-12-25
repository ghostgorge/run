import { GROUPS, type Physics, RAPIER } from '../core/physics';
import type { Vector3 } from 'three';
import { RADIUS } from './Walker';

/** 贴着的掩体 */
export interface Cover {
  /** 墙面朝外的方向 */
  nx: number; nz: number;
  /** 矮掩体：蹲下才藏得住，可以从上方开枪 */
  low: boolean;
  /** 贴墙站的位置 */
  x: number; z: number;
  /** 沿墙左右 0.5 米内是不是边缘 */
  left: boolean; right: boolean;
}
const _ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
const GAP = RADIUS + 0.05;

function probe(p: Physics, x: number, y: number, z: number, dx: number, dz: number, max: number) {
  _ray.origin = { x, y, z };
  _ray.dir = { x: dx, y: 0, z: dz };
  const h = p.world.castRayAndGetNormal(_ray, max, false, undefined, GROUPS.walk);
  if (!h || Math.abs(h.normal.y) > 0.5) return null;
  const b = h.collider.parent();
  if (b) { const v = b.linvel(); if (Math.hypot(v.x, v.z) > 0.8) return null; }
  const l = Math.hypot(h.normal.x, h.normal.z);
  return { t: h.timeOfImpact, nx: h.normal.x / l, nz: h.normal.z / l };
}
/** 找身边能贴的掩体，优先正前方 */
export function findCover(p: Physics, pos: Vector3, yaw: number, reach = 1.5): Cover | null {
  let best: Cover | null = null;
  let top = Infinity;
  for (let i = 0; i < 16; i++) {
    const a = yaw + (i / 16) * Math.PI * 2;
    const h = probe(p, pos.x, pos.y + 0.55, pos.z, Math.sin(a), Math.cos(a), reach);
    if (!h) continue;
    const score = h.t + (1 - Math.cos(a - yaw)) * 0.35;
    if (score >= top) continue;
    const x = pos.x + Math.sin(a) * h.t + h.nx * GAP;
    const z = pos.z + Math.cos(a) * h.t + h.nz * GAP;
    const c = settle(p, x, pos.y, z, h.nx, h.nz);
    if (c) { best = c; top = score; }
  }
  return best;
}
/** 从某个贴墙位置重新确认墙还在，并判断高矮和边缘 */
export function settle(p: Physics, x: number, y: number, z: number, nx: number, nz: number): Cover | null {
  const back = 0.2;
  const h = probe(p, x + nx * back, y + 0.55, z + nz * back, -nx, -nz, back + GAP + 0.45);
  if (!h) return null;
  // 转角处法线突变时不跟过去
  if (h.nx * nx + h.nz * nz < 0.6) return null;
  const cx = x + nx * back - nx * h.t + h.nx * GAP;
  const cz = z + nz * back - nz * h.t + h.nz * GAP;
  const [tx, tz] = [h.nz, -h.nx];
  const wall = (k: number, up: number) => probe(p, cx + tx * k, y + up, cz + tz * k, -h.nx, -h.nz, GAP + 0.5) !== null;
  return { nx: h.nx, nz: h.nz, low: !wall(0, 1.5), x: cx, z: cz, left: !wall(0.5, 0.55), right: !wall(-0.5, 0.55) };
}
