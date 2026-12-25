import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Breakables } from '../src/game/Breakables';
import { specOf } from '../src/vehicle/specs';
import { type Prop, PROP_DEFS, type PropType } from '../src/world/props';
import { flat, IDLE, spawn } from './helpers';

async function hit(type: PropType, speed: number, seconds = 1.5) {
  const p = await flat();
  const prop: Prop = { type, x: 0, y: 0, z: 14, yaw: 0.3, index: 0 };
  const b = new Breakables(p, [prop]);
  let broken = 0;
  b.onBreak = () => { broken++; };
  const c = spawn(p, specOf('sedan'));
  for (let i = 0; i < 60; i++) { c.pre(IDLE); p.world.step(); c.post(); }
  c.body.setLinvel({ x: 0, y: 0, z: speed }, true);
  let up = 1;
  for (let i = 0; i < seconds * 60; i++) {
    c.vel.set(c.body.linvel().x, c.body.linvel().y, c.body.linvel().z);
    b.pre(c);
    c.pre({ ...IDLE, throttle: speed < 5 ? 0.045 : 0.4 });
    p.world.step();
    c.post();
    up = Math.min(up, c.up.y);
  }
  return { c, b, broken, up, p };
}

describe('可撞飞的道具', () => {
  it.each(Object.keys(PROP_DEFS) as PropType[])('%s：车速够快时撞飞，车不会被顶翻或撞停', async (type) => {
    const { c, broken, b, up } = await hit(type, 20);
    expect(broken).toBe(1);
    expect(b.looseCount).toBe(1);
    expect(up).toBeGreaterThan(0.97);
    expect(c.speed).toBeGreaterThan(14);
    expect(c.pos.z).toBeGreaterThan(20);
  });

  it('慢速碰到路灯会被挡住，不会穿过去', async () => {
    const { c, broken } = await hit('lamp', 2.2, 7);
    expect(broken).toBe(0);
    expect(c.pos.z + c.spec.length / 2).toBeLessThan(14.2);
    expect(c.pos.z).toBeGreaterThan(8);
  });

  it('走远之后道具复原', async () => {
    const { b } = await hit('cone', 20);
    b.update(26, new Vector3(0, 0, 900));
    expect(b.looseCount).toBe(0);
  });
});
