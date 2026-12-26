import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { AIR_STARS, AirUnit, canopyIndex } from '../src/air/AirUnit';
import { Chopper } from '../src/air/Chopper';
import { makeRng } from '../src/core/math';
import type { Suspect } from '../src/police/suspect';
import { Wanted } from '../src/police/Wanted';
import { buildCity, Chase, type City } from './city';
import { IDLE } from './helpers';

let city: City;
let c: Chase | null = null;
beforeAll(async () => { city = await buildCity(); }, 60000);
afterEach(() => { c?.dispose(); c = null; });

/** 一个可以随意摆放的目标 */
function suspect(x: number, z: number, o: Partial<Suspect> = {}) {
  const y = city.physics.groundY(x, 60, z)!;
  return { pos: new Vector3(x, y, z), vel: new Vector3(), fwd: new Vector3(0, 0, 1), grounded: 4, throttle: 0, spec: { length: 4.5, width: 1.9 }, ...o } as Suspect & { pos: Vector3; vel: Vector3 };
}
function air(says: string[] = [], shots: Vector3[] = []) {
  const a = new AirUnit(city.physics, makeRng(4), { say: (t) => says.push(t), fire: (_f, d) => shots.push(d) });
  a.canopies = canopyIndex(city.crowns);
  return a;
}
/** 只跑直升机，警察知道玩家在哪 */
function fly(a: AirUnit, w: Wanted, p: Suspect, seconds: number, each?: () => boolean | void, seen = () => a.sees) {
  for (let i = 0; i < seconds * 60; i++) {
    a.step(1 / 60, p, w, '测试路');
    if (i % 6 === 0) { a.sense(p, true, w, 0.1); w.update(0.1, seen(), p.pos, p.vel.length()); }
    if (each?.()) return true;
  }
  return false;
}
const FIELD = [560, 512] as const;

