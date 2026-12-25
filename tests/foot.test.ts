import { Vector3 } from 'three';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { waterAt } from '../src/foot/water';
import { buildCity, type City } from './city';
import { Scenario } from './street';

let city: City;
let s: Scenario | null = null;
beforeAll(async () => { city = await buildCity(); }, 30000);
afterEach(() => { s?.dispose(); s = null; });

/** 站在路中间等一辆车停下来，再走到驾驶座旁 */
function stopCar(q: Scenario) {
  const c = q.traffic.cars.filter((k) => k.mode === 'drive' && k.v > 5 && !k.spec.bike).sort((a, b) => a.nowPos.distanceTo(q.car.pos) - b.nowPos.distanceTo(q.car.pos))[0];
  const f = new Vector3(0, 0, 1).applyQuaternion(c.nowRot);
  q.put(c.nowPos.x + f.x * 24, c.nowPos.z + f.z * 24, Math.atan2(-f.x, -f.z), c.nowPos.y + 2);
  q.run(9, () => c.v < 0.2);
  return c;
}

describe('走动', () => {
  it('慢跑、冲刺速度合适，松手就停', () => {
    s = new Scenario(city, 'r2-r3');
    s.street.door();
    s.run(0.3);
    const { fwd } = s.car;
    const go = { x: fwd.x, z: fwd.z, yaw: Math.atan2(fwd.x, fwd.z) };
    s.hold(go);
    s.run(1);
    expect(s.player.walker.speed).toBeGreaterThan(3.4);
    expect(s.player.walker.speed).toBeLessThan(4.6);
    s.hold({ ...go, sprint: true });
    s.run(1);
    expect(s.player.walker.speed).toBeGreaterThan(6);
    s.hold({ yaw: go.yaw });
    s.run(0.5);
    expect(s.player.walker.speed).toBeLessThan(0.1);
  });
  it('跨得上路缘，翻得过江边栏杆', () => {
    s = new Scenario(city, 'r2-r3');
    const { pos, left, fwd } = s.car;
    // 从车头前面往靠江一侧走
    const side = waterAt(pos.x + left.x * 45, pos.z + left.z * 45) !== null ? 1 : -1;
    const to = (d: number) => ({ x: pos.x + fwd.x * 6 + left.x * side * d, z: pos.z + fwd.z * 6 + left.z * side * d });
    s.put(to(0).x, to(0).z, Math.atan2(left.x * side, left.z * side));
    const y0 = s.player.pos.y;
    const { spec } = city.net.road('r2-r3');
    let curb = 0;
    const p = to(spec.width + spec.sidewalk + 7);
    const over = s.run(12, () => {
      const q = s!.player;
      const l = Math.hypot(p.x - q.pos.x, p.z - q.pos.z);
      s!.hold({ x: (p.x - q.pos.x) / l, z: (p.z - q.pos.z) / l, yaw: Math.atan2(p.x - q.pos.x, p.z - q.pos.z), sprint: true });
      curb = Math.max(curb, q.pos.y - y0);
      if (q.walker.grounded && q.walker.speed < 0.6 && !q.walker.climb) s!.street.action('jump');
      return l < 1.5;
    });
    expect(curb).toBeGreaterThan(0.1);
    expect(over).toBe(true);
  });
  it('车开进江里会沉，人浮上来能游到岸上', () => {
    s = new Scenario(city, 'r2-r3');
    let x = s.car.pos.x;
    const { z } = s.car.pos;
    const deep = (q: number) => waterAt(q, z) !== null && (city.physics.groundY(q, 20, z) ?? 9) < -4;
    const dir = [1, -1].find((k) => { for (let d = 20; d < 160; d += 4) if (deep(x + k * d)) { x += k * d; return true; } return false; })!;
    expect(deep(x)).toBe(true);
    s.car.place(x, -1, z, 0);
    s.street.swimOut();
    s.hold();
    s.run(1);
    expect(s.street.on).toBe(true);
    expect(s.player.walker.swimming).toBe(true);
    const ok = s.run(40, () => {
      s!.hold({ x: -dir, z: 0, sprint: true, yaw: Math.atan2(-dir, 0) });
      return !s!.player.walker.swimming && s!.player.walker.grounded;
    });
    expect(ok).toBe(true);
    expect(s.player.pos.y).toBeGreaterThan(-1.2);
  }, 15000);
});

