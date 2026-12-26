import { CanvasTexture, LinearSRGBColorSpace, RepeatWrapping, SRGBColorSpace } from 'three';
import { clamp, fbm, makeRng, noise2, pick, range, type Rng, smoothstep } from '../core/math';
import { baseHeight, CITY_X, MOUNTAIN, riverDistance, riverHalf, riverX, WORLD_HALF, type RoadKind } from './layout';
import type { RoadNetwork } from './network';
import type { Terrain } from './terrain';
import type { Field } from './fields';

/** 全部贴图都在启动时用画布绘制，不依赖任何外部素材 */

type Ctx = CanvasRenderingContext2D;
export function canvas(w: number, h: number): [HTMLCanvasElement, Ctx] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: false })!];
}
export function texture(c: HTMLCanvasElement, opts: { srgb?: boolean; repeat?: boolean; aniso?: number } = {}) {
  const t = new CanvasTexture(c);
  t.colorSpace = opts.srgb === false ? LinearSRGBColorSpace : SRGBColorSpace;
  if (opts.repeat !== false) t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = opts.aniso ?? 8;
  return t;
}
const FONT = '"Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';

// ───────────────────────── 路面 ─────────────────────────

function speckle(ctx: Ctx, w: number, h: number, r: Rng, n: number, colors: string[], size = 1.6) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = pick(r, colors);
    ctx.fillRect(r() * w, r() * h, 0.6 + r() * size, 0.6 + r() * size);
  }
}
/** 可平铺的软斑块 */
function blotch(ctx: Ctx, w: number, h: number, r: Rng, n: number, color: string, r0: number, r1: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = r() * h;
    const rad = range(r, r0, r1);
    for (const ox of [-w, 0, w]) for (const oy of [-h, 0, h]) {
      if (x + ox < -rad || x + ox > w + rad || y + oy < -rad || y + oy > h + rad) continue;
      const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
      g.addColorStop(0, color);
      g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
      ctx.fillStyle = g;
      ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
    }
  }
}
function asphaltBase(ctx: Ctx, w: number, h: number, seed: number, tone: string) {
  const r = makeRng(seed);
  ctx.fillStyle = tone;
  ctx.fillRect(0, 0, w, h);
  blotch(ctx, w, h, r, 22, 'rgba(24,23,24,0.07)', w * 0.04, w * 0.16);
  blotch(ctx, w, h, r, 20, 'rgba(190,185,175,0.05)', w * 0.05, w * 0.2);
  speckle(ctx, w, h, r, (w * h) / 26, ['rgba(255,250,240,0.10)', 'rgba(0,0,0,0.16)', 'rgba(160,160,165,0.12)']);
  ctx.strokeStyle = 'rgba(15,15,18,0.35)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 5; i++) {
    let x = r() * w;
    let y = r() * h;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 9; k++) { x += range(r, -14, 14); y += range(r, 4, 22); ctx.lineTo(x, y); }
    ctx.stroke();
  }
  return r;
}
const TONE = { asphalt: '#605f61', old: '#6b6762', highway: '#5a5a5e' };

export function roadTexture(kind: RoadKind, width: number) {
  const W = kind === 'highway' ? 1024 : 512;
  const H = 512; // 对应 16 米
  const [c, ctx] = canvas(W, H);
  if (kind === 'dirt') {
    dirt(ctx, W, H, 77, true);
    return texture(c, { aniso: 16 });
  }
  const r = asphaltBase(ctx, W, H, 11 + kind.length, kind === 'highway' || kind === 'ramp' ? TONE.highway : kind === 'lane' || kind === 'village' ? TONE.old : TONE.asphalt);
  const px = W / width;
  const X = (lat: number) => (lat + width / 2) * px;
  // 车轮碾压痕迹
  const wear = (lat: number) => {
    const g = ctx.createLinearGradient(X(lat - 0.55), 0, X(lat + 0.55), 0);
    g.addColorStop(0, 'rgba(18,18,22,0)');
    g.addColorStop(0.5, 'rgba(18,18,22,0.17)');
    g.addColorStop(1, 'rgba(18,18,22,0)');
    ctx.fillStyle = g;
    ctx.fillRect(X(lat - 0.55), 0, 1.1 * px, H);
  };
  const line = (lat: number, w: number, color: string, dash?: [number, number]) => {
    ctx.fillStyle = color;
    if (!dash) ctx.fillRect(X(lat) - (w * px) / 2, 0, w * px, H);
    else for (let y = 0; y < 16; y += dash[0] + dash[1]) ctx.fillRect(X(lat) - (w * px) / 2, (y / 16) * H, w * px, (dash[0] / 16) * H);
  };
  const WHITE = 'rgba(238,236,226,0.88)';
  const YELLOW = 'rgba(240,186,56,0.92)';
  const lanes: number[] = [];
  if (kind === 'highway') {
    for (const s of [-1, 1]) {
      for (let k = 0; k < 3; k++) lanes.push(s * (1.35 + 1.875 + k * 3.75));
      line(s * 0.95, 0.16, YELLOW);
      for (let k = 1; k < 3; k++) line(s * (1.35 + k * 3.75), 0.16, WHITE, [5, 11]);
      line(s * (1.35 + 11.25 + 0.1), 0.18, WHITE);
    }
  } else if (kind === 'ramp') {
    lanes.push(0);
    line(-width / 2 + 0.55, 0.16, WHITE);
    line(width / 2 - 0.55, 0.16, WHITE);
  } else if (kind === 'avenue') {
    for (const s of [-1, 1]) {
      lanes.push(s * 1.95, s * 5.4);
      line(s * 0.14, 0.12, YELLOW);
      line(s * 3.65, 0.14, WHITE, [4, 4]);
      line(s * 7.35, 0.13, WHITE);
    }
  } else if (kind === 'street') {
    lanes.push(-2.3, 2.3);
    line(0, 0.14, YELLOW, [4, 4]);
    for (const s of [-1, 1]) line(s * 4.75, 0.12, WHITE);
  } else if (kind === 'country' || kind === 'mountain') {
    lanes.push(-2.1, 2.1);
    if (kind === 'mountain') { line(-0.13, 0.12, YELLOW); line(0.13, 0.12, YELLOW); } else line(0, 0.14, YELLOW, [4, 4]);
    for (const s of [-1, 1]) line(s * (width / 2 - 0.35), 0.13, WHITE);
  } else lanes.push(-1.8, 1.8);
  for (const l of lanes) { wear(l - 0.8); wear(l + 0.8); }
  // 旧标线的斑驳
  speckle(ctx, W, H, r, (W * H) / 60, ['rgba(70,70,76,0.35)', 'rgba(60,60,64,0.3)'], 2);
  return texture(c, { aniso: 16 });
}

