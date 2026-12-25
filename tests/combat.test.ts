import { Vector3 } from 'three';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { trace } from '../src/combat/Ballistics';
import { Arsenal, WEAPONS } from '../src/combat/weapons';
import { GROUPS } from '../src/core/physics';
import { findCover } from '../src/foot/cover';
import type { Officer } from '../src/police/Officer';
import { buildCity, type City } from './city';
import { Scenario } from './street';

let city: City;
let s: Scenario | null = null;
beforeAll(async () => { city = await buildCity(); }, 30000);
afterEach(() => { s?.dispose(); s = null; });

/** 路对面空旷处的花坛：人站在 near 一侧，警察在 far 一侧 */
function planter() {
  for (const b of city.boxes.filter((q) => Math.abs(q.hx - 1.4) < 0.01 && Math.abs(q.hy - 0.52) < 0.01)) {
    const yaw = 2 * Math.atan2(b.q.y, b.q.w);
    for (const k of [1, -1]) {
      const n = new Vector3(Math.sin(yaw) * k, 0, Math.cos(yaw) * k);
      const y = b.y + 1;
      const free = (a: number, c: number) => city.physics.between(b.x + n.x * a, y, b.z + n.z * a, b.x + n.x * c, y, b.z + n.z * c) === null;
      if (free(0.7, 13) && free(-0.7, -1.8) && city.physics.between(b.x + n.x * 0.8, b.y + 0.1, b.z + n.z * 0.8, b.x + n.x * 13, b.y + 0.1, b.z + n.z * 13, GROUPS.walk) === null && Math.abs((city.physics.groundY(b.x + n.x * 11, y + 1, b.z + n.z * 11) ?? 99) - b.y) < 1 && findCover(city.physics, new Vector3(b.x - n.x * 0.9, b.y - 0.44, b.z - n.z * 0.9), Math.atan2(n.x, n.z))?.low) return { b, n, face: Math.atan2(n.x, n.z) };
    }
  }
  throw new Error('没有合适的花坛');
}
/** 在指定位置放一名警察 */
function post(q: Scenario, x: number, z: number, yaw: number, rank: 'patrol' | 'swat' = 'patrol') {
  const y = city.physics.groundY(x, q.player.pos.y + 2, z)!;
  q.pursuit.squad.post(rank, x, y, z, yaw, null as never);
  return q.officers.at(-1)!;
}
const chest = (o: Officer) => new Vector3(o.pos.x, o.pos.y + 1.2, o.pos.z);

describe('武器', () => {
  it('手枪扣一下打一发，冲锋枪能连射，打空后要换弹', () => {
    const a = new Arsenal();
    const pull = (secs: number, hold = true) => { let n = 0; for (let i = 0; i < secs * 60; i++) if (a.step(1 / 60, hold) === 'fire') n++; return n; };
    expect(pull(1)).toBe(1);
    pull(0.2, false);
    a.give('smg', 64);
    a.select('smg');
    pull(0.5, false);
    const n = pull(1);
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThan(14);
    pull(5);
    expect(a.mag).toBe(0);
    expect(a.reload()).toBe(true);
    pull(WEAPONS.smg.reload + 0.1, false);
    expect(a.mag).toBe(32);
    expect(a.spare).toBe(0);
  });
});

