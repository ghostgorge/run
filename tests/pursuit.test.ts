import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildCity, Chase, type City } from './city';
import { GAS, IDLE } from './helpers';

let city: City;
let c: Chase;
beforeAll(async () => { city = await buildCity(); }, 60000);
afterEach(() => c?.dispose());

describe('追捕', () => {
  it('停着不动：警车赶到、围住、抓捕', () => {
    c = new Chase(city, 'sedan', 'c21-c22');
    c.pursuit.begin(2, c.player);
    expect(c.run(45, IDLE, () => c.count.busted > 0)).toBe(true);
    expect(c.pursuit.units.filter((u) => u.dist < 14).length).toBeGreaterThan(0);
    expect(c.pursuit.isBusted).toBe(true);
  });
  it.each([['sedan', 'c11-c21', 20, 2], ['suv', 'e2-m1', 14, 2], ['pickup', 'v1-v2', 14, 1], ['sport', 'highway', 40, 3]] as const)('%s 在 %s 逃跑：警车跟得上，不落水、不出错', (car, road, speed, stars) => {
    let seen = 0;
    let n = 0;
    let water = 0;
    // 两局取平均，免得被一局的车流位置左右
    for (const seed of [7, 8]) {
      c = new Chase(city, car, road, 0.5, 1, 24, seed);
      c.botSpeed = speed;
      c.pursuit.begin(stars, c.player);
      c.run(45, null, () => {
        n++;
        if (c.pursuit.seen) seen++;
        for (const u of c.pursuit.units) { if (u.car.pos.y < -0.4 && u.role === 'chase') water++; if (!Number.isFinite(u.car.pos.x + u.car.vel.x)) throw new Error('数值异常'); }
        return c.count.busted > 0;
      });
      if (seed === 7) c.dispose();
    }
    expect(seen / n).toBeGreaterThan(0.45);
    expect(water).toBeLessThan(60);
  }, 30000);
  it('高速上警车只派到同向车道，而且不会自己打转', () => {
    let spins = 0;
    let wrong = 0;
    let units = 0;
    for (const seed of [10, 18]) {
      c = new Chase(city, 'sport', 'highway', 0.5, 1, 24, seed);
      c.botSpeed = 40;
      c.pursuit.begin(3, c.player);
      const known = new Set<number>();
      c.run(30, null, () => {
        for (const u of c.pursuit.units) {
          const v = u.car.vel.length();
          if (!known.has(u.id)) {
            known.add(u.id);
            units++;
            const lane = c.pursuit.graph.locate(u.car.pos.x, u.car.pos.z, u.car.pos.y);
            const mine = c.pursuit.graph.locate(c.player.pos.x, c.player.pos.z, c.player.pos.y, Math.atan2(c.player.fwd.x, c.player.fwd.z));
            if (c.time > 5 && u.role === 'chase' && lane && mine && lane.link.road === mine.link.road && lane.link.dir !== mine.link.dir) wrong++;
          }
          if (u.role === 'chase' && v > 12 && u.car.vel.dot(u.car.fwd) / v < 0) spins += 1 / 60;
        }
        return c.count.busted > 0;
      });
      if (seed === 10) c.dispose();
    }
    expect(units).toBeGreaterThan(5);
    expect(wrong).toBe(0);
    expect(spins).toBeLessThan(4);
  }, 30000);
  it('默认的 2 星开局，每一局都会真正遇上警车', () => {
    for (const seed of [2, 5, 9]) {
      c = new Chase(city, 'sport', 'c21-c22', 0.5, 1, 24, seed);
      c.botSpeed = 32;
      c.pursuit.begin(2, c.player);
      expect(c.run(26, null, () => c.pursuit.seen)).toBe(true);
      if (seed !== 9) c.dispose();
    }
  }, 30000);
  it('甩开以后先搜索再消星，警车撤走', () => {
    c = new Chase(city, 'sport', 'c21-c22');
    c.pursuit.begin(2, c.player);
    c.run(14, null);
    expect(c.pursuit.units.length).toBeGreaterThan(0);
    // 直接挪到地图另一头，相当于彻底甩开
    c.player.place(560, city.physics.groundY(560, 60, 512)! + 0.05, 512, 0);
    expect(c.run(60, IDLE, () => c.count.escaped > 0)).toBe(true);
    expect(c.count.lost).toBeGreaterThan(0);
    expect(c.pursuit.wanted.stars).toBe(0);
    expect(c.pursuit.units.every((u) => u.role === 'leave' || u.role === 'dead')).toBe(true);
    c.run(25, IDLE);
    expect(c.pursuit.units.length).toBe(0);
  });
  it.each(['check', 'spikes', 'wall', 'fortress'] as const)('%s 会设在前方视线外，玩家越过后警车继续追', (kind) => {
    c = new Chase(city, 'pickup', 'highway', 0.12, 1, 8);
    c.pursuit.allowBlocks = false;
    c.pursuit.begin(5, c.player);
    c.botSpeed = 34;
    c.run(5, null);
    let ok = false;
    for (let d = 160; d < 420 && !ok; d += 20) ok = c.pursuit.blockade(c.player, kind, d);
    expect(ok).toBe(true);
    const b = c.pursuit.blocks[0];
    expect(b.center.distanceTo(c.player.pos)).toBeGreaterThan(110);
    const guards = [...b.units];
    expect(guards.length).toBeGreaterThan(0);
    const homes = guards.map((u) => u.car.pos.clone());
    c.run(1, null);
    guards.forEach((u, i) => { expect(u.car.pos.distanceTo(homes[i])).toBeLessThan(0.6); expect(u.car.up.y).toBeGreaterThan(0.95); });
    // 放到路障后面
    const past = b.center.clone().add(new Vector3(Math.sin(b.plan.center.yaw) * 25, 0.4, Math.cos(b.plan.center.yaw) * 25));
    c.player.place(past.x, past.y, past.z, b.plan.center.yaw);
    c.run(5, GAS);
    expect(b.passed).toBe(true);
    expect(guards.some((u) => u.role === 'chase')).toBe(true);
  });
  it('主动撞警车会加重罪行，警车撞坏后退出追捕', () => {
    c = new Chase(city, 'pickup', 'r2-r3', 0.5, 1, 0);
    c.pursuit.allowBlocks = false;
    c.pursuit.begin(1, c.player);
    c.run(12, IDLE, () => c.pursuit.units.some((u) => u.dist < 30));
    const u = c.pursuit.units.sort((a, b) => a.dist - b.dist)[0];
    const heat = c.pursuit.wanted.heat;
    // 都摆在路中间，免得隔着花坛撞
    const at = c.player.pos.clone();
    const dir = c.player.fwd.clone().setY(0).normalize();
    const yaw = Math.atan2(dir.x, dir.z);
    for (let k = 0; k < 6 && u.role !== 'dead'; k++) {
      u.car.place(at.x + dir.x * 9, at.y + 0.1, at.z + dir.z * 9, yaw + Math.PI / 2);
      c.player.place(at.x, at.y + 0.1, at.z, yaw);
      c.player.launch(26);
      c.run(0.9, GAS);
    }
    expect(c.pursuit.wanted.heat).toBeGreaterThan(heat + 0.3);
    expect(u.role).toBe('dead');
    expect(c.pursuit.wanted.stats.wrecked).toBeGreaterThan(0);
  });
  it('没犯事时没人追；当着巡逻车连续撞车会被盯上', () => {
    c = new Chase(city, 'sedan', 'c10-c11');
    c.botSpeed = 12;
    c.run(20, null);
    expect(c.pursuit.wanted.stars).toBe(0);
    expect(c.pursuit.units.length).toBe(0);
    // 找一辆巡逻车，在它旁边撞车
    const cop = c.traffic.cars.find((q) => q.variant === 'patrol' && q.mode === 'drive');
    expect(cop).toBeTruthy();
    c.player.place(cop!.nowPos.x + 5, cop!.nowPos.y + 0.1, cop!.nowPos.z + 5, 0);
    c.pursuit.crime('hitCar', c.player);
    expect(c.pursuit.wanted.stars).toBe(1);
    expect(c.pursuit.wanted.state).toBe('chase');
    // 这辆巡逻车就地加入追捕
    expect(c.pursuit.units.length).toBeGreaterThan(0);
  });
});