describe('上下车', () => {
  it('停车后从旁边下来，原车留在原地，还能再上', () => {
    s = new Scenario(city, 'c10-c11');
    const { car } = s;
    const at = car.pos.clone();
    s.street.door();
    s.hold();
    s.run(1);
    expect(s.street.on).toBe(true);
    expect(s.player.pos.distanceTo(at)).toBeLessThan(2.6);
    expect(s.player.pos.distanceTo(at)).toBeGreaterThan(1);
    expect(car.pos.distanceTo(at)).toBeLessThan(0.3);
    s.street.door();
    s.run(1);
    expect(s.street.on).toBe(false);
    expect(s.car).toBe(car);
  });
  it('跑着撞到停着的车只会被挡住，不会受伤；被开来的车撞到才会倒', () => {
    s = new Scenario(city, 'c10-c11');
    const { pos, fwd } = s.car;
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    const front = (d: number) => s!.put(pos.x + fwd.x * d, pos.z + fwd.z * d, yaw);
    front(8);
    s.hold({ x: -fwd.x, z: -fwd.z, sprint: true, yaw });
    s.run(1.6);
    expect(s.player.hp).toBe(100);
    expect(s.player.walker.down).toBe(0);
    front(6);
    s.car.launch(16);
    s.run(1, () => s!.player.walker.down > 0);
    expect(s.player.walker.down).toBeGreaterThan(0);
    expect(s.player.hp).toBeLessThan(75);
  });
  it('能从车头翻到另一侧，动作不抖', () => {
    s = new Scenario(city, 'c10-c11');
    const { pos, fwd, left, spec } = s.car;
    const at = (side: number) => ({ x: pos.x + fwd.x * 1.7 + left.x * side, z: pos.z + fwd.z * 1.7 + left.z * side });
    const from = at(spec.width / 2 + 0.55);
    s.put(from.x, from.z, Math.atan2(-left.x, -left.z));
    s.run(0.2);
    s.street.action('jump');
    expect(s.player.walker.climb).toBeTruthy();
    let top = 0;
    let back = 0;
    let last = spec.width;
    s.run(1.6, () => {
      const p = s!.player.pos;
      const side = (p.x - pos.x) * left.x + (p.z - pos.z) * left.z;
      back = Math.max(back, side - last);
      last = side;
      top = Math.max(top, s!.player.walker.speed);
    });
    expect(last).toBeLessThan(-spec.width / 2);
    expect(back).toBeLessThan(0.03);
    expect(top).toBeLessThan(9);
    expect(s.player.hp).toBe(100);
  });
  it('高速跳车会摔倒受伤，但不会当场倒下', () => {
    s = new Scenario(city, 'c10-c11');
    s.car.launch(18);
    s.street.door();
    s.hold();
    s.run(0.3);
    expect(s.player.walker.down).toBeGreaterThan(0);
    expect(s.player.hp).toBeLessThan(80);
    expect(s.player.hp).toBeGreaterThan(20);
    s.run(3);
    expect(s.player.walker.down).toBe(0);
  });
  it('站在路中间能拦下车，抢车时把司机拉下来，原来的车留在路上', () => {
    s = new Scenario(city, 'c10-c11', 0.5, 24);
    const mine = s.car;
    const c = stopCar(s);
    expect(s.player.hp).toBe(100);
    expect(c.v).toBeLessThan(0.2);
    const l = new Vector3(1, 0, 0).applyQuaternion(c.nowRot);
    const f = new Vector3(0, 0, 1).applyQuaternion(c.nowRot);
    const p = c.nowPos;
    s.walk(p.x + f.x * 3.2 + l.x * 1.6, p.z + f.z * 3.2 + l.z * 1.6, 3, false);
    s.walk(p.x + l.x * 1.45, p.z + l.z * 1.45, 3, false);
    expect(s.street.reach()?.kind).toBe('traffic');
    const spec = c.spec;
    const n = s.street.crowd.list.length;
    s.street.door();
    s.hold();
    s.run(1.2);
    expect(s.street.on).toBe(false);
    expect(s.car).not.toBe(mine);
    expect(s.car.spec).toBe(spec);
    expect(s.rides.left.map((r) => r.car)).toContain(mine);
    expect(s.street.crowd.list.length).toBeGreaterThanOrEqual(n);
    expect(s.street.crowd.list.some((k) => k.walker.down > 0 || k.mode === 'flee')).toBe(true);
    // 开得走
    const from = s.car.pos.clone();
    s.drive = { throttle: 1, brake: 0, steer: 0, handbrake: false };
    s.run(2);
    expect(s.car.pos.distanceTo(from)).toBeGreaterThan(6);
  }, 15000);
  it('偷停在路边的车；没人看见就换车，警察便认不出来', () => {
    s = new Scenario(city, 'c10-c11');
    s.pursuit.begin(1, s.car);
    const k = city.parked.cars.filter((q) => !q.spec.bike)[0];
    const l = new Vector3(1, 0, 0).applyQuaternion(k.rot);
    const side = [1, -1].find((q) => city.physics.between(k.pos.x + l.x * q * 1.3, k.pos.y + 1, k.pos.z + l.z * q * 1.3, k.pos.x + l.x * q * 2, k.pos.y + 1, k.pos.z + l.z * q * 2) === null)!;
    s.put(k.pos.x + l.x * side * 1.5, k.pos.z + l.z * side * 1.5, 0, k.pos.y + 2);
    s.run(0.2);
    expect(s.street.reach()?.kind).toBe('parked');
    s.street.door();
    s.hold();
    s.run(0.8);
    expect(s.street.on).toBe(false);
    expect(s.car.spec).toBe(k.spec);
    expect(s.pursuit.known).toBe(false);
  });
});