export function asphaltTexture() {
  const [c, ctx] = canvas(512, 512);
  asphaltBase(ctx, 512, 512, 5, TONE.asphalt);
  return texture(c, { aniso: 16 });
}
function dirt(ctx: Ctx, W: number, H: number, seed: number, ruts: boolean) {
  const r = makeRng(seed);
  ctx.fillStyle = '#9a7b52';
  ctx.fillRect(0, 0, W, H);
  blotch(ctx, W, H, r, 40, 'rgba(92,66,38,0.28)', 20, 90);
  blotch(ctx, W, H, r, 30, 'rgba(206,178,130,0.24)', 20, 90);
  if (ruts) {
    for (const x of [0.27, 0.73]) {
      const g = ctx.createLinearGradient(W * (x - 0.09), 0, W * (x + 0.09), 0);
      g.addColorStop(0, 'rgba(70,48,28,0)'); g.addColorStop(0.5, 'rgba(70,48,28,0.5)'); g.addColorStop(1, 'rgba(70,48,28,0)');
      ctx.fillStyle = g;
      ctx.fillRect(W * (x - 0.09), 0, W * 0.18, H);
    }
    blotch(ctx, W, H, r, 0, 'rgba(0,0,0,0)', 1, 2);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = pick(r, ['rgba(112,124,58,0.5)', 'rgba(136,140,70,0.45)']);
      ctx.fillRect(W * 0.5 + (r() - 0.5) * W * 0.2, r() * H, 2 + r() * 5, 3 + r() * 9);
    }
  }
  speckle(ctx, W, H, r, (W * H) / 40, ['rgba(60,42,24,0.4)', 'rgba(225,204,165,0.35)'], 3);
}
export function dirtTexture() {
  const [c, ctx] = canvas(512, 512);
  dirt(ctx, 512, 512, 78, false);
  return texture(c);
}
export function sidewalkTexture(): { map: CanvasTexture; relief: HTMLCanvasElement } {
  const [c, ctx] = canvas(512, 512); // 3 米
  const [hc, hx] = canvas(512, 512);
  const r = makeRng(3);
  hx.fillStyle = 'rgb(70,70,70)'; hx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = '#7f776b'; ctx.fillRect(0, 0, 512, 512);
  // 人字错缝的长条砖，每两行夹一道深色
  const bw = 512 / 6; const bh = 512 / 12;
  for (let j = 0; j < 12; j++) for (let i = -1; i < 7; i++) {
    const x = i * bw + (j % 2 ? bw / 2 : 0);
    const v = range(r, -12, 12);
    const dark = j % 6 === 0;
    ctx.fillStyle = dark ? `rgb(${128 + v},${112 + v},${100 + v})` : `rgb(${183 + v},${175 + v},${162 + v})`;
    const at = (q: number) => { ctx.fillRect(q + 1.6, j * bh + 1.6, bw - 3.2, bh - 3.2); const h = 150 + v; hx.fillStyle = `rgb(${h},${h},${h})`; hx.fillRect(q + 2, j * bh + 2, bw - 4, bh - 4); };
    at(x);
  }
  speckle(ctx, 512, 512, r, 5000, ['rgba(60,56,50,0.12)', 'rgba(255,250,240,0.14)']);
  blotch(ctx, 512, 512, r, 10, 'rgba(60,52,44,0.1)', 30, 120);
  return { map: texture(c), relief: hc };
}
export function concreteTexture() {
  const [c, ctx] = canvas(256, 256); // 6 米
  const r = makeRng(8);
  ctx.fillStyle = '#efece6';
  ctx.fillRect(0, 0, 256, 256);
  blotch(ctx, 256, 256, r, 18, 'rgba(120,112,100,0.16)', 16, 60);
  speckle(ctx, 256, 256, r, 2600, ['rgba(90,84,76,0.12)', 'rgba(255,255,255,0.2)']);
  ctx.fillStyle = 'rgba(90,84,76,0.28)';
  ctx.fillRect(0, 0, 2, 256);
  ctx.fillRect(0, 128, 256, 1.5);
  return texture(c);
}

