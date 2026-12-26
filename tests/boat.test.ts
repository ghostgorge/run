import { beforeAll, expect, test } from 'vitest';
import { STEP_DT } from '../src/core/physics';
import { speedboat, policeboat } from '../src/vehicle/boats';
import { tide } from '../src/vehicle/Hull';
import { type DriveInput, VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { riverDistance, riverHalf, riverX } from '../src/world/layout';
import { buildCity } from './city';

type City = Awaited<ReturnType<typeof buildCity>>;
let city: City;
beforeAll(async () => { city = await buildCity(); });
const heading = (z: number, d = 1) => Math.atan2((riverX(z + d * 3) - riverX(z)) / 3, d);
const go = (c: VehiclePhysics, sec: number, input: Partial<DriveInput> | ((t: number) => Partial<DriveInput>), each?: (t: number) => void) => {
  for (let i = 0; i < sec / STEP_DT; i++) {
    tide();
    c.pre({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...(typeof input === 'function' ? input(i * STEP_DT) : input) });
    city.physics.world.step();
    c.post();
    each?.(i * STEP_DT);
  }
};
const boat = (z: number, spec = speedboat) => { const c = new VehiclePhysics(city.physics, spec); c.place(riverX(z), 0.1, z, heading(z)); return c; };
/** 沿河道中线开 */
const keep = (c: VehiclePhysics) => {
  const z = c.pos.z + c.fwd.z * 26; const want = Math.atan2(riverX(z) - c.pos.x, z - c.pos.z);
  const e = Math.atan2(Math.sin(want - Math.atan2(c.fwd.x, c.fwd.z)), Math.cos(want - Math.atan2(c.fwd.x, c.fwd.z)));
  return Math.max(-1, Math.min(1, e * 2.4));
};

test('停着时浮在水面，不沉不翻', () => {
  const c = boat(380);
  let lo = 9; let hi = -9;
  go(c, 8, {}, (t) => { if (t > 4) { lo = Math.min(lo, c.pos.y); hi = Math.max(hi, c.pos.y); expect(c.up.y).toBeGreaterThan(0.985); } });
  if (process.env.LOG) console.log('float', lo, hi, c.vel.length());
  expect(lo).toBeGreaterThan(-0.16);
  expect(hi).toBeLessThan(0.2);
  expect(hi - lo).toBeGreaterThan(0.01);
  expect(c.vel.length()).toBeLessThan(0.4);
  c.dispose();
});

test('起步抬头、滑行起来能到极速，松油门会慢下来', () => {
  for (const spec of [speedboat, policeboat]) {
    const c = boat(330, spec);
    let pitch = 0; let t60 = 0;
    go(c, 13, () => ({ throttle: 1, steer: keep(c) }), (t) => { pitch = Math.max(pitch, c.fwd.y); if (!t60 && c.kmh > 60) t60 = t; });
    if (process.env.LOG) console.log(spec.name, 'top', c.kmh, '0-60', t60, 'pitch', pitch, 'now', c.fwd.y, 'y', c.pos.y, 'z', c.pos.z);
    expect(c.kmh).toBeGreaterThan(spec.topSpeed * 0.88);
    expect(c.kmh).toBeLessThan(spec.topSpeed * 1.08);
    expect(t60).toBeLessThan(4);
    expect(pitch).toBeGreaterThan(0.05);
    expect(pitch).toBeLessThan(0.3);
    expect(c.fwd.y).toBeLessThan(0.12);
    go(c, 6, () => ({ steer: keep(c) }));
    expect(c.kmh).toBeLessThan(45);
    c.dispose();
  }
});

test('转弯：往里压、有侧滑、不翻；原地也能掉头', () => {
  const c = boat(-560);
  go(c, 7, () => ({ throttle: 1, steer: keep(c) }));
  const a = Math.atan2(c.fwd.x, c.fwd.z);
  let lean = 0; let slip = 0;
  go(c, 1.6, { throttle: 0.6, steer: 1 }, () => { lean = Math.min(lean, c.left.y); slip = Math.max(slip, Math.abs(c.sideslip)); expect(c.up.y).toBeGreaterThan(0.75); });
  const turned = Math.atan2(Math.sin(Math.atan2(c.fwd.x, c.fwd.z) - a), Math.cos(Math.atan2(c.fwd.x, c.fwd.z) - a));
  if (process.env.LOG) console.log('turn', turned, 'lean', lean, 'slip', slip, c.kmh);
  expect(turned).toBeGreaterThan(0.6);
  expect(lean).toBeLessThan(-0.12);
  expect(slip).toBeGreaterThan(0.08);
  c.dispose();
  const d = boat(-560);
  const b = Math.atan2(d.fwd.x, d.fwd.z);
  let sum = 0; let last = b;
  go(d, 7, { throttle: 0.4, steer: 1 }, () => { const y = Math.atan2(d.fwd.x, d.fwd.z); sum += Math.atan2(Math.sin(y - last), Math.cos(y - last)); last = y; });
  if (process.env.LOG) console.log('u-turn', sum, riverDistance(d.pos.x, d.pos.z));
  expect(sum).toBeGreaterThan(Math.PI);
  expect(riverDistance(d.pos.x, d.pos.z)).toBeLessThan(riverHalf(d.pos.z));
  d.dispose();
});

test('冲上岸坡会搁浅停住，倒车能退回水里', () => {
  const c = boat(-560);
  const yaw = Math.PI / 2;
  c.place(riverX(-560), 0.1, -560, yaw);
  let top = 0;
  go(c, 9, { throttle: 1 }, () => { top = Math.max(top, c.pos.y); });
  if (process.env.LOG) console.log('beach', c.pos.y, top, riverDistance(c.pos.x, c.pos.z) - riverHalf(c.pos.z), c.kmh, c.damage.hp);
  expect(c.pos.y).toBeLessThan(5);
  expect(top).toBeLessThan(7.5);
  expect(c.kmh).toBeLessThan(6);
  go(c, 12, { brake: 1 });
  if (process.env.LOG) console.log('back', c.pos.y, riverDistance(c.pos.x, c.pos.z) - riverHalf(c.pos.z), c.kmh);
  expect(riverDistance(c.pos.x, c.pos.z)).toBeLessThan(riverHalf(c.pos.z));
  c.dispose();
});
