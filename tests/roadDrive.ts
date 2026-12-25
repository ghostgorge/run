import { expect } from 'vitest';
import { Batcher } from '../src/core/geo';
import { clamp, wrapAngle } from '../src/core/math';
import { Physics } from '../src/core/physics';
import { specOf } from '../src/vehicle/specs';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { type Road, RoadNetwork } from '../src/world/network';
import { buildRoadMeshes } from '../src/world/roadMesh';
import { Terrain } from '../src/world/terrain';

const wrapDist = (d: number, l: number) => { d = ((d % l) + l) % l; return d > l / 2 ? d - l : d; };

/** 简单循迹驾驶：沿一条路从头开到尾 */
function drive(net: RoadNetwork, p: Physics, road: Road, dir: 1 | -1) {
  const spec = specOf('sedan');
  const c = new VehiclePhysics(p, spec);
  const lane = road.kind === 'highway' ? 6.5 : road.kind === 'ramp' ? 0 : road.spec.width * 0.22;
  const at = (s: number) => {
    const q = net.sampleAt(road, s);
    return { x: q.x - q.tz * dir * lane, y: q.y, z: q.z + q.tx * dir * lane, tx: q.tx * dir, tz: q.tz * dir };
  };
  const len = road.length;
  let s = dir > 0 ? 6 : road.closed ? len / 2 : len - 6;
  const st = at(s);
  c.place(st.x, st.y + 0.05, st.z, Math.atan2(st.tx, st.tz));
  const limit = road.closed ? 1400 : len - 14;
  let done = 0;
  let worst = 0;
  let t = 0;
  for (; t < 200 && done < limit; t += 1 / 60) {
    const ahead = at(s + dir * (6 + Math.abs(c.speed) * 0.5));
    const e = wrapAngle(Math.atan2(ahead.x - c.pos.x, ahead.z - c.pos.z) - Math.atan2(c.fwd.x, c.fwd.z));
    const far = at(s + dir * (10 + Math.abs(c.speed) * 1.5));
    const now = at(s);
    const bend = Math.abs(wrapAngle(Math.atan2(far.tx, far.tz) - Math.atan2(now.tx, now.tz)));
    const want = clamp((road.spec.speed / 3.6) * (1 - bend * 0.62), 6, 40);
    c.pre({ steer: clamp(e * 3, -1, 1), throttle: c.speed < want ? 0.8 : 0, brake: c.speed > want + 3 ? 0.5 : 0, handbrake: false });
    p.world.step();
    c.post();
    const h = net.query(c.pos.x, c.pos.z, 30).find((q) => q.road === road);
    if (!h) return { ok: false, why: `${road.id} 偏离道路 s=${s.toFixed(0)}`, worst, t };
    done += Math.abs(road.closed ? wrapDist(h.s - s, len) : h.s - s);
    s = h.s;
    worst = Math.max(worst, Math.abs(c.pos.y - h.y));
    if (c.up.y < 0.5) return { ok: false, why: `${road.id} 翻车 s=${s.toFixed(0)}`, worst, t };
  }
  c.dispose();
  return { ok: done >= limit, why: `${road.id} 用时 ${t.toFixed(0)}s 走了 ${done.toFixed(0)}/${limit.toFixed(0)}`, worst, t };
}

export const SHARDS = 4;
/** 把所有道路分成几份并行试跑 */
export async function driveShard(shard: number) {
  const net = new RoadNetwork();
  const terrain = new Terrain(net);
  const roads = buildRoadMeshes(net, terrain, new Batcher());
  const p = await Physics.create();
  p.addTerrain(terrain);
  p.addSoup(roads.asphalt, 'asphalt');
  p.addSoup(roads.dirt, 'dirt');
  p.addBoxes(roads.boxes);
  p.world.step();
  const jobs = net.roads.filter((r) => r.length >= 30).flatMap((road) => ([1, -1] as const).map((dir) => ({ road, dir })));
  // 按预计用时均匀分配
  const cost = (r: Road) => Math.min(r.length, 1400) / Math.min(r.spec.speed, 90);
  jobs.sort((a, b) => cost(b.road) - cost(a.road));
  const load = new Array<number>(SHARDS).fill(0);
  const bad: string[] = [];
  jobs.forEach(({ road, dir }) => {
    const k = load.indexOf(Math.min(...load));
    load[k] += cost(road);
    if (k !== shard) return;
    const r = drive(net, p, road, dir);
    if (!r.ok || r.worst > 1) bad.push(`${dir > 0 ? '→' : '←'} ${r.why} 最大离地 ${r.worst.toFixed(2)}`);
  });
  expect(bad).toEqual([]);
}