// ───────────────────────── 楼面 ─────────────────────────

export interface FacadeMaps { map: CanvasTexture; rough: CanvasTexture; glow: CanvasTexture; relief: HTMLCanvasElement }
export type FacadeStyle = 'glass' | 'office' | 'resid' | 'brick' | 'plaster' | 'metal';

/** 8 开间 × 8 层，每格 3.2 × 3.3 米 */
export function facadeTexture(style: FacadeStyle): FacadeMaps {
  const S = 1024;
  const [c, ctx] = canvas(S, S);
  const [rc, rx] = canvas(512, 512);
  const [gc, gx] = canvas(512, 512);
  const [hc, hx] = canvas(S, S);
  const r = makeRng(style.length * 97 + style.charCodeAt(0));
  rx.scale(0.5, 0.5);
  gx.scale(0.5, 0.5);
  // 红：玻璃（1 透明，0.6 拉着窗帘）；绿：粗糙度；蓝：金属度
  const surf = (x: number, y: number, w: number, h: number, rough: number, metal: number, glass = 0) => {
    rx.fillStyle = `rgb(${Math.round(glass * 255)},${Math.round(rough * 255)},${Math.round(metal * 255)})`;
    rx.fillRect(x, y, w, h);
  };
  /** 高低：128 为墙面，越大越凸 */
  const relief = (x: number, y: number, w: number, h: number, v: number) => { hx.fillStyle = `rgb(${v},${v},${v})`; hx.fillRect(x, y, w, h); };
  /** 凸出的构件：颜色、起伏、下方阴影一起画 */
  const slab = (x: number, y: number, w: number, h: number, color: string, v = 215, shade = 0.3) => {
    ctx.fillStyle = `rgba(30,24,20,${shade})`; ctx.fillRect(x, y + h, w, 5);
    ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(x, y, w, 2);
    relief(x, y, w, h, v);
    surf(x, y, w, h, 0.85, 0);
  };
  surf(0, 0, S, S, 0.86, 0);
  relief(0, 0, S, S, 128);
  gx.fillStyle = '#000';
  gx.fillRect(0, 0, S, S);
  const n = 8;
  const q = S / n;
  const wall = { glass: '#8fa6b4', office: '#e0d8ca', resid: '#ece2d2', brick: '#a85a42', plaster: '#f2ebdc', metal: '#c3cbd0' }[style];
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, S, S);
  blotch(ctx, S, S, r, 30, 'rgba(70,60,50,0.08)', 60, 200);
  if (style === 'brick') {
    relief(0, 0, S, S, 104);
    ctx.fillStyle = 'rgba(214,196,176,0.55)';
    ctx.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 8) for (let x = (y / 8) % 2 ? -12 : 0; x < S; x += 24) {
      const v = range(r, -20, 20);
      ctx.fillStyle = `rgb(${158 + v},${82 + v * 0.7},${60 + v * 0.5})`;
      ctx.fillRect(x + 1, y + 1, 22, 6.4);
      relief(x + 1, y + 1, 22, 6.4, 132 + v * 0.4);
    }
  }
  if (style === 'metal') {
    for (let x = 0; x < S; x += 16) {
      ctx.fillStyle = 'rgba(40,50,58,0.2)'; ctx.fillRect(x, 0, 5, S);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(x + 7, 0, 4, S);
      relief(x, 0, 6, S, 70); relief(x + 6, 0, 2, S, 110); relief(x + 8, 0, 5, S, 170);
    }
    surf(0, 0, S, S, 0.5, 0.35);
    ctx.fillStyle = 'rgba(120,60,30,0.12)';
    for (let i = 0; i < 40; i++) ctx.fillRect(r() * S, r() * S, 3 + r() * 6, 30 + r() * 120);
    return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc), relief: hc };
  }
  // 雨水从窗台两端往下淌出的水痕
  const streak = (x: number, y: number) => { const g = ctx.createLinearGradient(0, y, 0, y + 46); g.addColorStop(0, 'rgba(60,52,44,0.24)'); g.addColorStop(1, 'rgba(60,52,44,0)'); ctx.fillStyle = g; ctx.fillRect(x, y, 5, 46); };
  const pane = (x: number, y: number, w: number, h: number, lit: boolean) => {
    const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
    const v = r();
    const l = style === 'glass' ? 20 : 0;
    g.addColorStop(0, `hsl(${200 + v * 14},${24 + v * 8}%,${40 + v * 12 + l}%)`);
    g.addColorStop(1, `hsl(${206 + v * 10},24%,${26 + v * 8 + l}%)`);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    surf(x, y, w, h, 0.08, style === 'glass' ? 0.9 : 0, 1);
    relief(x, y, w, h, style === 'glass' ? 120 : 62);
    if (lit) { gx.fillStyle = '#fff'; gx.fillRect(x, y, w, h); }
    if (style !== 'glass' && r() < 0.42) {
      const cw = w * range(r, 0.2, 0.5);
      const hue = pick(r, ['238,226,204', '206,130,104', '128,156,166', '214,196,150', '236,236,230']);
      ctx.fillStyle = `rgb(${hue})`;
      ctx.fillRect(x, y, cw, h);
      for (let k = 0; k < cw; k += 7) { ctx.fillStyle = 'rgba(40,30,24,0.2)'; ctx.fillRect(x + k, y, 3, h); }
      surf(x, y, cw, h, 0.12, 0, 0.6);
    }
  };
  const frame = (x: number, y: number, w: number, h: number, t: number, color: string, bars: [number, number]) => {
    ctx.fillStyle = color;
    const bar = (bx: number, by: number, bw: number, bh: number) => { ctx.fillRect(bx, by, bw, bh); relief(bx, by, bw, bh, 150); surf(bx, by, bw, bh, 0.5, 0); };
    bar(x, y, w, t); bar(x, y + h - t, w, t); bar(x, y, t, h); bar(x + w - t, y, t, h);
    for (let k = 1; k <= bars[0]; k++) bar(x + (w * k) / (bars[0] + 1) - t * 0.35, y, t * 0.7, h);
    for (let k = 1; k <= bars[1]; k++) bar(x, y + (h * k) / (bars[1] + 1) - t * 0.35, w, t * 0.7);
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * q;
    const y = j * q;
    const lit = r() < 0.11;
    if (style === 'glass') {
      pane(x, y, q, q, r() < 0.05);
      ctx.fillStyle = 'rgba(96,116,130,0.95)'; ctx.fillRect(x, y + q - 24, q, 24); surf(x, y + q - 24, q, 24, 0.22, 0.85); relief(x, y + q - 24, q, 24, 128);
      for (const [bx, by, bw, bh] of [[x, y, 5, q], [x + q / 2 - 1.5, y, 3, q], [x, y + q - 26, q, 3], [x, y + q - 3, q, 3]]) { ctx.fillStyle = 'rgb(196,208,216)'; ctx.fillRect(bx, by, bw, bh); relief(bx, by, bw, bh, 190); surf(bx, by, bw, bh, 0.35, 0.6); }
    } else if (style === 'office') {
      pane(x + 16, y + 20, q - 32, 78, lit);
      frame(x + 14, y + 18, q - 28, 82, 4, '#3b3d40', [2, 0]);
      slab(x + 8, y + 100, q - 16, 7, '#d6ccbc');
      slab(x, y, 8, q, '#d2c8b8', 200, 0);
      slab(x, y + q - 8, q, 6, '#cabfae', 190, 0.18);
      if (r() < 0.4) streak(x + 12, y + 108);
    } else if (style === 'resid') {
      if (i % 2 === 0) {
        // 阳台门窗；栏板由真实几何体给出
        pane(x + 14, y + 14, q - 22, 102, lit);
        frame(x + 12, y + 12, q - 18, 106, 5, '#e9e7e0', [2, 0]);
      } else {
        pane(x + 30, y + 24, q - 60, 68, lit);
        frame(x + 28, y + 22, q - 56, 72, 5, '#f1efe8', [1, 0]);
        slab(x + 24, y + 95, q - 48, 6, '#d9cebc');
        if (r() < 0.5) streak(x + 26, y + 101);
      }
      slab(x, y + q - 6, q, 5, '#dacfbd', 180, 0.14);
    } else if (style === 'brick') {
      pane(x + 34, y + 20, q - 68, 78, lit);
      frame(x + 32, y + 18, q - 64, 82, 5, '#efe8d8', [1, 1]);
      slab(x + 26, y + 100, q - 52, 8, '#e4dac6');
      slab(x + 28, y + 8, q - 56, 9, '#dccfb8', 200);
      if (r() < 0.5) streak(x + 28, y + 108);
    } else {
      // 白墙木窗
      if (r() < 0.8) {
        pane(x + 36, y + 32, q - 72, 60, lit);
        frame(x + 34, y + 30, q - 68, 64, 6, '#6e4a30', [3, 1]);
        slab(x + 30, y + 94, q - 60, 6, '#7c5638');
        if (r() < 0.5) for (const sx of [x + 12, x + q - 34]) { ctx.fillStyle = '#7a5136'; ctx.fillRect(sx, y + 32, 20, 60); relief(sx, y + 32, 20, 60, 180); for (let k = 0; k < 9; k++) { ctx.fillStyle = 'rgba(40,24,14,0.4)'; ctx.fillRect(sx + 3, y + 36 + k * 6, 14, 2); relief(sx + 3, y + 36 + k * 6, 14, 2, 140); } }
      }
      slab(x, y + q - 7, q, 7, '#8a664a', 200, 0.1);
    }
  }
  return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc), relief: hc };
}

