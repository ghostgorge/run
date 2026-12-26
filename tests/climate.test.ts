import { afterEach, describe, expect, it } from 'vitest';
import { COND, seenInDark } from '../src/core/conditions';
import { Climate, moonAt, SKY_KINDS, sunAt, TIMES, WEATHER } from '../src/world/climate';
import { Vector3 } from 'three';

const seq = (n = 7) => () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
afterEach(() => { new Climate(seq()).set(17, 'clear'); });

describe('时间与天气', () => {
  it('太阳白天在地平线上、夜里在下，月亮相反', () => {
    const v = new Vector3();
    expect(sunAt(12, v).y).toBeGreaterThan(0.6);
    expect(sunAt(17, v).y).toBeGreaterThan(0.1);
    expect(sunAt(23, v).y).toBeLessThan(0);
    expect(moonAt(23, v).y).toBeGreaterThan(0.2);
  });
  it('晴朗的白天不影响抓地和视线', () => {
    new Climate(seq()).set(12, 'clear');
    expect(COND).toMatchObject({ grip: 1, haze: 1, dark: 0, wet: 0 });
  });
  it('下雨路滑，大雾看不远，夜里开灯和关灯差别明显', () => {
    const c = new Climate(seq());
    c.set(12, 'rain');
    expect(COND.grip).toBeLessThan(0.85);
    expect(COND.grip).toBeGreaterThan(0.7);
    c.set(12, 'fog');
    expect(COND.haze).toBeLessThan(0.5);
    c.set(23, 'clear');
    expect(COND.dark).toBe(1);
    expect(seenInDark(1)).toBe(1);
    expect(seenInDark(0)).toBeLessThan(0.55);
  });
  it('换天气是渐变的：雨停了路面慢慢干', () => {
    const c = new Climate(seq());
    c.set(12, 'rain');
    c.turn('clear');
    c.step(1, false);
    expect(c.rain).toBeGreaterThan(0.5);
    expect(c.wet).toBeGreaterThan(0.8);
    for (let i = 0; i < 60; i++) c.step(1, false);
    expect(c.rain).toBe(0);
    expect(c.wet).toBeGreaterThan(0.2);
    for (let i = 0; i < 120; i++) c.step(1, false);
    expect(c.wet).toBe(0);
  });
  it('关掉推移后时刻不动；打开后走完一天，数值始终有效', () => {
    const c = new Climate(seq());
    c.set(17, 'clear');
    for (let i = 0; i < 600; i++) c.step(1, false);
    expect(c.hour).toBe(17);
    const kinds = new Set<string>();
    for (let i = 0; i < 9000; i++) {
      c.step(1, true);
      kinds.add(c.kind);
      const m = c.mood;
      for (const v of [m.sunK, m.hemi, m.expo, m.dense, m.night, m.dir.y, m.c.fog.r, COND.grip, COND.haze]) expect(Number.isFinite(v) && v >= 0).toBe(true);
    }
    expect(kinds.size).toBeGreaterThan(2);
  });
  it('雷雨会打闪', () => {
    const c = new Climate(seq());
    let n = 0;
    c.onFlash = () => n++;
    c.set(22, 'storm');
    for (let i = 0; i < 3600; i++) c.step(1 / 60, false);
    expect(n).toBeGreaterThan(2);
  });
  it('可选的时刻和天气都有名字', () => {
    for (const k of SKY_KINDS) expect(WEATHER[k].name.length).toBeGreaterThan(0);
    expect(TIMES).toHaveLength(4);
  });
});
