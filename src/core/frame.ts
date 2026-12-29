import { PHONE, TOY } from './device';

/**
 * 画框：游戏画面和界面实际占的那块地方。
 * 手机竖着拿时把整个画面转成横的；界面按统一的设计尺寸排版，再整体等比缩放。
 * 普通网页版在电脑上不缩放、不旋转，和窗口一样大。
 */
export interface Insets { top: number; right: number; bottom: number; left: number }
export interface Layout {
  /** 画面宽高（横过来以后的，CSS 像素） */
  w: number; h: number;
  /** 界面放大多少；界面自己的宽高 = 画面宽高 / k */
  k: number; uw: number; uh: number;
  /** 竖着拿：画面顺时针转了 90 度 */
  turned: boolean;
  /** 界面四周要让开的距离（界面像素） */
  safe: Insets;
  /** B 站右上角的胶囊按钮压住哪个角、多宽多高（界面像素） */
  cap: { corner: '' | 'tr' | 'tl'; w: number; h: number };
}

/** 手机界面按这个高度、宽度设计 */
const TALL = 430; const WIDE = 760;
/** 半屏这类接近方形的窗口，按这个尺寸设计 */
const SLIM = 460; const SLIM_TALL = 470;
/** 胶囊约 87 × 32，连同外边距 */
const CAP_W = 104; const CAP_H = 46;

export interface Container { phone: boolean; toy: boolean; /** 平台报的安全区；没有时用系统自己的 */ sdk: Insets | null; env: Insets; /** 平台已经把内容整个让开了，没有东西压着画面 */ clear?: boolean }

/** 由窗口大小和安全区算出画框 */
export function arrange(W: number, H: number, c: Container): Layout {
  const turned = c.phone && H > W * 1.18;
  const w = turned ? H : W; const h = turned ? W : H;
  let k = 1;
  if (c.phone) {
    k = Math.min(h / TALL, w / WIDE);
    if (k < 0.72) k = Math.max(k, Math.min(w / SLIM, h / SLIM_TALL));
    // 平板上放大得慢一些，按键才不会大得离谱
    if (k > 1) k = 1 + (k - 1) * 0.6;
  } else if (c.toy) k = Math.min(3, Math.max(1, Math.min(W / 1366, H / 768)));
  const p = c.sdk ?? c.env;
  const safe: Insets = { ...p };
  const cap: Layout['cap'] = { corner: '', w: 0, h: 0 };
  // 有平台报的安全区，才说明在 B 站 App 里，右上角有胶囊
  const covered = c.phone && !!c.sdk && !c.clear;
  // 竖屏时 top 可能已经把胶囊算进去了；只有状态栏时最高六十出头
  const bar = covered && p.top >= 64 ? p.top - 44 : p.top;
  if (turned) {
    Object.assign(safe, { left: bar, top: p.right, right: p.bottom, bottom: p.left });
    if (covered) Object.assign(cap, { corner: 'tl', w: CAP_H, h: CAP_W + p.right });
  } else if (covered) {
    const lying = W > H * 1.18;
    safe.top = lying ? 0 : bar;
    Object.assign(cap, { corner: 'tr', w: CAP_W, h: Math.max(p.top, (lying ? 0 : bar) + CAP_H) - safe.top });
  }
  for (const s of ['top', 'right', 'bottom', 'left'] as const) safe[s] /= k;
  cap.w /= k; cap.h /= k;
  return { w, h, k, uw: w / k, uh: h / k, turned, safe, cap };
}

const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
/** 当前的画框；浏览器以外（测试）给一个固定大小 */
export const frame: Layout = arrange(typeof innerWidth === 'number' ? innerWidth : 1280, typeof innerHeight === 'number' ? innerHeight : 720, { phone: PHONE, toy: TOY, sdk: null, env: NONE });
let sdk: Insets | null = null;
let clear = false;
let probe: HTMLElement | null = null;

/** 系统自己报的安全区（刘海、底部横条） */
function system(): Insets {
  if (!PHONE) return NONE;
  if (!probe) {
    probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
    document.body.append(probe);
  }
  const s = getComputedStyle(probe);
  const n = (v: string) => parseFloat(v) || 0;
  return { top: n(s.paddingTop), right: n(s.paddingRight), bottom: n(s.paddingBottom), left: n(s.paddingLeft) };
}

/** 平台报来新的安全区 */
export function setSafe(a: Partial<Insets> | null, open = false) {
  const n = (v: unknown) => (typeof v === 'number' && v > 0 && v < 400 ? Math.ceil(v) : 0);
  sdk = a && { top: n(a.top), right: n(a.right), bottom: n(a.bottom), left: n(a.left) };
  clear = open;
  dispatchEvent(new Event('resize'));
}

/** 重新量一遍，把画布和界面摆好 */
export function fit(stage: HTMLElement, ui: HTMLElement) {
  Object.assign(frame, arrange(innerWidth, innerHeight, { phone: PHONE, toy: TOY, sdk, env: system(), clear }));
  if (!PHONE && !TOY) return;
  const { w, h, k, uw, uh, turned, safe, cap } = frame;
  const spin = turned ? `translateX(${h}px) rotate(90deg)` : '';
  Object.assign(stage.style, turned ? { inset: '0 auto auto 0', width: `${w}px`, height: `${h}px`, transformOrigin: '0 0', transform: spin } : { inset: '', width: '', height: '', transformOrigin: '', transform: '' });
  Object.assign(ui.style, { inset: '0 auto auto 0', width: `${uw}px`, height: `${uh}px`, transformOrigin: '0 0', transform: `${spin} scale(${k})` });
  const v = { '--st': safe.top, '--sr': safe.right, '--sb': safe.bottom, '--sl': safe.left, '--cr': cap.corner === 'tr' ? cap.w : 0, '--crh': cap.corner === 'tr' ? cap.h : 0, '--cl': cap.corner === 'tl' ? cap.w : 0, '--clh': cap.corner === 'tl' ? cap.h : 0 };
  for (const [a, b] of Object.entries(v)) ui.style.setProperty(a, `${b.toFixed(1)}px`);
  ui.classList.toggle('phone', PHONE);
  ui.classList.toggle('turned', turned);
  ui.classList.toggle('capped', cap.corner === 'tr');
  ui.classList.toggle('slim', PHONE && uw < 640);
  ui.classList.toggle('roomy', PHONE && uh > 520 && uw >= 640);
}

/** 窗口一变就重新摆好。手机转屏时，系统报的大小和安全区会晚一点才对，所以过后再量几次 */
export function watch(stage: HTMLElement, ui: HTMLElement) {
  let late = 0;
  const now = () => { const e = system(); return [innerWidth, innerHeight, e.top, e.right, e.bottom, e.left].join(); };
  let seen = '';
  const again = (n: number) => { clearTimeout(late); if (PHONE) late = window.setTimeout(() => { if (now() !== seen) dispatchEvent(new Event('resize')); else if (n > 1) again(n - 1); }, 260); };
  const go = () => { fit(stage, ui); seen = now(); again(4); };
  addEventListener('resize', go);
  addEventListener('orientationchange', () => again(4));
  go();
}

/** 手指在窗口里的位置换算成界面坐标 */
export function toUi(x: number, y: number): [number, number] {
  const { turned, h, k } = frame;
  return turned ? [y / k, (h - x) / k] : [x / k, y / k];
}
