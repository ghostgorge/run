import { beforeAll, describe, expect, it } from 'vitest';
import { Scene } from 'three';
import { Path } from '../src/ai/Driver';
import type { Game } from '../src/game/Game';
import { Harbor } from '../src/game/Harbor';
import { Jobs } from '../src/game/Jobs';
import { inShop, SprayBooth, stock } from '../src/game/SprayBooth';
import { byRoad } from '../src/jobs/guide';
import { GIVERS, nextJob } from '../src/jobs/list';
import { save } from '../src/race/store';
import { specOf, VEHICLES } from '../src/vehicle/specs';
import { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { SHOP, shopPoint } from '../src/world/sprayShops';
import { buildCity, Chase, type City } from './city';
import { Scenario } from './street';

let city: City;
beforeAll(async () => { city = await buildCity(); }, 60000);

/** 在街头戏的假游戏上补齐委托要用的东西 */
function open(vehicle: Parameters<typeof specOf>[0] = 'sedan') {
  const s = new Scenario(city, 'r2-r3', 0.5, 0, 7, vehicle);
  const g = s.g as unknown as Record<string, unknown> & Game;
  const harbor = new Harbor(city.physics, s.rides, new Scene());
  const world = Object.assign(g.world as object, { shops: city.shops, feet: city.feet, props: city.props, colliders: { cyls: city.trees }, parked: city.spots });
  Object.assign(g, {
    harbor, world, street: s.street, racing: { race: null }, cut: (f: () => void) => f(), settled() {}, describe: () => '一辆车', placeAt() {},
    input: { ...(g.input as object), steer: 0, throttle: 0, brake: 0, handbrake: false },
    own: () => { const r = s.rides.make(specOf('sedan'), 0x123456); const { x, y, z } = s.car.pos; r.car.place(x, y, z, 0); g.setRide(r); },
  });
  g.traffic.clearAround ??= () => undefined;
  Object.defineProperty(g, 'ride', { get: () => (s as unknown as { ride: unknown }).ride, configurable: true });
  const booth = new SprayBooth(g);
  Object.assign(g, { booth });
  const jobs = new Jobs(g);
  Object.assign(g, { jobs });
  const step = (sec: number) => { for (let i = 0; i < sec * 60; i++) { harbor.pre(); s.step(); harbor.post(); jobs.step(); } };
  const go = (q: { x: number; y: number; z: number }, yaw = 0) => { s.car.place(q.x, q.y + 0.05, q.z, yaw); };
  const start = (giver: number, n: number) => { save.jobs = { [GIVERS[giver].id]: n }; save.cash = 0; jobs.accept(jobs.posts[giver]); return jobs.mission!; };
  const calm = () => { s.pursuit.reset(); };
  const end = () => { jobs.forget(); harbor.clear(); s.dispose(); };
  return { s, g, harbor, booth, jobs, step, go, start, calm, end };
}

describe('委托的地点', () => {
  it('委托人站在路边，每一处都有路可到，车停得下', () => {
    const t = open();
    for (const p of t.jobs.posts) {
      expect(Math.hypot(p.at.spot.x - p.giver.at[0], p.at.spot.z - p.giver.at[1]), p.giver.id).toBeLessThan(p.giver.dock === undefined ? 45 : 60);
      expect(Math.hypot(p.at.spot.x - p.at.stop.x, p.at.spot.z - p.at.stop.z), p.giver.id).toBeLessThan(9);
      for (let n = 0; n < 3; n++) {
        const m = t.start(t.jobs.posts.indexOf(p), n);
        expect(m.state).toBe('run');
        const k = m as unknown as Record<string, { stop?: { x: number; y: number; z: number }; wall?: unknown }>;
        const stops = [...((k.stops as unknown as { stop: { x: number; y: number; z: number } }[]) ?? []).map((q) => q.stop), k.from?.stop, k.to?.stop].filter((q) => !!q);
        for (const q of stops) {
          const line = byRoad(city.graph, p.at.stop, q!);
          expect(line.x.length, `${m.job.id} 没有路线`).toBeGreaterThan(4);
          expect(Math.min(...city.spots.map((k) => Math.hypot(k.x - q!.x, k.z - q!.z))), `${m.job.id} 停在别人车位上`).toBeGreaterThan(6.9);
          expect(line.length / Math.hypot(q!.x - p.at.stop.x, q!.z - p.at.stop.z), m.job.id).toBeLessThan(3.2);
          expect(Math.abs((city.physics.groundY(q!.x, q!.y + 1.5, q!.z) ?? -99) - q!.y), m.job.id).toBeLessThan(0.3);
        }
        if (m.job.kind === 'pickup') expect(k.from.wall, m.job.id).toBeTruthy();
        // 箱子漂在开阔的水面上，不贴着桥墩和岸
        for (const q of (k.loose as unknown as { x: number; z: number }[]) ?? []) for (let i = 0; i < 12; i++) {
          const dx = Math.sin(i * Math.PI / 6) * 6; const dz = Math.cos(i * Math.PI / 6) * 6;
          expect(city.physics.between(q.x, 0.5, q.z, q.x + dx, 0.5, q.z + dz), `${m.job.id} 的箱子 ${Math.round(q.x)},${Math.round(q.z)} 太靠边`).toBeNull();
        }
        t.jobs.quit();
      }
    }
    t.end();
  }, 60000);

  it('机器人照着路线开，能在时限内送到', () => {
    const t = open();
    for (const n of [0, 1, 2]) {
      const m = t.start(0, n) as unknown as { stops: { stop: { x: number; y: number; z: number } }[]; left: number; job: { pace: number } };
      const from = t.jobs.posts[0].at.stop;
      const c = new Chase(city, 'sedan', 'c42-c43', 0.5, 1, 0);
      c.player.place(from.x, from.y + 0.05, from.z, from.yaw);
      let a = from as { x: number; y: number; z: number }; let budget = 0;
      for (const { stop } of m.stops) {
        const yaw = Math.atan2(c.player.fwd.x, c.player.fwd.z);
        const goals = [] as Parameters<typeof city.graph.route>[1];
        city.graph.locate(stop.x, stop.z, stop.y, undefined, goals);
        const spot = city.graph.locate(c.player.pos.x, c.player.pos.z, c.player.pos.y, yaw)!;
        const r = city.graph.route([{ spot, extra: 0 }], goals.filter((q) => q.dist < 14))!;
        c.bot.follow(Path.fromLinks(r.links, r.from, r.to, 10, 24, 4000)!);
        budget += byRoad(city.graph, a, stop).length / m.job.pace + 14;
        let ok = false;
        for (let k = 0; k < 150 * 60 && !ok; k++) { c.bot.onPath(24); c.step(c.bot.input); ok = Math.hypot(c.player.pos.x - stop.x, c.player.pos.z - stop.z) < 14; }
        expect(ok, `第 ${n + 1} 单没开到`).toBe(true);
        a = stop;
      }
      expect(c.time, `第 ${n + 1} 单`).toBeLessThan(budget * 0.8);
      c.dispose(); t.jobs.quit();
    }
    t.end();
  }, 90000);
});

describe('四种委托', () => {
  it('送货：送到给钱，撞碎了少给，超时算失败', () => {
    const t = open();
    let m = t.start(0, 0);
    t.go(m.goals[0]); t.step(0.6);
    expect(m.state).toBe('done');
    expect(save.cash).toBe(900);
    expect(save.jobs.mara).toBe(1);
    m = t.start(0, 2);
    t.step(0.5);
    t.s.car.impact = 9; m.tick(1 / 60);
    expect(m.bar!.v).toBeLessThan(0.8);
    t.s.car.impact = 0;
    t.go(m.goals[0]); t.step(0.6); expect(m.count).toEqual([1, 2]);
    t.go(m.goals[0]); t.step(0.6);
    expect(m.state).toBe('done');
    expect(save.cash).toBeGreaterThan(1300); expect(save.cash).toBeLessThan(3400);
    m = t.start(0, 0); m.left = 0.2; t.step(0.5);
    expect(m.state).toBe('failed');
    expect(t.jobs.active).toBe(false);
    t.end();
  }, 30000);

  it('偷车：上车就有警察，甩掉才收；要喷漆的先去喷漆', () => {
    const t = open();
    const m = t.start(1, 1);
    const target = t.s.rides.left.find((r) => t.jobs.owns(r))!;
    expect(target.car.spec.id).toBe('sport');
    const { pos, left } = target.car;
    t.go({ x: pos.x + left.x * 14, y: pos.y, z: pos.z + left.z * 14 }); t.step(0.2);
    expect(m.goals.length).toBe(1);
    t.g.setRide(t.s.rides.take(target)); t.step(0.2);
    expect(t.s.pursuit.wanted.stars).toBe(3);
    expect(m.treat).toBe(true);
    // 开进喷漆店
    const shop = city.shops[0]; const q = shopPoint(shop, SHOP.door, -0.5);
    t.s.pursuit.reset(); t.s.pursuit.wanted.force(3, t.s.car.pos);
    t.go({ ...q, y: shop.y }, shop.yaw + Math.PI); t.step(0.4); t.booth.step();
    expect(t.booth.open).toBeTruthy();
    t.booth.pick(3); const color = t.booth.open!.colors[t.booth.open!.i];
    t.booth.pay();
    expect(target.color).toBe(color);
    expect(save.cash).toBe(0);
    expect(t.s.pursuit.known).toBe(false);
    expect(m.treat).toBe(false);
    t.step(0.2); expect(m.goals.length).toBe(0);
    t.calm(); t.step(0.1);
    t.go(m.goals[0]); t.step(0.5);
    expect(m.state).toBe('done');
    expect(save.cash).toBe(2600);
    expect(t.s.car.spec.id).toBe('sedan');
    expect(t.s.rides.left.includes(target)).toBe(false);
    t.end();
  }, 30000);

  it('接人：等人上车才响警报，带着警察不能交人；车被毁就失败', () => {
    const t = open();
    let m = t.start(2, 0);
    t.go(m.goals[0], (m as unknown as { from: { stop: { yaw: number } } }).from.stop.yaw); t.step(0.6);
    expect(t.jobs.crew.list.length).toBe(2);
    expect(t.s.pursuit.wanted.stars).toBe(0);
    t.step(7);
    expect(t.jobs.crew.aboard).toBe(true);
    expect(t.s.pursuit.wanted.stars).toBe(3);
    t.calm(); t.step(0.1);
    t.go(m.goals[0]); t.step(0.5);
    expect(m.state).toBe('done');
    expect(save.cash).toBe(1800);
    t.step(12); expect(t.jobs.crew.list.length).toBe(0);
    m = t.start(2, 0);
    t.go(m.goals[0], (m as unknown as { from: { stop: { yaw: number } } }).from.stop.yaw); t.step(8);
    t.s.car.damage.dead = true; t.step(0.1);
    expect(m.state).toBe('failed');
    t.end();
  }, 40000);

  it('跑船：捞齐箱子，中途被盯上，没人看见才能靠岸', () => {
    const t = open();
    const m = t.start(3, 0);
    t.step(0.1);
    const boat = t.harbor.ready(1);
    expect(t.jobs.owns(boat)).toBe(true);
    t.g.setRide(t.harbor.take(boat)); t.step(0.1);
    for (let i = 0; i < 3; i++) { expect(m.count).toEqual([i, 3]); t.go({ ...m.goals[0], y: 0 }); t.step(0.1); }
    expect(t.s.pursuit.wanted.stars).toBe(2);
    t.calm(); t.step(0.05);
    t.go({ ...m.goals[0], y: 0 }); t.step(0.1);
    expect(m.state).toBe('done');
    expect(save.cash).toBe(1500);
    t.end();
  }, 30000);

  it('三单做完轮着重复，报酬打折', () => {
    const g = GIVERS[0];
    expect(nextJob(g, 0).job.id).toBe('soup'); expect(nextJob(g, 2).job.id).toBe('glass');
    expect(nextJob(g, 3)).toMatchObject({ job: { id: 'soup' }, n: 1, pay: 540 });
  });
});

describe('喷漆店', () => {
  it('五家店都能从街上直接开进去、停得下、倒得出来', () => {
    expect(city.shops.length).toBe(5);
    for (const id of ['sedan', 'pickup', 'hyper'] as const) for (const shop of city.shops) {
      const car = new VehiclePhysics(city.physics, specOf(id));
      const p = shopPoint(shop, SHOP.door, SHOP.d / 2 + shop.apron + 6);
      const y = city.physics.groundY(p.x, shop.y + 2, p.z)!;
      car.place(p.x, y + 0.05, p.z, shop.yaw + Math.PI);
      let worst = 0;
      const run = (sec: number, f: () => Parameters<typeof car.pre>[0], until?: () => boolean) => { for (let i = 0; i < sec * 60; i++) { car.pre(f()); city.physics.world.step(); car.post(); worst = Math.max(worst, i > 20 ? car.impact : 0); if (until?.()) return true; } return false; };
      const b = () => (car.pos.x - shop.x) * Math.sin(shop.yaw) + (car.pos.z - shop.z) * Math.cos(shop.yaw);
      expect(run(9, () => ({ throttle: car.vel.length() < 5 ? 0.6 : 0, brake: 0, steer: 0, handbrake: false }), () => b() < 1.8), `${id} 开不进去`).toBe(true);
      run(1.6, () => ({ throttle: 0, brake: car.vel.length() > 0.4 ? 1 : 0, steer: 0, handbrake: car.vel.length() < 0.6 }));
      expect(inShop(city.shops, car), id).toBe(shop);
      expect(worst, id).toBeLessThan(2.5);
      expect(run(9, () => ({ throttle: 0, brake: 0.7, steer: 0, handbrake: false }), () => b() > SHOP.d / 2 + 3), `${id} 倒不出来`).toBe(true);
      car.dispose();
    }
  }, 60000);
  it('颜色都分得清，警察盯着时不接，没喷就变回原色', () => {
    for (const v of VEHICLES) { const l = stock(v); expect(l.length).toBeGreaterThan(8); expect(new Set(l).size).toBe(l.length); }
    const t = open(); save.cash = 500;
    const shop = city.shops[1]; const q = shopPoint(shop, SHOP.door, -0.5);
    const was = t.g.ride.color;
    t.go({ ...q, y: shop.y }, shop.yaw + Math.PI); t.step(0.4); t.booth.step();
    expect(t.booth.open).toBeTruthy();
    expect(t.booth.brake).toBeTruthy();
    t.booth.shut();
    expect(t.g.ride.color).toBe(was);
    expect(save.cash).toBe(500);
    t.end();
  }, 20000);
});
