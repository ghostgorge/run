import { beforeEach, describe, expect, it } from 'vitest';
import { buy, earn, escapeCash, prize, save, START_CASH } from '../src/race/store';
import { VEHICLES } from '../src/vehicle/specs';
import { type Kit, LEVELS, PARTS, price, tuned } from '../src/vehicle/tuning';
import { flat, GAS, IDLE, run, spawn } from './helpers';

const FULL: Kit = Object.fromEntries(PARTS.map((p) => [p.id, LEVELS]));

/** 满级改装也得开得住：更快、更稳、刹得更短 */
describe.each(VEHICLES.map((v) => [v.name, v] as const))('满级 %s', (_n, stock) => {
  it('起步更快，极速达标，直线不跑偏', async () => {
    const spec = tuned(stock, FULL);
    const p = await flat(); const q = await flat();
    const a = spawn(p, spec); const b = spawn(q, stock);
    run(p, a, 1, IDLE); run(q, b, 1, IDLE);
    run(p, a, 9, GAS); run(q, b, 9, GAS);
    expect(a.pos.z).toBeGreaterThan(b.pos.z * 1.03);
    let best = 0;
    run(p, a, 33, GAS, () => { best = Math.max(best, a.kmh); });
    expect(best).toBeGreaterThan(spec.topSpeed * 0.94);
    expect(best).toBeLessThan(spec.topSpeed * 1.06);
    expect(Math.abs(a.pos.x)).toBeLessThan(0.5);
  });
  it('高速变向不翻车，刹得比原厂短', async () => {
    const dist: number[] = [];
    for (const spec of [tuned(stock, FULL), stock]) {
      const p = await flat();
      const c = spawn(p, spec);
      run(p, c, 1, IDLE);
      expect(Math.abs(c.pos.y)).toBeLessThan(0.03);
      run(p, c, 40, GAS, () => c.kmh >= 130);
      let up = 1;
      run(p, c, 5, (t) => ({ ...IDLE, throttle: 0.5, steer: t < 0.6 ? 1 : t < 1.2 ? -1 : t < 1.8 ? 1 : 0 }), () => { up = Math.min(up, c.up.y); });
      expect(up).toBeGreaterThan(0.9);
      expect(Math.abs(c.sideslip)).toBeLessThan(0.05);
      run(p, c, 20, { ...IDLE, brake: 0.3 }, () => c.kmh < 100);
      run(p, c, 30, GAS, () => c.kmh >= 100);
      const at = c.pos.clone();
      run(p, c, 8, { ...IDLE, brake: 1 }, () => c.speed < 0.5);
      dist.push(c.pos.distanceTo(at));
    }
    expect(dist[0]).toBeLessThan(dist[1]);
  });
});

describe('奖金与买零件', () => {
  beforeEach(() => { save.cash = START_CASH; save.kits = {}; });
  it('钱够才能买，买到满级为止', () => {
    expect(buy('sport', 'engine')).toBe(true);
    expect(save.cash).toBe(START_CASH - PARTS[0].cost[0]);
    expect(buy('sport', 'engine')).toBe(false);
    earn(100000);
    expect(buy('sport', 'engine')).toBe(true);
    expect(buy('sport', 'engine')).toBe(true);
    const left = save.cash;
    expect(buy('sport', 'engine')).toBe(false);
    expect(save.cash).toBe(left);
    expect(price(save.kits.sport, PARTS[0])).toBeNull();
    // 只装在这一辆车上
    expect(save.kits.hyper).toBeUndefined();
  });
  it('名次越好、星级越高，奖金越多', () => {
    const byPlace = [1, 2, 3, 4, 5, 6].map((n) => prize(n, 6, 8));
    for (let i = 1; i < 6; i++) expect(byPlace[i]).toBeLessThan(byPlace[i - 1]);
    expect(prize(1, 2, 8, true, true)).toBeGreaterThan(prize(1, 2, 8, true));
    expect(escapeCash(0, 5000)).toBe(0);
    for (let s = 2; s <= 5; s++) expect(escapeCash(s, 5000)).toBeGreaterThan(escapeCash(s - 1, 5000));
  });
  it('改装不改原厂数据，对手仍按原厂比', () => {
    const v = VEHICLES[0]; const before = JSON.stringify(v);
    const t = tuned(v, { engine: 3, rim: 'mesh', wing: 'track' });
    expect(t.stock).toBe(v);
    expect(t.topSpeed).toBeGreaterThan(v.topSpeed);
    expect(JSON.stringify(v)).toBe(before);
    expect(tuned(v)).toBe(v);
    // 坏存档里的等级不会超出范围
    expect(tuned(v, { engine: 99 }).topSpeed).toBe(tuned(v, { engine: LEVELS }).topSpeed);
  });
});