describe('交火', () => {
  it('瞄准警察开枪能放倒，打头伤害更高，放倒后掉枪', () => {
    s = new Scenario(city, 'r2-r3');
    const { b, n, face } = planter();
    s.put(b.x + n.x * 1.6, b.z + n.z * 1.6, face);
    const o = post(s, b.x + n.x * 10, b.z + n.z * 10, face + Math.PI);
    s.aimAt(chest(o));
    s.run(0.5, () => s!.aimAt(chest(o)));
    expect(s.street.hot).toBe(true);
    let t = 0;
    const down = s.run(4, () => { s!.aimAt(chest(o), t++ % 16 < 3); return o.dead; });
    expect(down).toBe(true);
    expect(s.pursuit.squad.drops.length).toBeGreaterThan(0);
    expect(s.pursuit.wanted.stats.downed).toBe(1);
    expect(s.pursuit.wanted.stars).toBeGreaterThan(0);
  });
  it('花坛挡子弹：蹲着打不到，站起来打得到', () => {
    s = new Scenario(city, 'r2-r3');
    const { b, n, face } = planter();
    s.put(b.x - n.x * 0.9, b.z - n.z * 0.9, face);
    s.run(0.2);
    s.street.action('cover');
    expect(s.player.cover?.low).toBe(true);
    s.hold({ yaw: face });
    s.run(0.6);
    const from = new Vector3(b.x + n.x * 11, s.player.pos.y + 1.5, b.z + n.z * 11);
    const at = (h: number) => trace(city.physics, from, new Vector3(s!.player.pos.x, s!.player.pos.y + h, s!.player.pos.z).sub(from).normalize(), 60, [s!.player.walker]).kind;
    expect(at(0.6)).not.toBe('person');
    expect(at(0.9)).not.toBe('person');
    // 举枪探身
    s.hold({ yaw: face, aim: true });
    s.run(0.6);
    expect(s.player.walker.crouch).toBeLessThan(0.3);
    expect(at(1.45)).toBe('person');
    // 自己的子弹越得过花坛
    const o = post(s, b.x + n.x * 10, b.z + n.z * 10, face + Math.PI);
    let t = 0;
    expect(s.run(5, () => { s!.aimAt(chest(o), t++ % 16 < 3); return o.dead; })).toBe(true);
  });
  it('三星交火：躲着比站着少挨很多子弹', () => {
    const lost = (hide: boolean) => {
      const q = new Scenario(city, 'r2-r3', 0.5, 0, 11);
      try {
        const { b, n, face } = planter();
        q.put(b.x - n.x * 0.9, b.z - n.z * 0.9, face);
        q.pursuit.begin(3, q.player);
        q.pursuit.armed = true;
        q.pursuit.allowBlocks = false;
        q.run(0.2);
        if (hide) q.street.action('cover');
        q.hold({ yaw: face });
        for (const k of [-3, 0, 3]) post(q, b.x + n.x * 11 + n.z * k, b.z + n.z * 11 - n.x * k, face + Math.PI);
        let sum = 0;
        let hp = q.player.hp;
        q.run(9, () => {
          // 巡逻车和增援不参与，只看正面这三个人
          for (const u of q.pursuit.units) u.car.place(b.x + 400, 60, b.z, 0);
          if (q.player.hp < hp) sum += hp - q.player.hp;
          hp = q.player.hp;
          return !!q.over;
        });
        return { sum, shots: q.shots };
      } finally { q.dispose(); }
    };
    const open = lost(false);
    const safe = lost(true);
    expect(open.shots).toBeGreaterThan(5);
    expect(open.sum).toBeGreaterThan(14);
    expect(safe.sum).toBeLessThan(open.sum * 0.35);
  }, 20000);
  it('找得到楼角这种高掩体，也会沿墙停在边缘', () => {
    s = new Scenario(city, 'r2-r3');
    let high = 0;
    let edge = 0;
    for (const r of city.net.roads.filter((q) => q.kind === 'street').slice(0, 12)) for (let k = 6; k < r.length; k += 9) for (const side of [1, -1]) {
      const p = city.net.sampleAt(r, k);
      const o = (r.spec.width / 2 + r.spec.sidewalk + 0.3) * side;
      const x = p.x - p.tz * o;
      const z = p.z + p.tx * o;
      const y = city.physics.groundY(x, p.y + 1.5, z);
      if (y === null) continue;
      const c = findCover(city.physics, new Vector3(x, y, z), Math.atan2(-p.tz * side, p.tx * side), 2.5);
      if (c && !c.low) { high++; if (c.left || c.right) edge++; }
    }
    expect(high).toBeGreaterThan(30);
    expect(edge).toBeGreaterThan(2);
  });
});

