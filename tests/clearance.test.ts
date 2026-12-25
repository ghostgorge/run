import { MeshBasicMaterial } from 'three';
import { expect, it } from 'vitest';
import { Batcher, yawQuat } from '../src/core/geo';
import { GROUPS, Physics, RAPIER } from '../src/core/physics';
import { buildBuildings } from '../src/world/buildings';
import { makeFields } from '../src/world/fields';
import { lanePose } from '../src/world/lanes';
import { RoadNetwork } from '../src/world/network';
import { buildProps, PROP_DEFS } from '../src/world/props';
import { buildRoadMeshes } from '../src/world/roadMesh';
import { Terrain } from '../src/world/terrain';

it('所有车道上都没有楼、树、护栏或路灯挡路', { timeout: 30000 }, async () => {
  const net = new RoadNetwork();
  const terrain = new Terrain(net);
  const batch = new Batcher();
  const roads = buildRoadMeshes(net, terrain, batch);
  const b = buildBuildings(net, terrain, batch);
  const mat = new MeshBasicMaterial();
  const mats = new Proxy({}, { get: () => mat }) as Record<string, MeshBasicMaterial>;
  const props = buildProps(net, terrain, b.feet, makeFields(net, terrain), batch, mats);
  const p = await Physics.create();
  p.addTerrain(terrain);
  p.addSoup(roads.asphalt, 'asphalt');
  p.addSoup(roads.dirt, 'dirt');
  p.addBoxes([...roads.boxes, ...b.boxes, ...props.boxes]);
  p.addCylinders([...b.cyls, ...props.trees]);
  p.world.step();

  const shape = new RAPIER.Cuboid(1, 0.45, 2);
  const bad: string[] = [];
  let count = 0;
  for (const road of net.roads) for (const dir of [1, -1] as const) for (let lane = 0; lane < road.spec.lanes; lane++) {
    for (let s = 3; s < road.length - 3; s += 3) {
      const q = lanePose(net, road, s, lane, dir);
      count++;
      const hit = p.world.intersectionWithShape({ x: q.x, y: q.y + 1.05, z: q.z }, yawQuat(q.yaw), shape, undefined, GROUPS.ray);
      if (hit) bad.push(`${road.id} ${road.name} s=${s} 车道${lane * dir} ${p.surface(hit.handle)} @${q.x.toFixed(0)},${q.z.toFixed(0)}`);
    }
  }
  for (const o of props.props) {
    if (PROP_DEFS[o.type].soft) continue;
    const h = net.nearest(o.x, o.z, 20, o.y);
    if (h && Math.abs(h.y - o.y) < 3 && h.dist < h.road.spec.width / 2 - 0.2) bad.push(`${o.type} 在 ${h.road.id} 路面上 @${o.x.toFixed(0)},${o.z.toFixed(0)}`);
  }
  expect(count).toBeGreaterThan(5000);
  expect(bad.slice(0, 40), `共 ${bad.length} 处`).toEqual([]);
});
