import { describe, expect, it } from 'vitest';
import { wrapAngle } from '../src/core/math';
import { lanePose } from '../src/world/lanes';
import { SPAWNS } from '../src/world/layout';
import { RoadNetwork } from '../src/world/network';

const net = new RoadNetwork();
describe('车道', () => {
  it('每条路每个车道都落在路面内，靠右行驶，朝向与行进方向一致', () => {
    for (const road of net.roads) for (const dir of [1, -1] as const) for (let lane = 0; lane < road.spec.lanes; lane++) {
      const s = road.length / 2;
      const p = lanePose(net, road, s, lane, dir);
      const c = net.sampleAt(road, s);
      const lateral = (p.x - c.x) * -c.tz + (p.z - c.z) * c.tx;
      expect(Math.abs(lateral)).toBeLessThan(road.spec.width / 2 - 0.9);
      if (road.kind !== 'ramp') expect(Math.sign(lateral)).toBe(dir);
      const q = lanePose(net, road, s + dir * 2, lane, dir);
      expect(Math.abs(wrapAngle(Math.atan2(q.x - p.x, q.z - p.z) - p.yaw))).toBeLessThan(0.35);
    }
  });
  it('所有出发点都在对应的路上', () => {
    for (const s of SPAWNS) {
      const road = net.road(s.road);
      const p = lanePose(net, road, s.t * road.length, s.lane, 1);
      expect(net.nearest(p.x, p.z, 20)?.road.id).toBe(road.id);
    }
  });
});
