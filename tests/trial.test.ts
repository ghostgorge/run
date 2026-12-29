import { describe, expect, it } from 'vitest';
import { score, Trial, TRIAL_TIME } from '../src/game/Trial';
import { Chase, buildCity } from './city';

describe('自动试驾', () => {
  it('成绩：平均帧数、最卡的 5%、卡住次数', () => {
    const run = (ms: number, n: number, bad = 0, slow = 200) => score([...Array<number>(n - bad).fill(ms), ...Array<number>(bad).fill(slow)]);
    expect(run(16.7, 1000).verdict).toBe('smooth');
    expect(run(33.4, 1000).verdict).toBe('smooth');
    // 平均够 30 帧，但十帧里就有一帧很慢，不能算流畅
    expect(run(22, 1000, 100, 60).verdict).toBe('ok');
    expect(run(38, 1000).verdict).toBe('ok');
    expect(run(60, 1000).verdict).toBe('slow');
    expect(score([]).verdict).toBe('slow');
    const r = run(20, 1000, 3);
    expect(r.hitches).toBe(3);
    expect(r.low).toBeCloseTo(50);
  });
  it('车能自己开满全程，不会停在原地', async () => {
    const c = new Chase(await buildCity(), 'sport', 'r2-r3', 0.45);
    let saved = 0; let dist = 0; let slow = 0;
    const t = new Trial(c.player, c.city.graph, () => c.traffic.cars.map((q) => q.nowPos), () => { saved++; });
    for (let i = 0; !t.done && i < TRIAL_TIME * 60 + 5; i++) { c.step(t.drive()); t.frame(1000 / 60); dist += c.player.vel.length() / 60; if (i > 120 && c.player.vel.length() < 1) slow++; }
    c.dispose();
    expect(t.done).toBe(true);
    expect(saved).toBe(0);
    expect(dist).toBeGreaterThan(450);
    expect(slow / 60).toBeLessThan(6);
    // 切到别的 App 再回来，中间不计时
    const n = t.frames.length;
    t.frame(60000);
    expect(t.frames.length).toBe(n);
  }, 60_000);
});