/** 街景里的字一律英文，和界面语言无关 */
const SHOPS: [string, string, string][] = [
  ['MINI MART', '#1f7a4d', '#fff'], ['BURGER BAR', '#b3261e', '#ffe08a'], ['NET CAFE', '#1b2a49', '#6fe3ff'], ['PHARMACY', '#fff', '#13824a'],
  ['BARBER', '#23262b', '#f3f0e6'], ['COFFEE', '#f3c7cf', '#7a2540'], ['HARDWARE', '#e8b21e', '#1e1e1e'], ['STEAKHOUSE', '#8f1414', '#ffd35c'],
  ['PHONE FIX', '#1558b0', '#fff'], ['GROCERY', '#2f8f3a', '#fff'], ['BBQ GRILL', '#2a1712', '#ff9a3c'], ['MOTEL', '#5a1f4d', '#ffd9a0'],
  ['TIRES & LUBE', '#d9480f', '#fff'], ['JUICE BAR', '#ffd84a', '#1d6b2b'], ['BOOKSHOP', '#3f4a3c', '#efe6cf'], ['BAKERY', '#fff4dc', '#b3261e'],
];
/** 底商：每行 8 间，每间 4 × 4 米；玻璃后面的店堂由着色器画 */
export function shopTexture(): FacadeMaps {
  const [c, ctx] = canvas(2048, 512);
  const [rc, rx] = canvas(1024, 256);
  const [gc, gx] = canvas(1024, 256);
  const [hc, hx] = canvas(2048, 512);
  rx.scale(0.5, 0.5);
  gx.scale(0.5, 0.5);
  rx.fillStyle = 'rgb(0,215,0)';
  rx.fillRect(0, 0, 2048, 512);
  gx.fillStyle = '#000';
  gx.fillRect(0, 0, 2048, 512);
  hx.fillStyle = 'rgb(128,128,128)';
  hx.fillRect(0, 0, 2048, 512);
  const r = makeRng(41);
  const put = (x: number, y: number, w: number, h: number, color: string, v: number, surf: string) => {
    ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
    hx.fillStyle = `rgb(${v},${v},${v})`; hx.fillRect(x, y, w, h);
    rx.fillStyle = surf; rx.fillRect(x, y, w, h);
  };
  SHOPS.forEach(([name, bg, fg], k) => {
    const x = (k % 8) * 256;
    const y = Math.floor(k / 8) * 256;
    put(x, y, 256, 256, pick(r, ['#cfc6b7', '#a89e90', '#b9aa98', '#8f8a84']), 150, 'rgb(0,200,0)');
    const metal = pick(r, ['#2c2f33', '#d8d6cf', '#4a3a2c', '#6c7076']);
    // 橱窗与门
    put(x + 10, y + 86, 236, 162, metal, 170, 'rgb(0,110,120)');
    const door = 1 + Math.floor(r() * 2);
    const cols = [[14, 72], [92, 72], [170, 72]];
    cols.forEach(([cx, cw], q) => {
      put(x + cx, y + 90, cw, 150, '#18211f', 80, 'rgb(255,16,0)');
      if (q === door) { put(x + cx + cw / 2 - 2, y + 90, 4, 150, metal, 170, 'rgb(0,110,120)'); for (const d of [-9, 6]) put(x + cx + cw / 2 + d, y + 158, 3, 34, '#d9dcdd', 220, 'rgb(0,60,230)'); } else {
        put(x + cx, y + 210, cw, 34, metal, 165, 'rgb(0,140,60)');
        // 玻璃上的贴字
        if (r() < 0.75) {
          ctx.fillStyle = pick(r, ['#e23a2c', '#f6f2e6', '#f0b429']); rx.fillStyle = 'rgb(0,150,0)';
          const t = pick(r, ['SALE', 'NEW', 'OPEN', 'TO GO', 'WELCOME', '50% OFF']);
          for (const p of [ctx, rx]) { p.font = `700 30px ${FONT}`; p.textAlign = 'center'; p.textBaseline = 'middle'; p.fillText(t, x + cx + cw / 2, y + 128, cw - 8); }
        }
      }
    });
    // 招牌：凸出的灯箱
    put(x + 4, y + 12, 248, 68, bg, 226, 'rgb(0,90,0)');
    const g = ctx.createLinearGradient(0, y + 12, 0, y + 80);
    g.addColorStop(0, 'rgba(255,255,255,0.16)'); g.addColorStop(0.5, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.22)');
    ctx.fillStyle = g; ctx.fillRect(x + 4, y + 12, 248, 68);
    ctx.fillStyle = 'rgba(0,0,0,0.42)'; ctx.fillRect(x + 4, y + 80, 248, 7);
    ctx.strokeStyle = fg; ctx.globalAlpha = 0.5; ctx.lineWidth = 2; ctx.strokeRect(x + 11, y + 19, 234, 54); ctx.globalAlpha = 1;
    for (const p of [ctx, gx, hx]) {
      p.fillStyle = p === hx ? 'rgb(255,255,255)' : fg;
      p.font = `700 58px ${FONT}`;
      p.textAlign = 'center';
      p.textBaseline = 'middle';
      p.fillText(name, x + 128, y + 50, 222);
    }
    gx.fillStyle = bg; gx.globalAlpha = 0.16; gx.fillRect(x + 4, y + 12, 248, 68); gx.globalAlpha = 1;
  });
  return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc), relief: hc };
}
/** 竖招牌：8 块，每块 0.9 × 3.6 米 */
export function bladeTexture() {
  const [c, ctx] = canvas(1024, 512);
  const list: [string, string, string][] = [['HOTEL', '#6b1f16', '#ffd98a'], ['CASINO', '#16324f', '#ffe9c4'], ['LOUNGE', '#5a1746', '#ffc2e4'], ['DINER', '#1d1512', '#ff9d42'], ['DRUGS', '#f4f7f2', '#13824a'], ['ARCADE', '#0f2a3e', '#7fe6ff'], ['PIZZA', '#e7b22a', '#5b1a0e'], ['TATTOO', '#264034', '#f3ecd2']];
  list.forEach(([t, bg, fg], k) => {
    const x = k * 128;
    ctx.fillStyle = bg; ctx.fillRect(x, 0, 128, 512);
    ctx.strokeStyle = fg; ctx.lineWidth = 5; ctx.strokeRect(x + 9, 9, 110, 494);
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    // 整个单词竖着转过来写
    ctx.save(); ctx.translate(x + 66, 256); ctx.rotate(-Math.PI / 2); ctx.scale(1.25, 1);
    ctx.font = `700 112px ${FONT}`; ctx.fillText(t, 0, 6, 370); ctx.restore();
  });
  return texture(c, { repeat: false });
}
export function tileTexture(): { map: CanvasTexture; relief: HTMLCanvasElement } {
  const [c, ctx] = canvas(512, 512); // 4 米
  const [hc, hx] = canvas(512, 512);
  const r = makeRng(23);
  // 小青瓦：一垄凸、一垄凹，逐排叠压
  for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) {
    const v = range(r, -22, 22);
    const cx = x * 32;
    const g = ctx.createLinearGradient(cx, 0, cx + 32, 0);
    const b = 212 + v;
    g.addColorStop(0, `rgb(${b * 0.6},${b * 0.6},${b * 0.6})`); g.addColorStop(0.35, `rgb(${b},${b},${b * 0.98})`); g.addColorStop(0.7, `rgb(${b * 0.86},${b * 0.86},${b * 0.85})`); g.addColorStop(1, `rgb(${b * 0.5},${b * 0.5},${b * 0.5})`);
    ctx.fillStyle = g; ctx.fillRect(cx, y * 32, 32, 32);
    ctx.fillStyle = 'rgba(20,18,16,0.5)'; ctx.fillRect(cx, y * 32 + 28, 32, 4);
    const h = hx.createLinearGradient(cx, 0, cx + 32, 0);
    const t = 90 + (y % 1);
    h.addColorStop(0, `rgb(${t},${t},${t})`); h.addColorStop(0.45, 'rgb(230,230,230)'); h.addColorStop(1, `rgb(${t},${t},${t})`);
    hx.fillStyle = h; hx.fillRect(cx, y * 32, 32, 32);
    hx.fillStyle = 'rgba(0,0,0,0.45)'; hx.fillRect(cx, y * 32 + 28, 32, 4);
  }
  blotch(ctx, 512, 512, r, 14, 'rgba(70,84,50,0.16)', 30, 110);
  return { map: texture(c), relief: hc };
}
/** 2×2 图集：楼顶与路边广告牌 */
export function billboardTexture() {
  const [c, ctx] = canvas(1024, 512);
  const ad = (x: number, y: number, bg: [string, string], big: string, small: string, fg: string) => {
    const g = ctx.createLinearGradient(x, y, x + 512, y + 256);
    g.addColorStop(0, bg[0]); g.addColorStop(1, bg[1]);
    ctx.fillStyle = g;
    ctx.fillRect(x, y, 512, 256);
    ctx.fillStyle = 'rgba(255,255,255,0.13)';
    ctx.beginPath(); ctx.arc(x + 420, y + 70, 120, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(x + 470, y + 200, 80, 0, 7); ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = `700 112px ${FONT}`;
    ctx.fillText(big, x + 30, y + 140, 450);
    ctx.font = `600 46px ${FONT}`;
    ctx.fillText(small, x + 34, y + 204, 440);
    ctx.strokeStyle = 'rgba(20,20,20,0.8)';
    ctx.lineWidth = 8;
    ctx.strokeRect(x + 4, y + 4, 504, 248);
  };
  ad(0, 0, ['#0b6e8f', '#12b0b8'], 'RIDGE WATER', 'One sip to the summit', '#fff');
  ad(512, 0, ['#c02a1d', '#f0672e'], 'KESTREL GT', 'The fastest shadow in town', '#fff6e0');
  ad(0, 256, ['#f1b41c', '#f6d25a'], 'SILVER LAGER', 'See you by the river', '#5b1a0e');
  ad(512, 256, ['#26315f', '#6a3f9c'], 'RADIO 88.6', 'Loud enough for traffic', '#ffe3f1');
  return texture(c, { repeat: false });
}

// ───────────────────────── 地表总图 ─────────────────────────

const mixc = (a: number[], b: number[], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export function groundTexture(net: RoadNetwork, terrain: Terrain, fields: Field[], size = 2048) {
  const B = 1024;
  const [bc, bx] = canvas(B, B);
  const img = bx.createImageData(B, B);
  const d = img.data;
  const scale = (WORLD_HALF * 2) / B;
  const GRASS = [104, 128, 58];
  const GRASS2 = [142, 146, 72];
  const FOREST = [72, 100, 50];
  const ROCK = [138, 128, 114];
  const SAND = [186, 166, 122];
  const MUD = [96, 88, 64];
  const DRY = [172, 156, 92];
  for (let j = 0; j < B; j++) {
    const z = -WORLD_HALF + (j + 0.5) * scale;
    for (let i = 0; i < B; i++) {
      const x = -WORLD_HALF + (i + 0.5) * scale;
      const n = fbm(x / 60, z / 60, 3);
      const n2 = noise2(x / 9, z / 9);
      let c = mixc(GRASS, GRASS2, smoothstep(0.35, 0.68, n));
      c = mixc(c, DRY, smoothstep(0.6, 0.8, noise2(x / 38 + 9, z / 38)) * 0.45);
      const md = Math.hypot(x - MOUNTAIN.x, z - MOUNTAIN.z);
      const edge = Math.max(Math.abs(x), Math.abs(z));
      if (md < MOUNTAIN.r || edge > 960) {
        c = mixc(c, FOREST, 0.75 * Math.max(smoothstep(MOUNTAIN.r, MOUNTAIN.r * 0.75, md), smoothstep(960, 1040, edge)));
      }
      const sl = terrain.slope(x, z);
      const rd = riverDistance(x, z);
      const rh = riverHalf(z);
      if (rd > rh + 22) c = mixc(c, ROCK, smoothstep(0.5, 0.95, sl + (n2 - 0.5) * 0.3));
      if (rd < rh + 26) {
        const h = terrain.height(x, z);
        c = mixc(c, SAND, smoothstep(6, 2, h) * 0.85);
        c = mixc(c, MUD, smoothstep(0.6, -2.5, h));
      }
      const v = (n2 - 0.5) * 16;
      const k = (j * B + i) * 4;
      d[k] = clamp(c[0] + v, 0, 255);
      d[k + 1] = clamp(c[1] + v, 0, 255);
      d[k + 2] = clamp(c[2] + v * 0.7, 0, 255);
      d[k + 3] = 255;
    }
  }
  bx.putImageData(img, 0, 0);

  const [c, ctx] = canvas(size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bc, 0, 0, size, size);
  const k = size / (WORLD_HALF * 2);
  ctx.setTransform(k, 0, 0, k, size / 2, size / 2); // 之后直接用世界坐标作画
  const r = makeRng(99);

  // 农田
  for (const f of fields) {
    ctx.save();
    ctx.translate(f.x, f.z);
    ctx.rotate(-f.yaw);
    const w = f.w;
    const h = f.d;
    const pal: Record<Field['type'], [string, string]> = {
      wheat: ['#d9b45a', '#c49c45'], rape: ['#e6cf3a', '#b9b23a'], paddy: ['#7fa347', '#5f8a3d'], plow: ['#8d6a48', '#77573b'], tea: ['#5d8b3f', '#8b7a4c'],
    };
    const [a, b] = pal[f.type];
    ctx.fillStyle = a;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = b;
    const step = f.type === 'wheat' || f.type === 'rape' ? 3.4 : 4.6;
    for (let y = -h / 2 + 1; y < h / 2 - 1; y += step) ctx.fillRect(-w / 2 + 1, y, w - 2, step * 0.45);
    ctx.strokeStyle = 'rgba(110,96,58,0.8)';
    ctx.lineWidth = 1.8;
    ctx.strokeRect(-w / 2, -h / 2, w, h);
    ctx.restore();
  }

  // 街区铺装
  for (const b of net.blocks) {
    ctx.beginPath();
    b.polygon.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)));
    ctx.closePath();
    const park = isPark(b.cx, b.cz);
    const old = b.cz > 320;
    ctx.fillStyle = park ? '#7d9c4a' : old ? '#a99a82' : b.cz < -230 ? '#9c978c' : '#aba595';
    ctx.fill();
    ctx.save();
    ctx.clip();
    if (park) paintPark(ctx);
    else {
      for (let i = 0; i < b.area / 260; i++) {
        const x = b.cx + (r() - 0.5) * 260;
        const z = b.cz + (r() - 0.5) * 190;
        ctx.fillStyle = r() < 0.4 ? 'rgba(116,142,72,0.55)' : r() < 0.5 ? 'rgba(80,76,70,0.16)' : 'rgba(224,214,194,0.2)';
        ctx.fillRect(x, z, range(r, 4, 18), range(r, 4, 14));
      }
    }
    ctx.restore();
  }

  // 路肩：砂砾色
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const road of net.roads) {
    if (road.spec.sidewalk > 0) continue;
    const s = road.samples;
    for (const [w, col] of [[7, 'rgba(150,134,96,0.35)'], [3.4, 'rgba(158,146,122,0.95)']] as const) {
      ctx.strokeStyle = col;
      ctx.lineWidth = road.spec.width + w;
      ctx.beginPath();
      s.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)));
      if (road.closed) ctx.closePath();
      ctx.stroke();
    }
  }
  // 滨江步道
  ctx.strokeStyle = '#b9ab90';
  ctx.lineWidth = 7;
  ctx.beginPath();
  for (let z = -440; z <= 585; z += 6) { const x = riverX(z) - 66; if (z === -440) ctx.moveTo(x, z); else ctx.lineTo(x, z); }
  ctx.stroke();
  // 云岭观景台
  const m = net.node('m1');
  ctx.fillStyle = '#a39a88';
  ctx.beginPath(); ctx.arc(m.x, m.z, 20, 0, 7); ctx.fill();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  void baseHeight;
  return { canvas: c, texture: texture(c, { repeat: false, aniso: 8 }) };
}

