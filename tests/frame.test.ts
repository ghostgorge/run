import { expect, test } from 'vitest';
import { arrange, type Insets } from '../src/core/frame';

const none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const phone = { phone: true, toy: true, sdk: null, env: none };

test('电脑上的普通网页版不缩放、不旋转', () => {
  for (const [w, h] of [[1366, 768], [1920, 1080], [900, 1400], [700, 500]]) expect(arrange(w, h, { phone: false, toy: false, sdk: null, env: none })).toMatchObject({ w, h, k: 1, uw: w, uh: h, turned: false });
});
test('Toy 版在电脑上窗口越大界面越大', () => {
  const k = (w: number, h: number) => arrange(w, h, { phone: false, toy: true, sdk: null, env: none }).k;
  expect(k(1366, 768)).toBe(1);
  expect(k(1920, 1080)).toBeGreaterThan(1.35);
  expect(k(2560, 1440)).toBeGreaterThan(1.8);
  expect(k(1000, 600)).toBe(1);
});
test('手机竖着拿：画面转成横的，留给界面的地方和横着拿一样', () => {
  const a = arrange(390, 844, phone); const b = arrange(844, 390, phone);
  expect(a.turned).toBe(true);
  expect(b.turned).toBe(false);
  expect([a.w, a.h, a.k]).toEqual([b.w, b.h, b.k]);
});
test('各种手机上界面都不小于设计尺寸，字不会小得看不清', () => {
  for (const [w, h] of [[640, 360], [568, 320], [667, 375], [844, 390], [932, 430], [915, 412], [1024, 768], [1180, 820]]) {
    const f = arrange(w, h, phone);
    expect(f.uw).toBeGreaterThanOrEqual(759.9);
    expect(f.uh).toBeGreaterThanOrEqual(429.9);
    expect(f.k).toBeGreaterThan(0.7);
  }
  expect(arrange(390, 430, phone)).toMatchObject({ turned: false });
  expect(arrange(390, 430, phone).k).toBeGreaterThan(0.8);
});
test('B 站胶囊：横屏在右上角，竖着拿转过来以后在左上角', () => {
  const a = arrange(844, 390, { ...phone, sdk: { top: 44, right: 47, bottom: 21, left: 47 } });
  expect(a.safe.top).toBe(0);
  expect(a.safe.left * a.k).toBeCloseTo(47);
  expect(a.cap).toMatchObject({ corner: 'tr' });
  expect(a.cap.h * a.k).toBeCloseTo(46);
  const b = arrange(390, 844, { ...phone, sdk: { top: 91, right: 0, bottom: 34, left: 0 } });
  expect(b.cap.corner).toBe('tl');
  expect(b.safe.left * b.k).toBeCloseTo(47);
  expect(b.safe.right * b.k).toBeCloseTo(34);
  expect(arrange(844, 390, phone).cap.corner).toBe('');
  expect(arrange(844, 390, { ...phone, sdk: none, clear: true }).cap.corner).toBe('');
});
