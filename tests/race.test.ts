import { beforeAll, expect, test } from 'vitest';
import { Course } from '../src/race/Course';
import { Race, type Runner } from '../src/race/Race';
import { EIGHT } from '../src/race/rivals';
import { ratingChange, skillOf, standing, unlocked } from '../src/race/store';
import { TRACKS } from '../src/race/tracks';
import { makeRng } from '../src/core/math';
import { specOf } from '../src/vehicle/specs';
import { Wanted } from '../src/police/Wanted';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { buildCity } from './city';

let city: Awaited<ReturnType<typeof buildCity>>;
const courses = new Map<string, Course>();
beforeAll(async () => {
  city = await buildCity();
  for (const t of TRACKS) courses.set(t.id, new Course(city.net, t, city.parked.cars.map((c) => c.pos)));
}, 60000);

test('每条赛道连续、不断头，环形赛道首尾相接', () => {
  for (const [id, c] of courses) {
    const n = c.x.length;
    let gap = 0; let step = 0;
    for (let i = 1; i < n; i++) { gap = Math.max(gap, Math.hypot(c.x[i] - c.x[i - 1], c.z[i] - c.z[i - 1])); step = Math.max(step, Math.abs(c.y[i] - c.y[i - 1])); }
    expect(gap, id).toBeLessThan(6.6);
    expect(step, id).toBeLessThan(1);
    if (c.closed) expect(Math.hypot(c.x[0] - c.x[n - 1], c.z[0] - c.z[n - 1]), id).toBeLessThan(6.6);
    expect(c.total, id).toBeGreaterThan(1500);
    if (id !== 'beltway') expect(c.bends.length, id).toBeGreaterThan(1);
  }
});
test('赛车线始终在路面以内', () => {
  for (const [id, c] of courses) {
    c.prepare();
    for (let i = 0; i < c.x.length; i++) { expect(c.line[i], `${id} ${i}`).toBeGreaterThanOrEqual(c.el[i]); expect(c.line[i], `${id} ${i}`).toBeLessThanOrEqual(c.er[i]); }
  }
});
test('发车格都在路面上，不压路边停的车', () => {
  for (const [id, c] of courses) for (let k = 0; k < 6; k++) {
    const p = Race.prototype.slot.call({ course: c, runners: { length: 6 } } as never, k);
    expect(city.physics.groundY(p.x, p.y + 2, p.z), `${id} ${k}`).toBeCloseTo(p.y, 0);
    for (const q of city.parked.cars) expect(Math.hypot(q.pos.x - p.x, q.pos.z - p.z), `${id} ${k}`).toBeGreaterThan(2);
  }
});
test('电脑车手能从起点跑到终点，名次不重复', () => {
  const c = courses.get('riverside')!;
  const me = new VehiclePhysics(city.physics, specOf('sport'));
  me.place(0, 300, 0, 0);
  const home: Runner[] = [];
  let count = 0;
  const field = (['sport', 'suv', 'pickup'] as const).map((variant, i) => ({ name: `车手${i}`, variant, color: 0, skill: 0.95 - i * 0.05, rating: 1000 }));
  const race = new Race(city.physics, c, me, field, 3, { count: () => { count++; }, lap() {}, passed() {}, home: (r) => home.push(r), finish() {} }, makeRng(3));
  for (let k = 0; k < 60 * 110 && home.length < 3; k++) { me.place(0, 300, 0, 0); race.pre([]); city.physics.world.step(); race.post(() => false, () => {}); }
  expect(count).toBe(4);
  expect(home.length).toBe(3);
  expect(new Set(race.runners.map((r) => r.place)).size).toBe(4);
  expect(race.me.place).toBe(4);
  for (const r of home) { expect(r.time).toBeGreaterThan(35); expect(r.time).toBeLessThan(105); }
  race.dispose(); me.dispose();
}, 90000);
test('积分：赢了涨、输了跌，赢强手涨得多', () => {
  const five = (rating: number, first: number) => Array.from({ length: 5 }, (_, i) => ({ rating, place: first + i }));
  expect(ratingChange(1000, 1, five(1000, 2))).toBe(28);
  expect(ratingChange(1000, 6, five(1000, 1))).toBe(-28);
  expect(ratingChange(1000, 1, five(1300, 2))).toBeGreaterThan(ratingChange(1000, 1, five(700, 2)));
  expect(skillOf(600)).toBeLessThan(skillOf(1000));
  expect(skillOf(9999)).toBeLessThanOrEqual(1.03);
});
test('八人榜从第八名起逐个解锁', () => {
  expect(EIGHT.length).toBe(8);
  expect(EIGHT.map((_, i) => unlocked(i, []))).toEqual([false, false, false, false, false, false, false, true]);
  expect(standing([])).toBe(9);
  const beat = [EIGHT[7].id, EIGHT[6].id];
  expect(unlocked(5, beat)).toBe(true);
  expect(unlocked(4, beat)).toBe(false);
  expect(standing(beat)).toBe(7);
  expect(EIGHT.every((b) => TRACKS.some((t) => t.id === b.track))).toBe(true);
});
test('比赛时星级封顶、车况有底线', () => {
  const w = new Wanted();
  w.cap = 3;
  w.force(2, { x: 0, y: 0, z: 0 });
  for (let k = 0; k < 40; k++) w.crime('wreckPolice', { x: 0, y: 0, z: 0 }, true);
  for (let k = 0; k < 600; k++) w.update(0.5, true, { x: 0, y: 0, z: 0 }, 30);
  expect(w.stars).toBe(3);
  const car = new VehiclePhysics(city.physics, specOf('sport'));
  car.damage.floor = 14;
  for (let k = 0; k < 30; k++) car.damage.shot(40);
  expect(car.damage.hp).toBe(14);
  car.dispose();
});