/** 中央公园：学院路与中央大道之间的大街区 */
export const PARK = { x0: CITY_X[1], x1: CITY_X[2], z0: 0, z1: 300 };
export const isPark = (x: number, z: number) => x > PARK.x0 && x < PARK.x1 && z > PARK.z0 && z < PARK.z1;
export const PARK_LAKE = { x: -528, z: 118, rx: 26, rz: 40 };
function paintPark(ctx: Ctx) {
  ctx.strokeStyle = '#d2c19a';
  ctx.lineWidth = 4.5;
  const path = (pts: [number, number][]) => {
    ctx.beginPath();
    ctx.moveTo(...pts[0]);
    for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(...pts[i], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2);
    ctx.lineTo(...pts[pts.length - 1]);
    ctx.stroke();
  };
  path([[-525, 0], [-560, 70], [-566, 130], [-548, 185], [-510, 215], [-525, 300]]);
  path([[-590, 150], [-566, 150], [-540, 178], [-490, 160], [-460, 190]]);
  path([[-460, 60], [-486, 80], [-486, 150], [-510, 215], [-560, 240], [-590, 235]]);
  ctx.fillStyle = '#d2c19a';
  ctx.beginPath(); ctx.arc(-522, 224, 15, 0, 7); ctx.fill();
  ctx.fillStyle = '#4c97a8';
  ctx.beginPath(); ctx.ellipse(PARK_LAKE.x, PARK_LAKE.z, PARK_LAKE.rx, PARK_LAKE.rz, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#cbbf9f';
  ctx.lineWidth = 2;
  ctx.stroke();
}

/** 近看地面时叠加的可平铺细节 */
export function detailTexture() {
  const [c, ctx] = canvas(512, 512);
  const r = makeRng(61);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);
  blotch(ctx, 512, 512, r, 60, 'rgba(40,40,40,0.2)', 14, 60);
  blotch(ctx, 512, 512, r, 60, 'rgba(230,230,230,0.2)', 14, 60);
  for (let i = 0; i < 9000; i++) {
    const v = r() < 0.5 ? 30 : 225;
    ctx.fillStyle = `rgba(${v},${v},${v},${0.08 + r() * 0.16})`;
    ctx.fillRect(r() * 512, r() * 512, 1 + r() * 1.5, 2 + r() * 5);
  }
  return texture(c, { srgb: false, aniso: 4 });
}

