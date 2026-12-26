import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Animator, stance } from '../src/foot/animate';
import { B, Figure } from '../src/foot/figure';
import { PLAYER } from '../src/foot/outfits';

const LIMBS = [B.armL, B.foreL, B.armR, B.foreR, B.thighL, B.shinL, B.thighR, B.shinR, B.footL, B.footR];
const setup = () => {
  const fig = new Figure(PLAYER); const anim = new Animator(); const s = stance();
  s.swimming = true; s.grounded = false;
  anim.snap(s);
  let dips = 0;
  const run = (sec: number, v: number, each?: () => void) => {
    s.vz = v;
    for (let i = 0; i < sec * 60; i++) { anim.update(fig, s, 1 / 60); if (anim.dip) { dips++; anim.dip = 0; } each?.(); }
  };
  /** 这段时间里四肢关节转过的最大角度 */
  const motion = (sec: number, v: number) => {
    const from = LIMBS.map((b) => fig.bones[b].quaternion.clone()); let far = 0;
    run(sec, v, () => LIMBS.forEach((b, i) => { far = Math.max(far, fig.bones[b].quaternion.angleTo(from[i])); }));
    return far;
  };
  const at = (b: number) => { fig.root.position.set(0, anim.sink, anim.shift); fig.root.updateMatrixWorld(true); return fig.bones[b].getWorldPosition(new Vector3()); };
  return { fig, anim, run, motion, at, get dips() { return dips; } };
};

test('停在水里时四肢不动，只随水面轻轻起伏', () => {
  const p = setup();
  p.run(3, 0);
  let lo = 9; let hi = -9;
  expect(p.motion(6, 0)).toBeLessThan(0.02);
  p.run(6, 0, () => { lo = Math.min(lo, p.anim.sink); hi = Math.max(hi, p.anim.sink); });
  expect(hi - lo).toBeGreaterThan(0.02);
  expect(hi - lo).toBeLessThan(0.08);
  expect(p.dips).toBe(0);
  // 水面在脚底上方 1.32 米：头露出来，手在水面附近
  expect(p.at(B.head).y).toBeGreaterThan(1.32);
  for (const h of [B.handL, B.handR]) expect(Math.abs(p.at(h).y - 1.32)).toBeLessThan(0.14);
});
test('游起来手脚按速度划，停下一秒多就恢复漂浮', () => {
  const p = setup();
  p.run(2, 1.9);
  expect(p.motion(2, 1.9)).toBeGreaterThan(1);
  const slow = p.dips; p.run(4, 1.9); const a = p.dips - slow; p.run(4, 2.7); const b = p.dips - slow - a;
  // 四秒里两手一共入水六到九次，冲刺时更快
  expect(a).toBeGreaterThanOrEqual(6);
  expect(b).toBeGreaterThan(a);
  expect(b).toBeLessThanOrEqual(11);
  // 移臂的手高过水面，划水的手在水下
  let top = -9; let low = 9;
  p.run(2, 1.9, () => { const y = p.at(B.handL).y; top = Math.max(top, y); low = Math.min(low, y); });
  expect(top).toBeGreaterThan(1.45);
  expect(low).toBeLessThan(1.05);
  const n = p.dips;
  p.run(1.8, 0);
  expect(p.motion(3, 0)).toBeLessThan(0.06);
  expect(p.dips).toBe(n);
});
