import { describe, expect, it } from 'vitest';
import { SEARCH_TIME, Wanted } from '../src/police/Wanted';
import { RESPONSE } from '../src/police/response';

const at = { x: 0, y: 0, z: 0 };
const pass = (w: Wanted, seconds: number, seen: boolean, p = at) => { for (let t = 0; t < seconds; t += 0.1) w.update(0.1, seen, p, 20); };

describe('星级规则', () => {
  it('没人看见时小事不升星，警察当面撞车立刻一星', () => {
    const a = new Wanted();
    a.crime('hitCar', at, false);
    expect(a.stars).toBe(0);
    a.crime('hitCar', at, true);
    expect(a.stars).toBe(1);
    expect(a.state).toBe('chase');
  });
  it('没有警察在场，多次撞车会有人报警，警察先从搜索开始', () => {
    const w = new Wanted();
    for (let i = 0; i < 12 && !w.stars; i++) w.crime('hitCar', at, false);
    expect(w.stars).toBe(1);
    expect(w.state).toBe('search');
  });
  it('持续被追会升到 3 星为止，再高要靠继续闯祸', () => {
    const w = new Wanted();
    w.force(1, at);
    pass(w, 400, true);
    expect(w.stars).toBe(3);
    for (let i = 0; i < 30; i++) w.crime('hitPolice', at, true);
    expect(w.stars).toBe(5);
  });
  it.each([1, 2, 3, 4, 5])('%i 星：躲开视线后按时消星，期间被看见会重新计时', (n) => {
    const w = new Wanted();
    let cleared = 0;
    let lost = 0;
    let spotted = 0;
    w.onClear = () => cleared++;
    w.onLost = () => lost++;
    w.onSpotted = () => spotted++;
    w.force(n, at);
    // 过了刚出警的掌握期，才会跟丢
    pass(w, 13, true);
    pass(w, 3, false);
    expect(w.state).toBe('search');
    pass(w, SEARCH_TIME[n] * 0.8, false);
    expect(w.hidden).toBeGreaterThan(0.7);
    w.update(0.1, true, at, 20);
    expect(w.hidden).toBe(0);
    expect(w.state).toBe('chase');
    pass(w, 3, false);
    pass(w, SEARCH_TIME[n] - 1, false);
    expect(w.stars).toBeGreaterThanOrEqual(n);
    pass(w, 2, false);
    expect([w.stars, w.state, cleared, lost, spotted]).toEqual([0, 'clean', 1, 2, 1]);
  });
  it('跑出搜索圈消星更快', () => {
    const time = (p: typeof at) => { const w = new Wanted(); w.force(3, at); pass(w, 13, true); pass(w, 3, false); let t = 0; while (w.stars && t < 200) { w.update(0.1, false, p, 20); t += 0.1; } return t; };
    expect(time({ x: 900, y: 0, z: 0 })).toBeLessThan(time(at) * 0.7);
  });
  it('刚开局警车还没到时不算丢失目标', () => {
    const w = new Wanted();
    w.force(2, at);
    pass(w, 10, false);
    expect(w.state).toBe('chase');
  });
  it('星级越高出动的警车越多、越快、车型越重', () => {
    const size = RESPONSE.map((r) => Object.values(r.units).reduce((a, b) => a + b, 0));
    for (let i = 1; i <= 5; i++) { expect(size[i]).toBeGreaterThan(size[i - 1]); expect(RESPONSE[i].speed).toBeGreaterThan(RESPONSE[i - 1].speed); }
    expect(RESPONSE[5].units.armor).toBeGreaterThan(0);
  });
});
