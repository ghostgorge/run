import { rightOf, type Road, type RoadNetwork } from '../world/network';

/** 路边的一处地方：spot 是人站的位置（面朝路），stop 是车停的位置（顺着路） */
export interface Place {
  spot: { x: number; y: number; z: number; yaw: number };
  stop: { x: number; y: number; z: number; yaw: number };
  /** 离路最近的墙，门口、招牌挂在这里 */
  wall?: { x: number; y: number; z: number; yaw: number };
  road: string;
}
export interface Site {
  net: RoadNetwork;
  ground(x: number, y: number, z: number): number | null;
  /** 水平射线，返回距离占比之外的命中米数；没有命中为 null */
  ray(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number | null;
  /** 树、路灯这些占地方的东西 */
  solid: readonly { x: number; z: number }[];
  /** 路边停车位，停不进去 */
  parked: readonly { x: number; z: number }[];
  /** 车道口、码头口 */
  busy(x: number, z: number): boolean;
}

/** 在想要的位置附近，沿路找一处能站人、能停车的地方；front 要求背后有一面平整的墙 */
export function findPlace(site: Site, x: number, z: number, front = false, reach = 90): Place | null {
  const { net } = site;
  const near = site.solid.filter((q) => Math.abs(q.x - x) < reach + 20 && Math.abs(q.z - z) < reach + 20);
  const seen = new Set<Road>();
  const list: { d: number; road: Road; s: number; side: number }[] = [];
  for (const h of net.query(x, z, reach)) {
    if (seen.has(h.road) || !['street', 'avenue', 'country', 'village'].includes(h.road.kind) || h.road.id.includes(':under')) continue;
    seen.add(h.road);
    const { road } = h;
    for (let s = Math.max(road.trimA + 14, h.s - 70); s < Math.min(road.length - road.trimB - 14, h.s + 70); s += 2) {
      const p = net.sampleAt(road, s);
      if (p.bridge) continue;
      for (const side of [1, -1]) { const n = rightOf(p.tx, p.tz); const o = side * road.spec.width / 2; list.push({ d: Math.hypot(p.x + n.x * o - x, p.z + n.z * o - z), road, s, side }); }
    }
  }
  list.sort((a, b) => a.d - b.d);
  for (const { road, s, side } of list) {
    const p = net.sampleAt(road, s);
    const n = rightOf(p.tx, p.tz);
    const nx = n.x * side; const nz = n.z * side;
    const half = road.spec.width / 2;
    const walk = road.spec.sidewalk;
    const o = half + (walk ? walk * 0.5 : 1.9);
    const sx = p.x + nx * o; const sz = p.z + nz * o;
    if (site.busy(sx, sz) || near.some((q) => Math.hypot(q.x - sx, q.z - sz) < 1.7)) continue;
    const y = site.ground(sx, p.y + 1.4, sz);
    const cx = p.x + nx * (half - 1.5); const cz = p.z + nz * (half - 1.5);
    if (site.parked.some((q) => Math.hypot(q.x - cx, q.z - cz) < 7)) continue;
    const cy = site.ground(cx, p.y + 1.6, cz);
    if (y === null || cy === null || Math.abs(y - p.y) > 0.7 || Math.abs(cy - p.y) > 0.4) continue;
    let wall: Place['wall'];
    if (front) {
      const hit = (l: number, h: number) => { const ax = sx + p.tx * l; const az = sz + p.tz * l; return site.ray(ax, y + h, az, ax + nx * 9, y + h, az + nz * 9); };
      const d = [-4, -2, 0, 2, 4].map((l) => hit(l, 3.2));
      if (d.some((q) => q === null || Math.abs(q - d[2]!) > 0.12)) continue;
      const w = d[2]!;
      // 门口要走得过去
      const low = hit(0, 1);
      if (low === null || Math.abs(low - w) > 0.8) continue;
      wall = { x: sx + nx * w, y, z: sz + nz * w, yaw: Math.atan2(-nx, -nz) };
    }
    // 靠右行驶：右侧顺着路，左侧逆着路
    return { spot: { x: sx, y, z: sz, yaw: Math.atan2(-nx, -nz) }, stop: { x: cx, y: cy, z: cz, yaw: Math.atan2(p.tx * side, p.tz * side) }, wall, road: road.name };
  }
  return null;
}
