import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { GROUPS, RAPIER } from '../src/core/physics';
import { BAY_L, FIX_TIME, RepairBays } from '../src/game/RepairBays';
import { BROKEN, Damage, Dents } from '../src/vehicle/damage';
import { VEHICLES } from '../src/vehicle/specs';
import type { VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import { flat, IDLE, run, spawn } from './helpers';

const spec = (id: string) => VEHICLES.find((v) => v.id === id)!;
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

describe('凹陷', () => {
  it('撞在左前角，左前凹得最深，左大灯先碎', () => {
    const d = new Dents();
    const s = spec('sedan');
    d.hit(s, v(0.8, 0.5, 2.3), v(0, 0, -1), 16);
    expect(d.corner.x).toBeGreaterThan(BROKEN);
    expect(d.corner.x).toBeGreaterThan(d.corner.y * 2);
    expect(d.lamp(0)).toBe(false);
    expect(d.lamp(1)).toBe(true);
    expect(d.corner.z + d.corner.w).toBe(0);
  });
  it('轻轻蹭一下没有痕迹，反复撞也不会超过上限', () => {
    const d = new Dents();
    const s = spec('sedan');
    d.hit(s, v(0, 0.5, 2.3), v(0, 0, -1), 1.9);
    expect(d.any).toBe(false);
    for (let i = 0; i < 50; i++) { d.hit(s, v(0, 0.5, 2.3), v(0, 0, -1), 25); d.hit(s, v(0.9, 0.5, 0), v(-1, 0, 0), 25); }
    expect(d.worst).toBeLessThanOrEqual(1);
    expect(d.side.x).toBeGreaterThan(0.5);
  });
});

describe('耐久', () => {
  it('越耐撞的车掉得越少；掉到一半以下动力变弱', () => {
    const a = new Damage(spec('sport'));
    const b = new Damage(spec('suv'));
    for (const d of [a, b]) d.hit(v(0, 0.5, 2), v(0, 0, -1), 20);
    expect(a.hp).toBeLessThan(b.hp);
    expect(b.power).toBe(1);
    a.hp = 20;
    expect(a.power).toBeLessThan(0.8);
    expect(a.power).toBeGreaterThan(0.55);
  });
  it('一次撞击不会直接报废，修理后完好', () => {
    const d = new Damage(spec('sport'));
    d.hit(v(0, 0.5, 2), v(0, 0, -1), 60);
    expect(d.hp).toBeGreaterThan(50);
    d.repair();
    expect(d.hp).toBe(100);
    expect(d.dents.any).toBe(false);
  });
  it('全速撞墙：能找到撞击位置，车头凹陷并扣耐久；平稳落地不扣', async () => {
    const physics = await flat();
    const car = spawn(physics, spec('sedan'));
    run(physics, car, 1, IDLE);
    expect(car.damage.hp).toBe(100);
    car.place(0, 1.6, 0, 0);
    run(physics, car, 1.5, IDLE);
    expect(car.damage.dents.any).toBe(false);
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(10, 3, 0.5).setTranslation(0, 3, 24).setCollisionGroups(GROUPS.world));
    car.launch(24);
    run(physics, car, 2, IDLE);
    const { corner } = car.damage.dents;
    expect(Math.min(corner.x, corner.y)).toBeGreaterThan(0.3);
    expect(corner.z + corner.w).toBeLessThan(0.1);
    expect(car.damage.hp).toBeLessThan(90);
    expect(car.damage.hp).toBeGreaterThan(20);
  });
});

describe('快修点', () => {
  it('停稳片刻才修好；有人盯着不行；开走才能再修', () => {
    if (typeof document === 'undefined') (globalThis as { document?: unknown }).document = { createElement: () => ({ width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => undefined, set: () => true }) }) };
    const bays = new RepairBays([{ x: 0, y: 0, z: 0, yaw: 0 }]);
    const car = { pos: v(0, 0, 0), vel: v(0, 0, 0) } as unknown as VehiclePhysics;
    expect(bays.step(car, 0.1, true, true)).toBe('seen');
    let t = 0;
    let r = '';
    while ((r = bays.step(car, 0.1, false, true)) === 'fixing') t += 0.1;
    expect(r).toBe('done');
    expect(t).toBeGreaterThan(FIX_TIME - 0.3);
    expect(bays.step(car, 0.1, false, true)).toBe('idle');
    car.pos.z = BAY_L;
    bays.step(car, 0.1, false, true);
    car.pos.z = 0;
    expect(bays.step(car, 0.1, false, true)).toBe('fixing');
  });
});