describe('警用直升机', () => {
  it(`${AIR_STARS} 星以下不出动，到星级后从视线外飞来并跟上目标`, () => {
    const a = air();
    const w = new Wanted();
    const p = suspect(...FIELD);
    w.force(AIR_STARS - 1, p.pos);
    fly(a, w, p, 15, undefined, () => true);
    expect(a.out).toBe(false);
    w.force(AIR_STARS, p.pos);
    let first = 0;
    expect(fly(a, w, p, 30, () => { if (a.out && !first) first = a.body.pos.distanceTo(p.pos); return a.state === 'track' && a.sees; }, () => true)).toBe(true);
    expect(first).toBeGreaterThan(300);
    fly(a, w, p, 12);
    expect(Math.hypot(a.body.pos.x - p.pos.x, a.body.pos.z - p.pos.z)).toBeLessThan(95);
    expect(a.body.pos.y - p.pos.y).toBeGreaterThan(25);
  });
  it('在城里盘旋不会撞楼、钻地', () => {
    const q = (c = new Chase(city, 'sedan', 'c21-c22', 0.5, 1, 6));
    q.pursuit.allowBlocks = false;
    q.botSpeed = 24;
    q.pursuit.begin(4, q.player);
    let low = 0;
    let n = 0;
    q.run(45, null, () => {
      const { air: a } = q.pursuit;
      if (a.state !== 'track') return;
      n++;
      const roof = a.body.roof(a.body.pos.x, a.body.pos.z);
      if (a.body.pos.y < roof + 1) low++;
      if (!Number.isFinite(a.body.pos.x + a.body.vel.y)) throw new Error('数值异常');
    });
    expect(n).toBeGreaterThan(600);
    expect(low / n).toBeLessThan(0.01);
  }, 40000);
  it('桥面、树冠能挡住空中的视线', () => {
    const a = air();
    const w = new Wanted();
    const open = suspect(...FIELD);
    w.force(3, open.pos);
    const look = (p: Suspect) => {
      // 分别从四面看，被挡住的比例
      let hid = 0;
      for (let i = 0; i < 8; i++) {
        a.state = 'track';
        a.body.pos.set(p.pos.x + Math.sin(i * 0.785) * 40, p.pos.y + 46, p.pos.z + Math.cos(i * 0.785) * 40);
        a.sense(p, true, w, 0.1);
        if (!a.sees) hid++;
      }
      return hid / 8;
    };
    expect(look(open)).toBe(0);
    // 树冠盖得最严的一处
    const near = canopyIndex(city.crowns);
    let best = city.crowns[0];
    let top = 0;
    for (const t of city.crowns) { const k = near(t.x, t.z).reduce((n, q) => n + (Math.hypot(q.x - t.x, q.z - t.z) < 7 ? q.r * q.r : 0), 0); if (k > top) { top = k; best = t; } }
    const wood = suspect(best.x + 0.8, best.z);
    wood.pos.y = city.physics.groundY(best.x + 0.8, best.y, best.z) ?? wood.pos.y;
    expect(look({ ...wood, onFoot: true } as Suspect)).toBeGreaterThan(0.55);
    // 同一处开快车就藏不住
    wood.vel.set(18, 0, 0);
    expect(look(wood)).toBeLessThan(0.5);
  });
  it('跟丢以后用探照灯搜索；躲着不动比站在开阔地难被发现；油量用完会返航', () => {
    const says: string[] = [];
    const a = air(says);
    const w = new Wanted();
    const p = suspect(...FIELD, { onFoot: true, exposure: 0.4 });
    w.force(3, p.pos);
    fly(a, w, p, 22, undefined, () => true);
    expect(a.state).toBe('track');
    w.state = 'search';
    expect(fly(a, w, p, 1.5, () => a.state === 'search', () => false)).toBe(true);
    expect(says.some((s) => s.includes('探照灯'))).toBe(true);
    // 灯会扫过搜索圈里很多地方
    const spots = new Set<string>();
    fly(a, w, suspect(900, 512), 14, () => { spots.add(`${Math.round(a.spot.x / 12)},${Math.round(a.spot.z / 12)}`); }, () => false);
    expect(spots.size).toBeGreaterThan(12);
    w.force(3, p.pos);
    a.fuel = 1;
    fly(a, w, p, 2, undefined, () => true);
    expect(a.state).toBe('home');
    expect(says.some((s) => s.includes('返航'))).toBe(true);
  });
  it('五星时先瞄准再开枪，中弹过多会撤走，消星后离开', () => {
    const says: string[] = [];
    const shots: Vector3[] = [];
    const a = air(says, shots);
    const w = new Wanted();
    const p = suspect(...FIELD, { onFoot: true });
    w.force(4, p.pos);
    fly(a, w, p, 24, undefined, () => true);
    expect(shots.length).toBe(0);
    w.force(5, p.pos);
    let warned = 0;
    fly(a, w, p, 12, () => { if (a.aim > 0 && !shots.length) warned++; }, () => true);
    expect(shots.length).toBeGreaterThan(0);
    expect(warned / 60).toBeGreaterThan(1.5);
    let hits = 0;
    while (!a.hit(26) && hits < 50) hits++;
    expect(hits).toBeGreaterThan(5);
    expect(hits).toBeLessThan(15);
    expect(a.state).toBe('hurt');
    expect(fly(a, w, p, 30, () => !a.out, () => true)).toBe(true);
  });
  it('只有直升机看见时，警方也不会跟丢；换车时有它盯着就瞒不住', () => {
    const q = (c = new Chase(city, 'sedan', 'v1-v2', 0.5, 1, 0));
    q.pursuit.allowBlocks = false;
    q.pursuit.air.canopies = canopyIndex(city.crowns);
    q.pursuit.begin(3, q.player);
    expect(q.run(40, IDLE, () => q.pursuit.air.sees)).toBe(true);
    // 地面警车全部挪走
    for (const u of q.pursuit.units) u.car.place(-800, 60, -300, 0);
    q.run(0.3, IDLE);
    expect(q.pursuit.units.some((u) => u.sees)).toBe(false);
    expect(q.pursuit.seen).toBe(true);
    q.pursuit.swapped(q.player);
    expect(q.pursuit.known).toBe(true);
  }, 30000);
  it('飞行：能追上高速行驶的目标，姿态变化平稳', () => {
    const b = new Chopper(city.physics, 86, 18);
    b.place(260, 70, 320, 0);
    const goal = new Vector3(260, 60, 512);
    const vel = new Vector3(55, 0, 0);
    let jerk = 0;
    const was = new Vector3();
    for (let i = 0; i < 60 * 10; i++) {
      goal.x += vel.x / 60;
      if (goal.x > 800) break;
      was.copy(b.vel);
      b.step(1 / 60, goal, vel, goal);
      jerk = Math.max(jerk, was.distanceTo(b.vel) * 60);
    }
    expect(Math.hypot(b.pos.x - goal.x, b.pos.z - goal.z)).toBeLessThan(30);
    expect(jerk).toBeLessThan(35);
  });
});
