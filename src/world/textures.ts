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
const FONT = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Noto Sans SC","WenQuanYi Zen Hei",sans-serif';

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
export function sidewalkTexture() {
  const [c, ctx] = canvas(256, 256); // 3 米
  const r = makeRng(3);
  const n = 6;
  const s = 256 / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const v = range(r, -7, 7);
    ctx.fillStyle = `rgb(${172 + v},${165 + v},${153 + v})`;
    ctx.fillRect(i * s, j * s, s, s);
    ctx.strokeStyle = 'rgba(80,74,66,0.42)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(i * s + 0.5, j * s + 0.5, s, s);
  }
  speckle(ctx, 256, 256, r, 1500, ['rgba(60,56,50,0.12)', 'rgba(255,250,240,0.14)']);
  return texture(c);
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

export interface FacadeMaps { map: CanvasTexture; rough: CanvasTexture; glow: CanvasTexture }
export type FacadeStyle = 'glass' | 'office' | 'resid' | 'brick' | 'plaster' | 'metal';

/** 8 开间 × 8 层，每格 3.2 × 3.3 米 */
export function facadeTexture(style: FacadeStyle): FacadeMaps {
  const S = 1024;
  const [c, ctx] = canvas(S, S);
  const [rc, rx] = canvas(512, 512);
  const [gc, gx] = canvas(512, 512);
  const r = makeRng(style.length * 97 + style.charCodeAt(0));
  rx.scale(0.5, 0.5);
  gx.scale(0.5, 0.5);
  // 粗糙度放 G 通道，金属度放 B 通道
  const surf = (x: number, y: number, w: number, h: number, rough: number, metal: number) => {
    rx.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`;
    rx.fillRect(x, y, w, h);
  };
  surf(0, 0, S, S, 0.86, 0);
  gx.fillStyle = '#000';
  gx.fillRect(0, 0, S, S);
  const n = 8;
  const q = S / n;
  const wall = { glass: '#8fa6b4', office: '#e4ddd0', resid: '#efe6d6', brick: '#b5654a', plaster: '#f4eee0', metal: '#c3cbd0' }[style];
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, S, S);
  blotch(ctx, S, S, r, 24, 'rgba(70,60,50,0.07)', 60, 200);
  if (style === 'brick') {
    for (let y = 0; y < S; y += 9) for (let x = (y / 9) % 2 ? -12 : 0; x < S; x += 24) {
      const v = range(r, -16, 16);
      ctx.fillStyle = `rgba(${150 + v},${74 + v * 0.7},${52 + v * 0.5},0.75)`;
      ctx.fillRect(x + 1, y + 1, 22, 7);
    }
  }
  if (style === 'metal') {
    for (let x = 0; x < S; x += 16) {
      ctx.fillStyle = 'rgba(40,50,58,0.2)'; ctx.fillRect(x, 0, 5, S);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(x + 7, 0, 4, S);
    }
    surf(0, 0, S, S, 0.5, 0.35);
    ctx.fillStyle = 'rgba(120,60,30,0.12)';
    for (let i = 0; i < 40; i++) ctx.fillRect(r() * S, r() * S, 3 + r() * 6, 30 + r() * 120);
    return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc) };
  }
  const pane = (x: number, y: number, w: number, h: number, lit: boolean) => {
    const g = ctx.createLinearGradient(x, y, x + w * 0.4, y + h);
    if (lit) { g.addColorStop(0, '#c99a5a'); g.addColorStop(1, '#8f6a3c'); } else {
      const v = r();
      const l = style === 'glass' ? 20 : 0;
      g.addColorStop(0, `hsl(${200 + v * 14},${24 + v * 8}%,${40 + v * 12 + l}%)`);
      g.addColorStop(1, `hsl(${206 + v * 10},24%,${26 + v * 8 + l}%)`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    surf(x, y, w, h, 0.1, style === 'glass' ? 0.9 : 0.6);
    if (lit) { gx.fillStyle = pick(r, ['#ffc36b', '#ffd694', '#ffb255']); gx.fillRect(x, y, w, h); }
    // 窗帘
    if (style !== 'glass' && r() < 0.4) {
      ctx.fillStyle = pick(r, ['rgba(238,226,204,0.6)', 'rgba(200,120,96,0.45)', 'rgba(120,150,160,0.5)']);
      ctx.fillRect(x, y, w * range(r, 0.2, 0.5), h);
    }
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * q;
    const y = j * q;
    const lit = r() < 0.06;
    if (style === 'glass') {
      pane(x, y, q, q, r() < 0.02);
      ctx.fillStyle = 'rgba(205,218,226,0.85)';
      ctx.fillRect(x, y, 5, q);
      ctx.fillStyle = 'rgba(96,116,130,0.9)';
      ctx.fillRect(x, y + q - 26, q, 26);
      ctx.fillStyle = 'rgba(205,218,226,0.6)';
      ctx.fillRect(x + q / 2 - 1.5, y, 3, q - 26);
      surf(x, y, 5, q, 0.4, 0.4);
    } else if (style === 'office') {
      pane(x + 16, y + 22, q - 32, 74, lit);
      ctx.fillStyle = 'rgba(70,62,52,0.55)'; ctx.fillRect(x + 16, y + 18, q - 32, 5);
      ctx.fillStyle = '#d3cabb'; ctx.fillRect(x + 10, y + 96, q - 20, 7);
      ctx.fillStyle = 'rgba(40,40,44,0.85)'; ctx.fillRect(x + q / 2 - 2, y + 22, 4, 74);
      ctx.fillStyle = 'rgba(120,108,92,0.22)'; ctx.fillRect(x, y, 7, q);
    } else if (style === 'resid') {
      if (i % 2 === 0) {
        // 阳台
        pane(x + 12, y + 16, q - 18, 84, lit);
        ctx.fillStyle = '#cdbfa8'; ctx.fillRect(x + 4, y + 78, q - 6, 34);
        ctx.fillStyle = 'rgba(70,58,44,0.35)'; ctx.fillRect(x + 4, y + 110, q - 6, 7);
        ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(x + 4, y + 78, q - 6, 4);
        surf(x + 4, y + 78, q - 6, 40, 0.85, 0);
        if (r() < 0.55) for (let k = 0; k < 4; k++) { ctx.fillStyle = pick(r, ['#c5523f', '#e9e2d2', '#3d6f8e', '#e3b04b']); ctx.fillRect(x + 20 + k * 22, y + 40, 14, 26 + r() * 10); }
      } else {
        pane(x + 32, y + 24, q - 64, 66, lit);
        ctx.strokeStyle = 'rgba(250,250,245,0.9)'; ctx.lineWidth = 4; ctx.strokeRect(x + 32, y + 24, q - 64, 66);
        ctx.fillStyle = 'rgba(250,250,245,0.9)'; ctx.fillRect(x + q / 2 - 2, y + 24, 4, 66);
        if (r() < 0.6) { ctx.fillStyle = '#dcdcd6'; ctx.fillRect(x + 82, y + 98, 38, 24); ctx.fillStyle = 'rgba(50,50,50,0.5)'; ctx.fillRect(x + 88, y + 102, 18, 16); }
      }
    } else if (style === 'brick') {
      pane(x + 34, y + 20, q - 68, 76, lit);
      ctx.strokeStyle = '#e9e0cc'; ctx.lineWidth = 6; ctx.strokeRect(x + 34, y + 20, q - 68, 76);
      ctx.fillStyle = '#e9e0cc'; ctx.fillRect(x + 28, y + 96, q - 56, 8); ctx.fillRect(x + q / 2 - 2, y + 20, 4, 76); ctx.fillRect(x + 34, y + 50, q - 68, 4);
    } else {
      // 白墙木窗
      if (r() < 0.8) {
        pane(x + 38, y + 34, q - 76, 56, lit);
        ctx.strokeStyle = '#6e4a30'; ctx.lineWidth = 6; ctx.strokeRect(x + 38, y + 34, q - 76, 56);
        ctx.fillStyle = '#6e4a30';
        for (let k = 1; k < 4; k++) ctx.fillRect(x + 38 + ((q - 76) * k) / 4 - 1, y + 34, 2.4, 56);
      }
      ctx.fillStyle = 'rgba(90,60,38,0.55)'; ctx.fillRect(x, y + q - 7, q, 7);
    }
  }
  return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc) };
}

const SHOPS: [string, string, string][] = [
  ['便利店', '#1f7a4d', '#fff'], ['牛肉面', '#b3261e', '#ffe08a'], ['网 咖', '#1b2a49', '#6fe3ff'], ['药 房', '#fff', '#13824a'],
  ['理发店', '#23262b', '#f3f0e6'], ['奶 茶', '#f3c7cf', '#7a2540'], ['五金电料', '#e8b21e', '#1e1e1e'], ['火 锅', '#8f1414', '#ffd35c'],
  ['手机维修', '#1558b0', '#fff'], ['生鲜超市', '#2f8f3a', '#fff'], ['烧 烤', '#2a1712', '#ff9a3c'], ['宾 馆', '#5a1f4d', '#ffd9a0'],
  ['修车洗车', '#d9480f', '#fff'], ['水果店', '#ffd84a', '#1d6b2b'], ['旧书店', '#3f4a3c', '#efe6cf'], ['早 点', '#fff4dc', '#b3261e'],
];
/** 底商：每行 8 间，每间 4 × 4 米 */
export function shopTexture(): FacadeMaps {
  const [c, ctx] = canvas(2048, 512);
  const [rc, rx] = canvas(1024, 256);
  const [gc, gx] = canvas(1024, 256);
  rx.scale(0.5, 0.5);
  gx.scale(0.5, 0.5);
  rx.fillStyle = 'rgb(0,215,0)';
  rx.fillRect(0, 0, 2048, 512);
  gx.fillStyle = '#000';
  gx.fillRect(0, 0, 2048, 512);
  const r = makeRng(41);
  SHOPS.forEach(([name, bg, fg], k) => {
    const x = (k % 8) * 256;
    const y = Math.floor(k / 8) * 256;
    ctx.fillStyle = pick(r, ['#d8d0c2', '#bdb4a6', '#cfc6b8']);
    ctx.fillRect(x, y, 256, 256);
    // 店内与橱窗
    const g = ctx.createLinearGradient(x, y + 90, x, y + 256);
    const hue = 24 + r() * 26;
    g.addColorStop(0, `hsl(${hue},${12 + r() * 14}%,${34 + r() * 12}%)`); g.addColorStop(1, `hsl(${hue + 10},14%,${17 + r() * 8}%)`);
    ctx.fillStyle = g;
    ctx.fillRect(x + 12, y + 84, 232, 160);
    for (let i = 0; i < 16; i++) { ctx.fillStyle = `hsla(${r() * 360},45%,55%,0.4)`; ctx.fillRect(x + 20 + r() * 200, y + 130 + r() * 80, 8 + r() * 22, 8 + r() * 22); }
    ctx.fillStyle = '#e9e6de';
    for (const d of [0, 78, 156, 228]) ctx.fillRect(x + 12 + d, y + 84, 5, 160);
    ctx.fillRect(x + 12, y + 240, 232, 6);
    rx.fillStyle = 'rgb(0,30,120)';
    rx.fillRect(x + 12, y + 84, 232, 160);
    const warm = gx.createLinearGradient(x, y + 86, x, y + 240);
    warm.addColorStop(0, 'rgba(255,214,160,0.42)'); warm.addColorStop(1, 'rgba(255,190,120,0.06)');
    gx.fillStyle = warm;
    gx.fillRect(x + 14, y + 86, 228, 154);
    // 招牌
    ctx.fillStyle = bg;
    ctx.fillRect(x + 4, y + 14, 248, 64);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(x + 4, y + 76, 248, 8);
    ctx.fillStyle = fg;
    ctx.font = `800 46px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, x + 128, y + 48, 230);
    gx.fillStyle = 'rgba(255,255,255,0.85)';
    gx.font = ctx.font;
    gx.textAlign = 'center';
    gx.textBaseline = 'middle';
    gx.fillStyle = fg;
    gx.fillText(name, x + 128, y + 48, 230);
  });
  return { map: texture(c), rough: texture(rc, { srgb: false }), glow: texture(gc) };
}
export function tileTexture() {
  const [c, ctx] = canvas(256, 256); // 4 米
  const r = makeRng(23);
  ctx.fillStyle = '#d8d4cc';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = range(r, -20, 20);
    ctx.fillStyle = `rgb(${208 + v},${204 + v},${198 + v})`;
    ctx.fillRect(x * 16, y * 16, 15, 15);
    ctx.fillStyle = 'rgba(30,28,26,0.42)';
    ctx.fillRect(x * 16, y * 16 + 12, 16, 4);
    ctx.fillRect(x * 16 + 13, y * 16, 3, 16);
  }
  return texture(c);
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
    ctx.font = `900 92px ${FONT}`;
    ctx.fillText(big, x + 30, y + 140, 450);
    ctx.font = `600 38px ${FONT}`;
    ctx.fillText(small, x + 34, y + 204, 440);
    ctx.strokeStyle = 'rgba(20,20,20,0.8)';
    ctx.lineWidth = 8;
    ctx.strokeRect(x + 4, y + 4, 504, 248);
  };
  ad(0, 0, ['#0b6e8f', '#12b0b8'], '云岭山泉', '一口到山顶', '#fff');
  ad(512, 0, ['#c02a1d', '#f0672e'], '赤隼 GT', '城里最快的影子', '#fff6e0');
  ad(0, 256, ['#f1b41c', '#f6d25a'], '澜江啤酒', '今晚，江边见', '#5b1a0e');
  ad(512, 256, ['#26315f', '#6a3f9c'], '电台 88.6', '堵车也有好歌', '#ffe3f1');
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
    ['西门互通', '解放大道', '中央区'], ['北郊互通', '北郊路', '工业区'], ['南郊互通', '南郊路', '老城'], ['麦田互通', '麦田路', '河东'], ['青禾互通', '青禾路', '云岭'],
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
    ctx.font = `700 60px ${FONT}`;
    ctx.fillText(road, x + 34, y + 66, 270);
    ctx.font = `600 44px ${FONT}`;
    ctx.fillText(area, x + 34, y + 140, 270);
    ctx.fillStyle = '#f0c02e';
    ctx.fillRect(x + 326, y + 30, 158, 48);
    ctx.fillStyle = '#13201a';
    ctx.font = `700 34px ${FONT}`;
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
