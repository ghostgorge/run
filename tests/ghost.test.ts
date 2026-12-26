import { beforeAll, expect, test } from 'vitest';
import { makeRng } from '../src/core/math';
import { Course } from '../src/race/Course';
import { decode, encode, frames, type Ghost, Pace, type Pose, poseAt, RATE, Recorder } from '../src/race/ghost';
import { Race } from '../src/race/Race';
import { Pilot } from '../src/race/Racer';
import { trackOf } from '../src/race/tracks';
import { specOf } from '../src/vehicle/specs';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { buildCity } from './city';

let ghost: Ghost; let course: Course;
/** 每秒的真实位置和里程 */
const truth: { t: number; x: number; y: number; z: number; s: number }[] = [];
beforeAll(async () => {
  const city = await buildCity();
  course = new Course(city.net, trackOf('riverside'), city.parked.cars.map((c) => c.pos));
  const car = new VehiclePhysics(city.physics, specOf('coupe'));
  let done = 0;
  const race = new Race(city.physics, course, car, [], 1, { count: () => 0, lap: () => 0, passed: () => 0, home: () => 0, finish: () => { done = race.time; } }, makeRng(5));
  const p = race.slot(1);
  car.place(p.x, p.y + 0.05, p.z, p.yaw);
  const pilot = new Pilot(car, 0.94, true, 7, course, car.spec, makeRng(9));
  const rec = new Recorder();
  for (let k = 0; k < 60 * 200 && !done; k++) {
    race.pre([]);
    pilot.steer(race.going, -20, race.me.i, race.me.off, [], 0);
    car.pre(race.going ? pilot.driver.input : { throttle: 0, brake: 0, steer: 0, handbrake: true });
    city.physics.world.step();
    car.post();
    race.post(() => true);
    if (race.going && !done) { rec.step(race.time, car.pos, car.rot); if (k % 60 === 0) truth.push({ t: race.time, x: car.pos.x, y: car.pos.y, z: car.pos.z, s: race.me.s + course.slack(car.pos.x, car.pos.z, race.me.i) }); }
  }
  expect(done).toBeGreaterThan(30);
  ghost = rec.finish({ track: 'riverside', car: 'coupe', color: 0x2456c4, name: '阿成', time: done, rim: 'mesh', wing: 'track' }, car.pos, car.rot);
}, 60000);

test('影子重放的位置和真实位置相差不到半米', () => {
  const o = {} as Pose;
  for (const q of truth) { poseAt(ghost, q.t, o); expect(Math.hypot(o.x - q.x, o.y - q.y, o.z - q.z), `第 ${q.t.toFixed(1)} 秒`).toBeLessThan(0.5); expect(Math.hypot(o.qx, o.qy, o.qz, o.qw)).toBeCloseTo(1, 3); }
});
test('按里程能算出影子当时的时间', () => {
  const pace = new Pace(ghost, course);
  for (const q of truth.slice(2)) { expect(Math.abs(pace.when(q.s) - q.t), `第 ${q.t.toFixed(1)} 秒`).toBeLessThan(0.02); expect(Math.abs(pace.at(q.t) - q.s)).toBeLessThan(0.3); }
  expect(Math.abs(pace.when(course.total) - ghost.time)).toBeLessThan(0.15);
});
test('分享代码能原样还原，夹在聊天文字里也认得', () => {
  const code = encode(ghost);
  console.log(`影子代码 ${code.length} 字符，${ghost.time.toFixed(1)} 秒，${frames(ghost)} 帧`);
  expect(code.length).toBeLessThan(ghost.time * 40 + 200);
  const wrapped = code.replace(/(.{76})/g, '$1\n');
  for (const text of [code, `RUN 影子赛：滨江冲刺\n${wrapped}`, `${code} 来追我`]) {
    const g = decode(text)!;
    expect(g).not.toBeNull();
    expect({ ...g, data: 0 }).toEqual({ track: 'riverside', car: 'coupe', color: 0x2456c4, name: '阿成', time: Math.round(ghost.time * 1000) / 1000, rim: 'mesh', wing: 'track', data: 0 });
    expect(Array.from(g.data)).toEqual(Array.from(ghost.data));
  }
});
test('残缺、改动过、乱写的代码都不收', () => {
  const code = encode(ghost);
  expect(decode('')).toBeNull();
  expect(decode('RUN1.' + 'A'.repeat(200))).toBeNull();
  expect(decode(code.slice(0, code.length * 0.8))).toBeNull();
  const r = makeRng(3); let ok = 0;
  for (let k = 0; k < 40; k++) { const i = 160 + Math.floor(r() * (code.length - 170)); const c = code[i] === 'A' ? 'B' : 'A'; if (decode(code.slice(0, i) + c + code.slice(i + 1))) ok++; }
  expect(ok).toBe(0);
  expect(RATE).toBe(5);
});