describe('抓捕与潜行', () => {
  it('一星时警察下车抓人，不开枪；站着不动会被捕', () => {
    s = new Scenario(city, 'r2-r3');
    s.street.door();
    s.hold();
    s.pursuit.begin(1, s.player);
    s.run(50, () => !!s!.over);
    expect(s.over).toBe('caught');
    expect(s.shots).toBe(0);
    expect(s.player.hp).toBeGreaterThan(60);
  }, 20000);
  it('被抓住时推开，警察会摔倒', () => {
    s = new Scenario(city, 'r2-r3');
    const { b, n, face } = planter();
    s.put(b.x + n.x * 2, b.z + n.z * 2, face);
    s.pursuit.begin(1, s.player);
    const o = post(s, b.x + n.x * 6, b.z + n.z * 6, face + Math.PI);
    s.run(8, () => s!.pursuit.grabs > 0);
    expect(s.pursuit.grabs).toBeGreaterThan(0);
    s.run(0.2);
    s.street.action('shove');
    s.run(0.3);
    expect(o.body.down).toBeGreaterThan(0);
    expect(s.pursuit.grabs).toBe(0);
    expect(s.over).toBeNull();
  }, 15000);
  it('警察下车后，空着的警车能开走，而且罪加一等', () => {
    s = new Scenario(city, 'r2-r3');
    s.street.door();
    s.hold();
    s.pursuit.begin(2, s.player);
    s.pursuit.allowBlocks = false;
    const empty = () => s!.pursuit.units.find((u) => s!.pursuit.stealable(u) && u.car.vel.length() < 0.5);
    s.run(30, () => { s!.player.hp = 100; s!.pursuit.grabs && s!.street.action('shove'); return !!empty(); });
    const u = empty()!;
    expect(u).toBeTruthy();
    for (const o of s.officers) o.hurt(999, new Vector3(1, 0, 0));
    const { pos, left, spec } = u.car;
    const side = [1, -1].find((k) => city.physics.between(pos.x, pos.y + 1, pos.z, pos.x + left.x * k * 2.2, pos.y + 1, pos.z + left.z * k * 2.2) === null)!;
    s.put(pos.x + left.x * side * (spec.width / 2 + 0.6), pos.z + left.z * side * (spec.width / 2 + 0.6), 0, pos.y + 2);
    s.run(0.1);
    expect(s.street.reach()?.kind).toBe('police');
    const { heat } = s.pursuit.wanted;
    s.street.door();
    s.hold();
    s.run(0.9);
    expect(s.street.on).toBe(false);
    expect(s.car).toBe(u.car);
    expect(s.pursuit.units).not.toContain(u);
    expect(s.pursuit.wanted.heat).toBeGreaterThan(heat);
  }, 15000);
  it('蹲在树丛里，搜索的警察从旁边走过也看不见；站着会被发现', () => {
    const { physics } = city;
    const bush = city.bushes.find((q) => {
      if (q.r < 1.2) return false;
      const y = physics.groundY(q.x, 20, q.z);
      if (y === null || Math.abs(y - 9) > 0.4) return false;
      return physics.between(q.x, y + 1.4, q.z, q.x + 14, y + 1.4, q.z) === null && Math.abs((physics.groundY(q.x + 13, 12, q.z) ?? 99) - y) < 0.4;
    })!;
    expect(bush).toBeTruthy();
    const seen = (hide: boolean) => {
      const q = new Scenario(city, 'r2-r3');
      const spotted = () => (q.pursuit.wanted.state as string) === 'chase';
      try {
        q.put(bush.x, bush.z, 0);
        q.pursuit.begin(2, q.player);
        q.pursuit.allowBlocks = false;
        if (hide) q.street.action('crouch');
        q.hold();
        q.run(0.8);
        expect(q.player.hidden).toBe(hide);
        // 已经甩掉、正在被搜索
        q.pursuit.wanted.force(2, q.player.pos);
        Object.assign(q.pursuit.wanted, { state: 'search', grace: 0, unseen: 5 });
        Object.assign(q.pursuit.wanted.last, { x: bush.x + 6, z: bush.z + 4 });
        const o = post(q, bush.x + 13, bush.z, -Math.PI / 2);
        q.run(5, () => {
          for (const u of q.pursuit.units) u.car.place(bush.x + 500, 60, bush.z, 0);
          return spotted();
        });
        return { chase: spotted(), aware: o.aware };
      } finally { q.dispose(); }
    };
    expect(seen(false).chase).toBe(true);
    expect(seen(true).chase).toBe(false);
  }, 20000);
});
