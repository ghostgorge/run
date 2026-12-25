import { beforeAll, describe, expect, it } from 'vitest';
import { Physics } from '../src/core/physics';
import { RoadNetwork } from '../src/world/network';
import { Terrain } from '../src/world/terrain';
import { WORLD_HALF } from '../src/world/layout';

let net: RoadNetwork;
let terrain: Terrain;
beforeAll(() => {
  net = new RoadNetwork();
  terrain = new Terrain(net);
});

describe('路网', () => {
  it('全部节点相连，可以从任意路口开到任意路口', () => {
    const seen = new Set<number>([0]);
    const queue = [0];
    while (queue.length) {
      const n = net.nodes[queue.pop()!];
      for (const i of n.incidents) {
        const o = i.atStart ? i.road.b : i.road.a;
        if (o >= 0 && !seen.has(o)) { seen.add(o); queue.push(o); }
      }
    }
    expect(seen.size).toBe(net.nodes.length);
  });
  it('坡度可行驶', () => {
    for (const r of net.roads) {
      for (let i = 1; i < r.samples.length; i++) {
        const g = Math.abs(r.samples[i].y - r.samples[i - 1].y) / (r.samples[i].s - r.samples[i - 1].s);
        expect(g, `${r.id} @${i}`).toBeLessThan(0.18);
      }
    }
  });
  it('地形不会穿出路面', () => {
    for (const r of net.roads) for (const p of r.samples) {
      expect(terrain.height(p.x, p.z), `${r.id} s=${p.s.toFixed(0)}`).toBeLessThan(p.y - 0.1);
    }
  });
});

describe('物理世界', () => {
  it('高度场方向与地形数据一致', async () => {
    const p = await Physics.create();
    p.addTerrain(terrain);
    p.world.step();
    let worst = 0;
    for (let i = 0; i < 400; i++) {
      const x = (((i * 71) % 199) / 199 - 0.5) * WORLD_HALF * 1.8;
      const z = (((i * 53) % 211) / 211 - 0.5) * WORLD_HALF * 1.8;
      worst = Math.max(worst, Math.abs(p.groundY(x, 300, z)! - terrain.height(x, z)));
    }
    expect(worst).toBeLessThan(0.05);
  });
});
