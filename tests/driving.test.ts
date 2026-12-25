import { describe, expect, it } from 'vitest';
import { VEHICLES } from '../src/vehicle/specs';
import { flat, GAS, IDLE, run, spawn } from './helpers';

/** 手感的量化底线：调参后跑一遍，避免某辆车变得开不了 */
describe.each(VEHICLES.map((v) => [v.name, v] as const))('%s', (_n, spec) => {
  it('静止时停得住，车身高度正确', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 3, IDLE);
    expect(Math.abs(c.pos.y)).toBeLessThan(0.02);
    expect(Math.hypot(c.pos.x, c.pos.z)).toBeLessThan(0.05);
    expect(c.grounded).toBe(4);
  });

  it('能跑到标称极速附近，直线不跑偏', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 1, IDLE);
    let best = 0;
    run(p, c, 42, GAS, () => { best = Math.max(best, c.kmh); });
    expect(best).toBeGreaterThan(spec.topSpeed * 0.94);
    expect(best).toBeLessThan(spec.topSpeed * 1.06);
    expect(Math.abs(c.pos.x)).toBeLessThan(0.5);
  });

  it('从 100 km/h 刹停不超过 35 米', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 1, IDLE);
    run(p, c, 30, GAS, () => c.kmh >= 100);
    const z = c.pos.z;
    run(p, c, 8, { ...IDLE, brake: 1 }, () => c.speed < 0.5);
    expect(c.pos.z - z).toBeLessThan(35);
  });

  it('高速连续变向后能自行稳定，不翻车', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 1, IDLE);
    run(p, c, 40, GAS, () => c.kmh >= 140);
    let up = 1;
    run(p, c, 5, (t) => ({ ...IDLE, throttle: 0.5, steer: t < 0.6 ? 1 : t < 1.2 ? -1 : t < 1.8 ? 1 : 0 }), () => { up = Math.min(up, c.up.y); });
    expect(up).toBeGreaterThan(0.9);
    expect(Math.abs(c.sideslip)).toBeLessThan(0.05);
  });

  it('手刹加满舵可以甩尾掉头', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 1, IDLE);
    run(p, c, 40, GAS, () => c.kmh >= 80);
    let max = 0;
    run(p, c, 3, { ...IDLE, steer: 1, handbrake: true }, () => { max = Math.max(max, Math.abs(c.sideslip)); });
    expect(max).toBeGreaterThan(0.6);
    expect(c.up.y).toBeGreaterThan(0.95);
  });

  it('按住刹车会倒车', async () => {
    const p = await flat();
    const c = spawn(p, spec);
    run(p, c, 3, { ...IDLE, brake: 1 });
    expect(c.speed).toBeLessThan(-3);
  });
});
