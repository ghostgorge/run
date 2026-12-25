import { describe, expect, it } from 'vitest';
import { LaneGraph, end, start } from '../src/ai/LaneGraph';
import { makeRng, wrapAngle } from '../src/core/math';
import { RoadNetwork } from '../src/world/network';

const net = new RoadNetwork();
const g = new LaneGraph(net);

describe('车道图', () => {
  it('每一段都有出口，衔接处位置和朝向连续', () => {
    const bad: string[] = [];
    for (const l of g.links) {
      if (!l.next.length) bad.push(`${l.road?.id} 车道 ${l.lane * l.dir} 没有出口`);
      for (const n of l.next) {
        const a = end(l);
        const b = start(g.links[n]);
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d > 0.6 || Math.abs(a.y - b.y) > 0.6 || Math.abs(wrapAngle(a.yaw - b.yaw)) > 0.2) bad.push(`${l.road?.id}→${g.links[n].road?.id} 断开 ${d.toFixed(1)}`);
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });
  it('从任意车道都能找到去任意车道的路线（含上下高速）', () => {
    const lanes = g.links.filter((l) => l.kind === 'lane');
    const r = makeRng(5);
    let highway = 0;
    for (let k = 0; k < 400; k++) {
      const a = lanes[Math.floor(r() * lanes.length)];
      const b = lanes[Math.floor(r() * lanes.length)];
      const p = g.route([{ spot: { link: a, s: a.length / 2, dist: 0 }, extra: 0 }], lanes.filter((l) => l.road === b.road && l.dir === b.dir && l.s0 === b.s0).map((l) => ({ link: l, s: l.length / 2, dist: 0 })));
      expect(p, `${a.road!.id} → ${b.road!.id}`).not.toBeNull();
      expect(p!.links[0]).toBe(a);
      expect(p!.links[p!.links.length - 1].road).toBe(b.road);
      for (let i = 1; i < p!.links.length; i++) expect(p!.links[i - 1].next).toContain(p!.links[i].id);
      if (p!.links.some((l) => l.road?.kind === 'highway')) highway++;
    }
    expect(highway).toBeGreaterThan(40);
  });
  it('车道定位能找回自己', () => {
    const lanes = g.links.filter((l) => l.kind === 'lane' && l.length > 30);
    for (const l of lanes) {
      const i = Math.floor(l.x.length / 2);
      const s = g.locate(l.x[i], l.z[i], l.y[i], l.yaw[i]);
      expect(s!.dist).toBeLessThan(2);
      expect(Math.abs(wrapAngle(s!.link.yaw[Math.round(s!.s / s!.link.step)] - l.yaw[i]))).toBeLessThan(0.4);
    }
  });
});
