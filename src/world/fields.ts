import { makeRng, noise2, pick } from '../core/math';
import { MOUNTAIN, riverDistance, riverHalf } from './layout';
import type { RoadNetwork } from './network';
import type { Terrain } from './terrain';

export interface Field { x: number; z: number; w: number; d: number; yaw: number; type: 'wheat' | 'rape' | 'paddy' | 'plow' | 'tea' }

/** 在乡间平地上铺开的农田方块 */
export function makeFields(net: RoadNetwork, terrain: Terrain): Field[] {
  const r = makeRng(2024);
  const out: Field[] = [];
  const zones = [
    { x0: 170, x1: 840, z0: 270, z1: 750, yaw: 0.14 },
    { x0: 640, x1: 840, z0: -60, z1: 160, yaw: -0.2 },
    { x0: 180, x1: 380, z0: -200, z1: 180, yaw: 0.3 },
    { x0: -820, x1: -120, z0: -745, z1: -475, yaw: -0.06 },
    { x0: -800, x1: -80, z0: 640, z1: 755, yaw: 0.05 },
  ];
  for (const zone of zones) {
    const c = Math.cos(zone.yaw);
    const s = Math.sin(zone.yaw);
    const mx = (zone.x0 + zone.x1) / 2;
    const mz = (zone.z0 + zone.z1) / 2;
    const cw = 62;
    const cd = 44;
    for (let a = -8; a <= 8; a++) for (let b = -8; b <= 8; b++) {
      const lx = a * cw;
      const lz = b * cd;
      const x = mx + lx * c + lz * s;
      const z = mz - lx * s + lz * c;
      if (x < zone.x0 || x > zone.x1 || z < zone.z0 || z > zone.z1 || r() < 0.12) continue;
      const w = cw - 4;
      const d = cd - 4;
      let ok = Math.hypot(x - 460, z - 130) > 150 && Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z) > MOUNTAIN.r;
      for (let i = -2; i <= 2 && ok; i++) for (let j = -2; j <= 2 && ok; j++) {
        const px = x + ((i * w) / 4) * c + ((j * d) / 4) * s;
        const pz = z - ((i * w) / 4) * s + ((j * d) / 4) * c;
        if (riverDistance(px, pz) < riverHalf(pz) + 34 || terrain.slope(px, pz) > 0.16) ok = false;
        const h = net.nearest(px, pz, 24);
        if (h && h.dist < h.road.spec.width / 2 + 5) ok = false;
      }
      if (!ok) continue;
      const n = noise2(x / 130, z / 130);
      const type = n > 0.62 ? 'rape' : n > 0.42 ? 'wheat' : pick(r, ['paddy', 'plow', 'tea', 'wheat'] as const);
      out.push({ x, z, w, d, yaw: zone.yaw, type });
    }
  }
  return out;
}
