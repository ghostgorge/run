import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/core/math';
import { type Beat, Desk, type Facts, type Story } from '../src/news/Desk';

const BASE: Facts = { who: '一辆红色跑车', road: '滨江大道', area: '滨江', dir: '东北', kmh: 90, stars: 2, units: 3, foot: false, onCam: true, time: 40, search: false, air: false };
function studio(seed = 3) {
  const d = new Desk(makeRng(seed));
  const said: (Story & { cut: boolean; t: number })[] = [];
  let t = 0;
  d.onStory = (s, cut) => said.push({ ...s, cut, t });
  const run = (sec: number, f: Partial<Facts> = {}) => { for (let i = 0; i < sec * 20; i++) { t += 0.05; d.update(0.05, { ...BASE, ...f, time: (f.time ?? BASE.time) + t }); } };
  return { d, said, run, f: (o: Partial<Facts> = {}) => ({ ...BASE, ...o }) };
}
const ALL: Beat[] = ['open', 'stars', 'check', 'spikes', 'wall', 'fortress', 'runBlock', 'popped', 'foot', 'swap', 'shots', 'downed', 'wreck', 'crash', 'lost', 'found', 'escaped', 'busted', 'dropped', 'water', 'air', 'airHit', 'usHit', 'fast', 'jump'];

describe('新闻导播台', () => {
  it('没开播时不收稿；开播先交代在追谁', () => {
    const { d, said, run, f } = studio();
    d.put('crash', f());
    run(3);
    expect(said.length).toBe(0);
    d.start(f());
    run(1);
    expect(said.length).toBe(1);
    expect(said[0].head + said[0].say).toMatch(/追/);
  });
  it('每一类事件都有标题和播报词，标题短到放得进字幕条', () => {
    for (const b of ALL) for (let seed = 1; seed < 6; seed++) for (const o of [{}, { road: '野地', stars: 5, units: 0, search: true, foot: true, time: 400 }]) {
      const { d, said, run, f } = studio(seed);
      d.start(f());
      run(12);
      said.length = 0;
      d.put(b, f(o));
      run(0.3);
      const s = said[0];
      expect(s, b).toBeTruthy();
      expect(s.head.length, s.head).toBeLessThanOrEqual(17);
      expect(s.head.length).toBeGreaterThan(3);
      expect(s.say, s.say).toMatch(/[。！]$/);
      expect(s.head + s.say).not.toMatch(/undefined|NaN|野地/);
    }
  });
  it('大事能打断，小事排队，过时就不再报', () => {
    const { d, said, run, f } = studio();
    d.start(f());
    run(12);
    said.length = 0;
    d.put('crash', f());
    run(0.2);
    d.put('check', f());
    run(0.2);
    expect(said.length).toBe(1);
    d.put('foot', f({ foot: true }));
    run(0.2);
    expect(said.length).toBe(2);
    expect(said[1].cut).toBe(true);
    // 检查站那条等太久，作废了
    run(20);
    expect(said.some((s) => s.head.includes('检查站'))).toBe(false);
  });
  it('同一类事不会反复念', () => {
    const { d, said, run, f } = studio();
    d.start(f());
    run(10);
    said.length = 0;
    for (let i = 0; i < 30; i++) { d.put('shots', f()); run(1); }
    expect(said.filter((s) => /枪|交火/.test(s.head)).length).toBeLessThanOrEqual(1);
  });
  it('没有大事时隔一阵子介绍现场，不说废话也不冷场', () => {
    const { d, said, run, f } = studio();
    d.start(f());
    run(90);
    expect(said.length).toBeGreaterThan(5);
    expect(said.length).toBeLessThan(13);
    for (let i = 1; i < said.length; i++) { expect(said[i].head).not.toBe(said[i - 1].head); expect(said[i].t - said[i - 1].t).toBeGreaterThan(3); }
  });
  it('步行、搜索时不会说成在开车', () => {
    const { d, said, run, f } = studio();
    d.start(f({ foot: true, search: true, kmh: 8 }));
    run(60, { foot: true, search: true, kmh: 8 });
    expect(said.slice(1).every((s) => !/行驶|车停下来/.test(s.head + s.say))).toBe(true);
  });
  it('滚动消息以现场消息开头，后面几条不重复', () => {
    const { d, f } = studio();
    const l = d.crawl(f());
    expect(l[0]).toContain('滨江');
    expect(new Set(l).size).toBe(l.length);
  });
});
