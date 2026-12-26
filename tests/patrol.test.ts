import { beforeAll, expect, test } from 'vitest';
import { STEP_DT } from '../src/core/physics';
import { Pursuit, type PursuitEvents } from '../src/police/Pursuit';
import { Traffic } from '../src/traffic/Traffic';
import { speedboat } from '../src/vehicle/boats';
import { tide } from '../src/vehicle/Hull';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { riverX } from '../src/world/layout';
import { wrapAngle } from '../src/core/math';
import { buildCity } from './city';

let city: Awaited<ReturnType<typeof buildCity>>;
beforeAll(async () => { city = await buildCity(); }, 60000);
const LOG = !!process.env.LOG;

function chase(seed: number, stars: number, z: number, dir: 1 | -1) {
  const { net, physics, graph } = city;
  const traffic = new Traffic(physics, graph); (traffic as unknown as { target: number }).target = 0;
  const got = { busted: false, marine: 0, escaped: false };
  const on: PursuitEvents = { radio() {}, stars() {}, lost() {}, spotted() {}, escaped() { got.escaped = true; }, busted() { got.busted = true; }, popped() {}, unitHit() {}, unitWrecked() {}, block() {}, marine() { got.marine++; } };
  const p = new Pursuit(physics, graph, net, traffic, [], on, () => false, seed);
  p.allowBlocks = false;
  const car = new VehiclePhysics(physics, speedboat);
  const slope = (riverX(z + 2) - riverX(z - 2)) / 4;
  car.place(riverX(z), 0, z, Math.atan2(dir * slope, dir));
  p.begin(stars, car);
  let near = 999; let stuck = 0; let hits = 0;
  const run = (sec: number, v: number) => {
    for (let i = 0; i < sec * 60; i++) {
      const tz = car.pos.z + dir * 30;
      const yaw = Math.atan2(riverX(tz) - car.pos.x, dir * 30);
      const err = wrapAngle(yaw - Math.atan2(car.fwd.x, car.fwd.z));
      tide(); p.pre(car);
      car.pre({ throttle: car.speed < v ? 1 : 0, brake: v < 1 && car.speed > 1 ? 0.6 : 0, steer: Math.max(-1, Math.min(1, err * 2)), handbrake: false });
      physics.world.step(); car.post(); p.post(car);
      p.update(STEP_DT, car);
      for (const b of p.boats) { near = Math.min(near, b.dist); if (b.role === 'chase' && b.car.vel.length() < 0.6 && b.dist > 16) stuck += STEP_DT; if (b.car.impact > 3) hits++; }
      if (LOG && i % 120 === 0) console.log(`${(i / 60).toFixed(0)}s z${car.pos.z | 0} v${car.speed | 0} | ${p.boats.map((b) => `${b.role} ${b.direct ? '直' : ''}${b.sees ? '见' : ''} d${b.dist | 0} v${b.car.speed | 0} hp${b.hp | 0}`).join(' / ')} | 捕${p.arrest.toFixed(2)}`);
      if (got.busted) break;
    }
  };
  return { p, car, got, run, get near() { return near; }, get stuck() { return stuck; }, get hits() { return hits; }, end() { p.reset(); car.dispose(); } };
}

test('两星以上、下了河，巡逻艇会赶来追上；一星不来', () => {
  const a = chase(3, 1, -60, 1);
  a.run(14, 14);
  expect(a.p.boats.length).toBe(0);
  a.end();
  for (const [seed, dir] of [[5, 1], [9, -1]] as const) {
    const c = chase(seed, 3, dir > 0 ? -150 : 330, dir);
    c.run(28, 17);
    if (LOG) console.log(`最近 ${c.near.toFixed(1)}，卡住 ${c.stuck.toFixed(1)}s，撞 ${c.hits}`);
    expect(c.got.marine).toBeGreaterThan(0);
    expect(c.near).toBeLessThan(12);
    expect(c.stuck).toBeLessThan(9);
    c.end();
  }
}, 60000);
test('停在河里会被巡逻艇截停逮捕；平安后巡逻艇开走', () => {
  const c = chase(7, 3, 60, 1);
  c.run(40, 0);
  expect(c.got.busted).toBe(true);
  c.end();
  const d = chase(8, 2, 60, 1);
  d.run(12, 12);
  expect(d.p.boats.length).toBeGreaterThan(0);
  d.p.wanted.stars && (d.p.wanted as unknown as { onClear(): void }).onClear();
  expect(d.p.boats.every((b) => b.role !== 'chase')).toBe(true);
  d.end();
}, 60000);
