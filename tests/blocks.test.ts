import { describe, expect, it } from 'vitest';
import { LaneGraph } from '../src/ai/LaneGraph';
import { makeRng } from '../src/core/math';
import { overlaps } from '../src/game/carBody';
import { Blockade } from '../src/police/Blockade';
import { goodSpot, planBlock } from '../src/police/layout';
import type { BlockKind } from '../src/police/response';
import { specOf } from '../src/vehicle/specs';
import { VARIANTS } from '../src/vehicle/variants';
import { RoadNetwork } from '../src/world/network';
import { flat, GAS, IDLE, spawn } from './helpers';

const net = new RoadNetwork();
const graph = new LaneGraph(net);
const spots = graph.links.flatMap((l) => { const s = l.length / 2; return l.lane === 0 && goodSpot(l, s) ? [{ l, s }] : []; });

describe('设卡布置', () => {
  it('城里城外都找得到合适的位置', () => {
    const kinds = new Set(spots.map((q) => q.l.road!.kind));
    expect(spots.length).toBeGreaterThan(60);
    for (const k of ['highway', 'avenue', 'street', 'lane', 'country', 'mountain'] as const) expect(kinds.has(k), k).toBe(true);
  });
  it.each(['check', 'spikes', 'wall', 'fortress'] as BlockKind[])('%s：东西都在路面上、互不重叠，该留的口子开得过去', (kind) => {
    const r = makeRng(3);
    const bad: string[] = [];
    for (const { l, s } of spots) for (let k = 0; k < 4; k++) {
      const road = l.road!;
      const at = l.s0 + ((l.s1 - l.s0) * s) / l.length;
      const p = planBlock(net, kind, road, at, l.dir, r);
      const name = `${road.id} ${kind}`;
      const lateral = (q: { x: number; z: number }) => net.query(q.x, q.z, 40).find((h) => h.road === road)!.lateral * l.dir;
      const width = p.to - p.from;
      if (!p.cars.length) bad.push(`${name} 没有警车`);
      for (const c of [...p.cars, ...p.cones, ...p.barriers]) { const u = lateral(c); if (u < p.from - 0.6 || u > p.to + 0.6) bad.push(`${name} 超出路面 ${u.toFixed(1)}`); }
      const box = p.cars.map((c) => ({ x: c.x, z: c.z, yaw: c.yaw, hw: VARIANTS[c.variant].width / 2, hl: VARIANTS[c.variant].length / 2 }));
      box.forEach((a, i) => box.forEach((b, j) => { if (i < j && overlaps(a, b, -0.05)) bad.push(`${name} 警车重叠`); }));
      if (kind === 'check' || kind === 'spikes') {
        const [a, b] = p.gap!;
        if (b - a < 2.65) bad.push(`${name} 口子太窄 ${(b - a).toFixed(1)}`);
        if (a < p.from - 0.05 || b > p.to + 0.05) bad.push(`${name} 口子在路外`);
        // 沿缺口开过去，不碰警车、不压地刺
        const t = net.sampleAt(road, at);
        const u = (a + b) / 2;
        for (let d = -30; d < 25; d += 1) {
          const q = net.sampleAt(road, road.closed ? (at + d * l.dir + road.length) % road.length : at + d * l.dir);
          const me = { x: q.x - q.tz * l.dir * u, z: q.z + q.tx * l.dir * u, yaw: Math.atan2(q.tx * l.dir, q.tz * l.dir), hw: 0.98, hl: 2.3 };
          if (box.some((c) => overlaps(me, c, 0))) bad.push(`${name} 缺口被警车挡住 d=${d}`);
          if (p.strips.some((c) => overlaps(me, { x: c.x, z: c.z, yaw: c.yaw, hw: c.half, hl: 0.3 }, 0))) bad.push(`${name} 缺口里有地刺`);
        }
        void t;
      } else {
        const cover = p.cars.reduce((n, c) => n + VARIANTS[c.variant].length * 0.98, 0);
        if (width - cover > 3.4 + p.cars.length * 1.2) bad.push(`${name} 封不住 宽${width.toFixed(1)} 车${cover.toFixed(1)}`);
      }
    }
    expect(bad.slice(0, 12), `共 ${bad.length}`).toEqual([]);
  });
});

describe('地刺', () => {
  const plan = (half = 4) => ({ kind: 'spikes' as const, road: net.roads[0], s: 0, dir: 1 as const, center: { x: 0, y: 0, z: 40, yaw: 0 }, from: -4, to: 4, gap: null, cars: [], cones: [], barriers: [], signs: [], strips: [{ x: 0, y: 0, z: 40, yaw: 0, half }] });
  it.each([5, 20, 45, 70])('以 %i m/s 压过去，轮胎全部扎破，不会因为太快而漏掉', async (v) => {
    const p = await flat();
    const c = spawn(p, specOf('sport'));
    const b = new Blockade(p, plan());
    for (let i = 0; i < 40; i++) { c.pre(IDLE); p.world.step(); c.post(); }
    c.launch(v);
    let n = 0;
    for (let i = 0; i < 900 && c.pos.z < 60; i++) { n += b.puncture(c); c.pre({ ...IDLE, throttle: v > 30 ? 0.6 : 0.25 }); p.world.step(); c.post(); }
    expect(n).toBe(4);
    expect(c.flats).toBe(4);
  });
  it('从旁边绕过去不会爆胎', async () => {
    const p = await flat();
    const c = spawn(p, specOf('sport'));
    c.place(3.5, 0.05, 0, 0);
    const b = new Blockade(p, plan(2.2));
    c.launch(20);
    let n = 0;
    for (let i = 0; i < 300; i++) { n += b.puncture(c); c.pre({ ...IDLE, throttle: 0.4 }); p.world.step(); c.post(); }
    expect(c.pos.z).toBeGreaterThan(60);
    expect(n).toBe(0);
  });
  it.each(['sport', 'sedan', 'suv', 'bike', 'pickup'] as const)('%s 爆胎后明显变慢，但还能勉强开', async (id) => {
    const top = async (flats: boolean) => {
      const p = await flat();
      const c = spawn(p, specOf(id));
      if (flats) for (let i = 0; i < 4; i++) c.puncture(i);
      for (let i = 0; i < 60 * 25; i++) { c.pre(GAS); p.world.step(); c.post(); }
      expect(c.up.y).toBeGreaterThan(0.95);
      return c.kmh;
    };
    const [good, bad] = [await top(false), await top(true)];
    expect(bad).toBeLessThan(good * 0.62);
    expect(bad).toBeGreaterThan(35);
  });
});
