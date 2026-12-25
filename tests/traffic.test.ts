import { Vector3 } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { overlaps } from '../src/game/carBody';
import { Traffic, yawOf } from '../src/traffic/Traffic';
import { specOf } from '../src/vehicle/specs';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { buildCity, type City } from './city';

let city: City;
beforeAll(async () => { city = await buildCity(); }, 60000);
const step = (t: Traffic, movers: VehiclePhysics[] = []) => { t.pre(movers, []); movers.forEach((m) => m.pre({ throttle: 0.5, brake: 0, steer: 0, handbrake: false })); city.physics.world.step(); movers.forEach((m) => m.post()); t.post(); };

describe('车流', () => {
  it('车道高度与真实路面一致，车不会悬空或陷进地里', () => {
    const bad: string[] = [];
    for (const l of city.graph.links) for (let i = 0; i < l.x.length; i += 4) {
      const y = city.physics.groundY(l.x[i], l.y[i] + 2, l.z[i]);
      if (y === null || Math.abs(y - l.y[i]) > 0.3) bad.push(`${l.kind} ${l.road?.id} ${y === null ? '无地面' : (y - l.y[i]).toFixed(2)} @${l.x[i].toFixed(0)},${l.z[i].toFixed(0)}`);
    }
    expect(bad.slice(0, 15), `共 ${bad.length} 处`).toEqual([]);
  });
  it.each([['市区', -460, -100], ['高速互通', -870, 0], ['乡村', 450, 200], ['老城', -450, 500]] as const)('%s：开两分钟不互撞、不堵死', (_n, x, z) => {
    const t = new Traffic(city.physics, city.graph);
    t.target = 34;
    const near = new Vector3(x, 9, z);
    t.refill(near);
    expect(t.cars.length).toBeGreaterThan(20);
    const bad = new Set<string>();
    let stuck = 0;
    for (let i = 0; i < 60 * 120; i++) {
      step(t);
      t.update(1 / 60, near, () => false);
      if (i % 12) continue;
      const box = t.cars.map((c) => ({ x: c.nowPos.x, z: c.nowPos.z, yaw: yawOf(c.nowRot), hw: c.spec.width / 2 - 0.1, hl: c.spec.length / 2 - 0.15 }));
      for (let a = 0; a < box.length; a++) for (let b = a + 1; b < box.length; b++) {
        if (Math.abs(t.cars[a].nowPos.y - t.cars[b].nowPos.y) < 3 && Math.hypot(box[a].x - box[b].x, box[a].z - box[b].z) < 9 && overlaps(box[a], box[b])) bad.add(`${t.cars[a].variant}/${t.cars[b].variant} ${t.cars[a].link.road?.id}/${t.cars[b].link.road?.id}`);
      }
      stuck = Math.max(stuck, t.cars.filter((c) => c.wait > 25).length);
    }
    t.clear();
    expect([...bad].slice(0, 10), `共 ${bad.size} 对`).toEqual([]);
    expect(stuck).toBeLessThanOrEqual(2);
  }, 40000);
  it('被重撞的车飞出去并停下，轻碰的车过一会儿继续开', () => {
    for (const [speed, wreck] of [[24, true], [9, false]] as const) {
      const t = new Traffic(city.physics, city.graph);
      t.target = 0;
      const l = city.graph.links.find((q) => q.road?.id === 'c11-c21' && q.kind === 'lane' && q.lane === 0 && q.dir === 1)!;
      const c = (t as unknown as { create(v: string, l: unknown, s: number): Traffic['cars'][0] }).create('sedan', l, 30);
      c.v = 0;
      const p = new VehiclePhysics(city.physics, specOf('suv'));
      const back = { x: c.nowPos.x - Math.sin(yawOf(c.nowRot)) * 9, z: c.nowPos.z - Math.cos(yawOf(c.nowRot)) * 9 };
      p.place(back.x, c.nowPos.y + 0.05, back.z, yawOf(c.nowRot));
      p.launch(speed);
      let hits = 0;
      t.onHit = (_c, by) => { if (by === p) hits++; };
      const from = c.nowPos.clone();
      let driving = false;
      for (let i = 0; i < 60 * 9; i++) {
        t.pre([p], []);
        p.pre({ throttle: 0, brake: hits && p.speed > 1.4 ? 1 : 0, steer: 0, handbrake: hits > 0 });
        city.physics.world.step(); p.post(); t.post();
        if (i === 60 * 2) p.body.setTranslation({ x: 0, y: 400, z: 0 }, true);
        if (hits && c.mode === 'drive' && c.v > 2) driving = true;
      }
      expect(hits).toBeGreaterThan(0);
      expect(c.nowPos.distanceTo(from)).toBeGreaterThan(wreck ? 4 : 0.5);
      expect(c.wrecked).toBe(wreck);
      expect(driving).toBe(!wreck);
      expect(c.nowPos.y).toBeGreaterThan(from.y - 0.5);
      t.clear();
      p.dispose();
    }
  });
});