/** 水面法线 */
export function waterNormal() {
  const n = 256;
  const h = new Float32Array(n * n);
  const waves = [[3, 1, 0.9], [-2, 4, 0.7], [5, -3, 0.5], [7, 6, 0.32], [-9, 5, 0.25], [12, -8, 0.16], [4, 13, 0.16], [-16, -11, 0.1]];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let v = 0;
    waves.forEach(([a, b, s], i) => { v += s * Math.sin(((a * x + b * y) / n) * Math.PI * 2 + i * 1.7 + 0.8 * Math.sin(((b * x - a * y) / n) * Math.PI * 2)); });
    h[y * n + x] = v;
  }
  const [c, ctx] = canvas(n, n);
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x - 1 + n) % n)];
    const dy = h[((y + 1) % n) * n + x] - h[((y - 1 + n) % n) * n + x];
    const nx = -dx * 1.6; const ny = -dy * 1.6;
    const l = Math.hypot(nx, ny, 1);
    const k = (y * n + x) * 4;
    img.data[k] = (nx / l) * 127 + 128;
    img.data[k + 1] = (ny / l) * 127 + 128;
    img.data[k + 2] = (1 / l) * 127 + 128;
    img.data[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return texture(c, { srgb: false });
}

/** 高速出口指路牌图集：左列顺时针方向，右列逆时针方向 */
export function roadSignTexture() {
  const [c, ctx] = canvas(1024, 1024);
  const rows: [string, string, string][] = [
    ['EXIT 1', 'Liberty Ave', 'Midtown'], ['EXIT 2', 'North Rd', 'North Yards'], ['EXIT 3', 'South Rd', 'Old Town'], ['EXIT 4', 'Wheatfield Rd', 'East Bank'], ['EXIT 5', 'Greenfield Rd', 'Cloud Ridge'],
  ];
  const h = 1024 / 5;
  rows.forEach(([name, road, area], k) => [0, 1].forEach((col) => {
    const x = col * 512;
    const y = k * h;
    ctx.fillStyle = '#0d6b46';
    ctx.fillRect(x, y, 512, h);
    ctx.strokeStyle = '#f4f7f2';
    ctx.lineWidth = 5;
    ctx.strokeRect(x + 9, y + 9, 494, h - 18);
    ctx.fillStyle = '#f4f7f2';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.font = `700 70px ${FONT}`;
    ctx.fillText(road, x + 34, y + 68, 276);
    ctx.font = `600 54px ${FONT}`;
    ctx.fillText(area, x + 34, y + 140, 270);
    ctx.fillStyle = '#f0c02e';
    ctx.fillRect(x + 326, y + 30, 158, 48);
    ctx.fillStyle = '#13201a';
    ctx.font = `700 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(name, x + 405, y + 55, 146);
    // 右前方出口箭头
    ctx.strokeStyle = '#f4f7f2';
    ctx.lineWidth = 13;
    ctx.beginPath(); ctx.moveTo(x + 372, y + 174); ctx.lineTo(x + 440, y + 104); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + 398, y + 102); ctx.lineTo(x + 443, y + 101); ctx.lineTo(x + 442, y + 146); ctx.stroke();
  }));
  return texture(c, { repeat: false });
}
