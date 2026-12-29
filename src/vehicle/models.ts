import {
  BoxGeometry, BufferGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, Vector3, type Material, MeshDepthMaterial,
} from 'three';
import type { Dents } from './damage';
import { dented } from './dentShader';
import { Geo, rgb, type RGB } from '../core/geo';
import { clamp01, lerp, smoothstep } from '../core/math';
import { BikeKit, smokedGlass } from './bike';
import { buildChassis } from './chassis';
import { Cockpit, type Shell } from './cockpit';
import { decalTexture } from './decals';
import { boatLamps, BoatKit, buildBoat } from './boat';
import { PLAYER } from '../foot/outfits';
import type { Outfit } from '../foot/figure';
import type { RimId, ShapeId, VehicleSpec } from './specs';
import { wingsOf } from './tuning';

/**
 * 参数化车模：侧面轮廓 × 俯视收窄 × 截面曲线放样出车身，再用贴合曲面的薄片加上车窗、车灯和接缝。
 * 局部坐标与物理一致：+Z 车头，+X 左侧，y=0 为地面。
 */

export type P3 = [number, number, number];
type Curve = [number, number][];
type Part = 'paint' | 'trim' | 'metal' | 'glass' | 'head' | 'tail';
export type Parts = Record<Part, Geo>;
export const newParts = (): Parts => ({ paint: new Geo(), trim: new Geo(), metal: new Geo(), glass: new Geo(), head: new Geo(), tail: new Geo() });

const BLACK = rgb(0x15171a);
const RUBBER = rgb(0x1b1c1e);
const DARK = rgb(0x26292d);
const CHROME = rgb(0xd5dadd);
const STEEL = rgb(0x8d949a);

function curve(c: Curve, x: number) {
  if (x <= c[0][0]) return c[0][1];
  const n = c.length;
  if (x >= c[n - 1][0]) return c[n - 1][1];
  let i = 0;
  while (x > c[i + 1][0]) i++;
  const [x0, y0] = c[i];
  const [x1, y1] = c[i + 1];
  const t = (x - x0) / (x1 - x0);
  // 单调三次：避免过冲
  const d = (k: number) => {
    if (k <= 0 || k >= n - 1) return 0;
    const a = (c[k][1] - c[k - 1][1]) / (c[k][0] - c[k - 1][0]);
    const b = (c[k + 1][1] - c[k][1]) / (c[k + 1][0] - c[k][0]);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = x1 - x0;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * d(i) + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * d(i + 1);
}

interface CarShape {
  /** 引擎盖—腰线—后备箱 */
  top: Curve;
  /** 裙边高度 */
  bottom: Curve;
  /** 截面：高度比例 → 宽度比例 */
  section: Curve;
  planTaper: number; planPow: number;
  noseSlant: Curve; tailSlant: Curve;
  bulge: number;
  crown: number;
  cab: { a: number; b: number; c: number; d: number; roof: number; half: number; windows: [number, number][]; /** 座舱底部占肩部宽度的比例，小于 1 会露出一圈肩膀 */ inset?: number };
  /** 沿车长的收腰：1 为不收 */
  waist?: Curve;
  /** 上表面的鼓包：翼子板、机盖肌肉线、后轮胯部；u 为 0..1 的横向位置 */
  deck?: { z: number; len: number; u: number; w: number; h: number }[];
  /** 车侧的凹槽 */
  scoop?: { z: number; len: number; v: number; w: number; d: number }[];
  arch: number;
  flare: number;
  bed?: { z0: number; z1: number; floor: number };
  /** 底盘：发动机位置、有没有大梁、平整底板、排气管出口 */
  engine?: 'front' | 'mid'; ladder?: boolean; aero?: boolean; pipes?: [number, number][];
}

const SHAPES: Partial<Record<ShapeId, CarShape>> = {
  // 前置后驱 GT：翼子板高高隆起，机盖中间一道肌肉线，收腰、宽胯、溜背
  sport: {
    top: [[-2.28, 0.885], [-2.1, 0.935], [-1.7, 0.955], [-1.3, 0.95], [-0.7, 0.885], [0.1, 0.845], [0.75, 0.855], [1.3, 0.905], [1.65, 0.885], [1.98, 0.81], [2.28, 0.68]],
    bottom: [[-2.28, 0.36], [-1.9, 0.2], [1.9, 0.17], [2.28, 0.2]],
    section: [[0, 0.95], [0.15, 0.985], [0.36, 1], [0.6, 0.985], [0.8, 0.945], [0.93, 0.88], [1, 0.81]],
    waist: [[-2.28, 0.985], [-1.3, 1], [-0.45, 0.955], [0.35, 0.945], [1.3, 0.995], [2.28, 0.985]],
    deck: [{ z: 1.38, len: 0.85, u: 0.82, w: 0.19, h: 0.045 }, { z: 1.25, len: 1.0, u: 0, w: 0.42, h: 0.05 }, { z: -1.32, len: 0.85, u: 0.84, w: 0.18, h: 0.045 }],
    scoop: [{ z: 0.5, len: 0.75, v: 0.4, w: 0.36, d: 0.05 }, { z: -0.62, len: 0.5, v: 0.62, w: 0.26, d: 0.035 }],
    planTaper: 0.17, planPow: 4.6, noseSlant: [[0, -0.05], [0.22, 0.03], [0.6, 0.03], [0.85, -0.03], [1, -0.12]], tailSlant: [[0, 0.2], [0.35, 0.03], [0.8, -0.04], [1, 0.02]], bulge: 0.2, crown: 0.02,
    cab: { a: 0.84, b: 0.14, c: -0.56, d: -1.8, roof: 1.235, half: 0.545, windows: [[0.32, 0.86]], inset: 0.93 }, arch: 0.388, flare: 0.05, aero: true, pipes: [[0.4, 0.34], [0.54, 0.34], [-0.4, 0.34], [-0.54, 0.34]],
  },
  // 中置超跑：座舱前移，尾部宽而高，两侧大进气口
  hyper: {
    top: [[-2.3, 0.86], [-2.0, 0.93], [-1.35, 0.97], [-0.8, 0.9], [-0.1, 0.79], [0.6, 0.755], [1.35, 0.815], [1.7, 0.765], [2.05, 0.65], [2.3, 0.53]],
    bottom: [[-2.3, 0.36], [-1.9, 0.18], [1.95, 0.15], [2.3, 0.18]],
    section: [[0, 0.96], [0.14, 0.99], [0.34, 1], [0.6, 0.98], [0.82, 0.92], [1, 0.8]],
    waist: [[-2.3, 0.98], [-1.4, 1], [-0.3, 0.915], [0.6, 0.93], [1.35, 0.985], [2.3, 0.97]],
    deck: [{ z: 1.38, len: 0.75, u: 0.8, w: 0.2, h: 0.06 }, { z: -1.35, len: 0.95, u: 0.82, w: 0.18, h: 0.04 }],
    scoop: [{ z: -0.25, len: 0.75, v: 0.52, w: 0.42, d: 0.1 }],
    planTaper: 0.2, planPow: 4, noseSlant: [[0, 0.02], [0.3, 0.05], [0.7, 0], [1, -0.16]], tailSlant: [[0, 0.24], [0.35, 0.04], [0.85, -0.04], [1, 0.02]], bulge: 0.22, crown: 0.02,
    cab: { a: 1.2, b: 0.26, c: -0.4, d: -1.75, roof: 1.14, half: 0.5, windows: [[0.42, 0.9]], inset: 0.93 }, arch: 0.4, flare: 0.035, aero: true, engine: 'mid', pipes: [[0.1, 0.62], [-0.1, 0.62]],
  },
  // 老派肌肉车：长车头、短车尾、方正的肩线
  muscle: {
    top: [[-2.42, 0.93], [-2.2, 0.975], [-1.6, 1.0], [-1.1, 1.0], [-0.5, 0.955], [0.7, 0.95], [1.45, 0.975], [2.1, 0.955], [2.42, 0.9]],
    bottom: [[-2.42, 0.42], [-2.0, 0.26], [2.0, 0.24], [2.42, 0.36]],
    section: [[0, 0.93], [0.15, 0.975], [0.45, 0.995], [0.7, 1], [0.9, 0.985], [1, 0.93]],
    waist: [[-2.42, 0.985], [-1.45, 1], [-0.4, 0.965], [0.6, 0.965], [1.45, 0.99], [2.42, 0.985]],
    deck: [{ z: 1.35, len: 1.05, u: 0, w: 0.4, h: 0.05 }, { z: -1.4, len: 0.8, u: 0.86, w: 0.14, h: 0.03 }],
    scoop: [{ z: 0, len: 1.3, v: 0.42, w: 0.26, d: 0.03 }],
    planTaper: 0.06, planPow: 7, noseSlant: [[0, -0.12], [0.35, -0.02], [0.75, 0.03], [1, 0.05]], tailSlant: [[0, 0.14], [0.45, 0.02], [1, 0.02]], bulge: 0.06, crown: 0.025,
    cab: { a: 0.6, b: 0.02, c: -0.82, d: -1.62, roof: 1.345, half: 0.575, windows: [[0.24, 0.62], [0.66, 0.88]], inset: 0.95 }, arch: 0.4, flare: 0.03, pipes: [[0.55, 0.3], [-0.55, 0.3]],
  },
  // 小钢炮：两厢、短悬、四个轮子顶到角上
  hatch: {
    top: [[-1.98, 0.98], [-1.7, 1.0], [-1.1, 0.99], [0.4, 0.95], [1.05, 0.96], [1.5, 0.9], [1.8, 0.82], [1.98, 0.72]],
    bottom: [[-1.98, 0.34], [-1.7, 0.22], [1.7, 0.2], [1.98, 0.25]],
    section: [[0, 0.94], [0.16, 0.985], [0.42, 1], [0.66, 0.99], [0.88, 0.95], [1, 0.88]],
    waist: [[-1.98, 0.99], [-1.25, 1], [-0.1, 0.97], [1.25, 0.995], [1.98, 0.98]],
    deck: [{ z: 1.25, len: 0.6, u: 0.84, w: 0.16, h: 0.03 }, { z: 1.2, len: 0.6, u: 0, w: 0.5, h: 0.025 }],
    scoop: [{ z: 0, len: 0.9, v: 0.36, w: 0.24, d: 0.03 }],
    planTaper: 0.15, planPow: 5, noseSlant: [[0, -0.05], [0.35, 0.03], [1, -0.12]], tailSlant: [[0, 0.1], [0.4, 0], [1, 0.05]], bulge: 0.15, crown: 0.03,
    cab: { a: 1.02, b: 0.24, c: -1.5, d: -1.84, roof: 1.46, half: 0.63, windows: [[0.14, 0.52], [0.56, 0.9]], inset: 0.97 }, arch: 0.385, flare: 0.05, pipes: [[0.09, 0.32], [-0.09, 0.32]],
  },
  // 改装轿跑：宽体轮眉、机盖散热口、大尾翼
  coupe: {
    top: [[-2.2, 0.93], [-1.9, 0.975], [-1.3, 0.97], [-0.6, 0.91], [0.4, 0.875], [0.95, 0.885], [1.35, 0.9], [1.7, 0.86], [1.98, 0.785], [2.2, 0.68]],
    bottom: [[-2.2, 0.32], [-1.85, 0.19], [1.85, 0.17], [2.2, 0.19]],
    section: [[0, 0.95], [0.16, 0.985], [0.4, 1], [0.64, 0.99], [0.85, 0.945], [1, 0.86]],
    waist: [[-2.2, 0.98], [-1.3, 1], [-0.2, 0.955], [0.4, 0.955], [1.35, 1], [2.2, 0.98]],
    deck: [{ z: 1.3, len: 0.75, u: 0.84, w: 0.17, h: 0.04 }, { z: 1.2, len: 0.8, u: 0, w: 0.5, h: 0.03 }, { z: -1.3, len: 0.7, u: 0.86, w: 0.16, h: 0.035 }],
    scoop: [{ z: 0, len: 0.95, v: 0.38, w: 0.28, d: 0.045 }],
    planTaper: 0.16, planPow: 4.8, noseSlant: [[0, 0], [0.3, 0.04], [0.7, 0.01], [1, -0.13]], tailSlant: [[0, 0.14], [0.4, 0.01], [0.9, -0.03], [1, 0.02]], bulge: 0.17, crown: 0.025,
    cab: { a: 0.86, b: 0.12, c: -0.78, d: -1.6, roof: 1.295, half: 0.56, windows: [[0.26, 0.64], [0.68, 0.88]], inset: 0.94 }, arch: 0.388, flare: 0.075, aero: true, pipes: [[0.5, 0.29], [0.62, 0.29]],
  },
  sedan: {
    top: [[-2.37, 0.9], [-2.05, 1.0], [-1.4, 1.02], [-0.7, 0.97], [0.8, 0.94], [1.4, 0.92], [2.0, 0.83], [2.37, 0.7]],
    bottom: [[-2.37, 0.34], [-1.95, 0.22], [1.95, 0.2], [2.37, 0.26]],
    section: [[0, 0.94], [0.16, 0.985], [0.42, 1], [0.64, 0.995], [0.86, 0.96], [1, 0.88]],
    planTaper: 0.12, planPow: 5, noseSlant: [[0, -0.05], [0.35, 0.02], [1, -0.18]], tailSlant: [[0, 0.1], [0.4, 0], [1, 0.08]], bulge: 0.13, crown: 0.04,
    cab: { a: 0.98, b: 0.22, c: -0.98, d: -1.78, roof: 1.425, half: 0.62, windows: [[0.17, 0.485], [0.52, 0.9]] }, arch: 0.385, flare: 0.02,
  },
  // 旅行车：轿车的前半身，车顶一直拉到车尾
  wagon: {
    top: [[-2.42, 0.96], [-2.05, 1.01], [-1.4, 1.02], [-0.7, 0.98], [0.8, 0.94], [1.4, 0.92], [2.0, 0.83], [2.37, 0.7]],
    bottom: [[-2.42, 0.36], [-1.95, 0.22], [1.95, 0.2], [2.37, 0.26]],
    section: [[0, 0.94], [0.16, 0.985], [0.42, 1], [0.64, 0.995], [0.86, 0.96], [1, 0.88]],
    planTaper: 0.12, planPow: 5, noseSlant: [[0, -0.05], [0.35, 0.02], [1, -0.18]], tailSlant: [[0, 0.1], [0.4, 0], [1, 0.05]], bulge: 0.13, crown: 0.035,
    cab: { a: 0.98, b: 0.22, c: -1.92, d: -2.26, roof: 1.45, half: 0.63, windows: [[0.13, 0.35], [0.39, 0.63], [0.67, 0.9]] }, arch: 0.385, flare: 0.02,
  },
  suv: {
    top: [[-2.32, 1.13], [-2, 1.15], [0.6, 1.13], [1.5, 1.12], [2.05, 1.07], [2.32, 0.99]],
    bottom: [[-2.32, 0.52], [-1.9, 0.4], [1.9, 0.4], [2.32, 0.5]],
    section: [[0, 0.95], [0.12, 0.985], [0.4, 1], [0.7, 1], [0.92, 0.975], [1, 0.93]],
    planTaper: 0.07, planPow: 7, noseSlant: [[0, -0.05], [0.4, 0], [1, -0.07]], tailSlant: [[0, 0.06], [0.4, 0], [1, 0]], bulge: 0.06, crown: 0.035,
    cab: { a: 0.92, b: 0.5, c: -2.12, d: -2.26, roof: 1.86, half: 0.76, windows: [[0.05, 0.3], [0.34, 0.6], [0.64, 0.92]] }, arch: 0.51, flare: 0.055, ladder: true,
  },
  pickup: {
    top: [[-2.7, 1.12], [-2.4, 1.15], [0.9, 1.15], [1.7, 1.15], [2.35, 1.09], [2.7, 0.99]],
    bottom: [[-2.7, 0.52], [-2.2, 0.4], [2.2, 0.38], [2.7, 0.44]],
    section: [[0, 0.95], [0.14, 0.99], [0.42, 1], [0.68, 0.99], [0.9, 0.97], [1, 0.92]],
    planTaper: 0.08, planPow: 7, noseSlant: [[0, -0.06], [0.4, 0.01], [1, -0.1]], tailSlant: [[0, 0.05], [1, 0]], bulge: 0.08, crown: 0.05,
    cab: { a: 1.22, b: 0.56, c: -0.52, d: -0.7, roof: 1.83, half: 0.73, windows: [[0.09, 0.42], [0.46, 0.88]] }, arch: 0.5, flare: 0.06, ladder: true,
    bed: { z0: -2.58, z1: -0.78, floor: 0.72 },
  },
  van: {
    top: [[-2.45, 1.1], [-2, 1.12], [1.4, 1.12], [1.95, 1.05], [2.45, 0.86]],
    bottom: [[-2.45, 0.42], [-2, 0.3], [2, 0.28], [2.45, 0.36]],
    section: [[0, 0.95], [0.14, 0.985], [0.45, 1], [0.8, 0.99], [1, 0.96]],
    planTaper: 0.07, planPow: 7, noseSlant: [[0, -0.04], [0.4, 0.01], [1, -0.16]], tailSlant: [[0, 0.04], [1, 0]], bulge: 0.12, crown: 0.03,
    cab: { a: 1.86, b: 1.02, c: -2.28, d: -2.4, roof: 1.93, half: 0.79, windows: [[0.05, 0.32], [0.36, 0.63], [0.68, 0.93]] }, arch: 0.385, flare: 0.01,
  },
  truck: {
    top: [[-3.4, 1.0], [1, 1.0], [1.4, 1.3], [2.9, 1.3], [3.4, 1.16]],
    bottom: [[-3.4, 0.62], [-2.9, 0.52], [2.9, 0.42], [3.4, 0.46]],
    section: [[0, 0.95], [0.14, 0.99], [0.5, 1], [1, 0.98]],
    planTaper: 0.04, planPow: 9, noseSlant: [[0, 0], [1, -0.05]], tailSlant: [[0, 0], [1, 0]], bulge: 0.05, crown: 0.02,
    cab: { a: 3.24, b: 2.86, c: 1.5, d: 1.42, roof: 2.35, half: 0.92, windows: [[0.2, 0.86]] }, arch: 0.5, flare: 0.01, ladder: true,
    bed: { z0: -3.34, z1: 1.2, floor: 0.92 },
  },
  armor: {
    top: [[-2.95, 1.5], [-2.6, 1.52], [1.7, 1.52], [2.5, 1.44], [2.95, 1.26]],
    bottom: [[-2.95, 0.62], [-2.4, 0.5], [2.4, 0.5], [2.95, 0.6]],
    section: [[0, 0.93], [0.2, 0.985], [0.45, 1], [0.8, 0.985], [1, 0.95]],
    planTaper: 0.06, planPow: 8, noseSlant: [[0, -0.05], [0.4, 0.03], [1, -0.14]], tailSlant: [[0, 0.05], [1, 0]], bulge: 0.04, crown: 0.02,
    cab: { a: 1.74, b: 1.34, c: -2.78, d: -2.88, roof: 2.62, half: 0.98, windows: [[0.1, 0.22], [0.32, 0.44], [0.54, 0.66], [0.78, 0.93]] }, arch: 0.6, flare: 0.05, ladder: true,
  },
};

type Surf = (u: number, v: number) => P3;
/** 在曲面上铺网格；法线取自曲面本身，off 为沿法线外移 */
export function patch(g: Geo, f: Surf, u0: number, u1: number, v0: number, v1: number, nu: number, nv: number, col: RGB, off = 0, flip = false) {
  const base = g.count;
  const e = 1e-3;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = lerp(u0, u1, i / nu);
    const v = lerp(v0, v1, j / nv);
    const p = f(u, v);
    const a = f(u + e, v); const b = f(u - e, v); const c = f(u, v + e); const d = f(u, v - e);
    let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
    let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
    let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
    const l = (Math.hypot(nx, ny, nz) || 1) * (flip ? -1 : 1);
    nx /= l; ny /= l; nz /= l;
    g.v(p[0] + nx * off, p[1] + ny * off, p[2] + nz * off, nx, ny, nz, 0, 0, col);
  }
  const w = nu + 1;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = base + j * w + i;
    if (flip) g.idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1);
    else g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
  }
}

function buildCar(spec: VehicleSpec, sh: CarShape, fine = false) {
  const style: ShapeId = spec.shape ?? spec.id;
  const parts = newParts();
  const cab = newParts();
  const H = spec.length / 2;
  const W = spec.width / 2;
  const zw = [spec.axleF, -spec.axleR];
  const plan = (z: number) => 1 - sh.planTaper * Math.abs(z / H) ** sh.planPow;
  const flare = (z: number) => sh.flare * zw.reduce((a, c) => Math.max(a, Math.exp(-(((z - c) / (sh.arch * 1.15)) ** 4))), 0);
  const topY = (z: number) => curve(sh.top, z);
  const bell = (x: number) => (Math.abs(x) >= 1 ? 0 : (1 - x * x) ** 2);
  const waist = (z: number) => (sh.waist ? curve(sh.waist, z) : 1);
  const carve = (z: number, v: number) => (sh.scoop ?? []).reduce((a, q) => a + q.d * bell((z - q.z) / q.len) * bell((v - q.v) / q.w), 0);
  const swell = (z: number, u: number) => (sh.deck ?? []).reduce((a, q) => a + q.h * bell((z - q.z) / q.len) * bell((Math.abs(u) - q.u) / q.w), 0);
  const sill = (z: number) => curve(sh.bottom, z);
  const archY = (z: number) => {
    let y = sill(z);
    for (const c of zw) {
      const d = Math.abs(z - c);
      if (d < sh.arch) y = Math.max(y, spec.wheelR + Math.sqrt(sh.arch ** 2 - d * d));
    }
    return y;
  };
  /** 车侧：u 为车长方向坐标 z，v 从裙边到腰线 */
  const side = (sx: number, arches = true) => (z: number, v: number): P3 => {
    const yb = arches ? archY(z) : sill(z);
    const yt = topY(z);
    const y = lerp(yb, yt, v);
    const vv = clamp01((y - sill(z)) / (yt - sill(z)));
    const x = W * plan(z) * waist(z) * curve(sh.section, vv) - carve(z, vv) + flare(z) * (1 - Math.abs(vv - 0.5) * 1.6);
    const f = smoothstep(H * 0.8, H, z);
    const r = smoothstep(H * 0.8, H, -z);
    return [sx * x, y, z + f * curve(sh.noseSlant, vv) + r * curve(sh.tailSlant, vv)];
  };
  // 截面位置：均匀分布 + 轮拱处加密
  const zs: number[] = [];
  const cuts = sh.scoop ? 34 : 26;
  for (let i = 0; i <= cuts; i++) zs.push(-H + (i / cuts) * spec.length);
  for (const c of zw) for (let i = 0; i <= 14; i++) zs.push(c - sh.arch * Math.cos((i / 14) * Math.PI) * 0.9999);
  zs.sort((a, b) => a - b);
  const zz = zs.filter((z, i) => i === 0 || z - zs[i - 1] > 0.012);
  const rows = sh.scoop ? [0, 0.08, 0.16, 0.24, 0.32, 0.4, 0.48, 0.56, 0.64, 0.72, 0.8, 0.87, 0.94, 1] : [0, 0.1, 0.24, 0.4, 0.55, 0.68, 0.8, 0.9, 1];

  const grid = (g: Geo, us: number[], vs: number[], f: Surf, flip: boolean, col: RGB) => {
    const pts = vs.map((v) => us.map((u) => f(u, v)));
    const base = g.count;
    for (let j = 0; j < vs.length; j++) for (let i = 0; i < us.length; i++) {
      const p = pts[j][i];
      const a = pts[j][Math.min(i + 1, us.length - 1)]; const b = pts[j][Math.max(i - 1, 0)];
      const c = pts[Math.min(j + 1, vs.length - 1)][i]; const d = pts[Math.max(j - 1, 0)][i];
      let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
      let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
      let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
      const l = (Math.hypot(nx, ny, nz) || 1) * (flip ? -1 : 1);
      nx /= l; ny /= l; nz /= l;
      g.v(p[0], p[1], p[2], nx, ny, nz, 0, 0, col);
    }
    const w = us.length;
    for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < w - 1; i++) {
      const k = base + j * w + i;
      if (flip) g.idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1);
      else g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
    }
  };
  const ONE: RGB = [1, 1, 1];
  // u 沿 +z、v 向上：+z × +y = -x，因此左侧(+x)需要翻转
  grid(parts.paint, zz, rows, side(1), true, ONE);
  grid(parts.paint, zz, rows, side(-1), false, ONE);

  // 上表面
  const across = sh.deck ? [-1, -0.94, -0.86, -0.76, -0.64, -0.5, -0.34, -0.17, 0, 0.17, 0.34, 0.5, 0.64, 0.76, 0.86, 0.94, 1] : [-1, -0.85, -0.6, -0.3, 0, 0.3, 0.6, 0.85, 1];
  const topF: Surf = (z, u) => {
    const e = side(1, false)(z, 1);
    // 靠近车头车尾时顺着前后脸的弧度往外鼓，机盖直接收进鼻尖
    const nose = sh.bulge * (1 - u * u) * (smoothstep(H * 0.5, H, z) - 0.55 * smoothstep(H * 0.5, H, -z));
    return [e[0] * u, e[1] + sh.crown * (1 - u * u) + swell(z, u), e[2] + nose];
  };
  // 座舱覆盖的部分归到 cab，车内视角时一起隐藏
  const cut0 = sh.cab.d + 0.04;
  const cut1 = sh.cab.a - 0.03;
  const span = (a: number, b: number) => [a, ...zz.filter((z) => z > a + 0.02 && z < b - 0.02), b];
  grid(cab.paint, span(cut0, cut1), across, topF, false, ONE);
  grid(parts.paint, span(cut1, H), across, topF, false, ONE);
  // 机盖后沿往下的挡板：坐在车里时不会从机盖底下看穿
  grid(parts.trim, across, [0, 1], (u, v) => { const p = topF(cut1, u); return [p[0], p[1] - 0.16 * (1 - v) - 0.002, p[2]]; }, true, BLACK);
  if (!sh.bed) grid(parts.paint, span(-H, cut0), across, topF, false, ONE);
  else {
    const { z0, z1, floor } = sh.bed;
    grid(parts.paint, [-H, z0], across, topF, false, ONE);
    grid(parts.paint, [z1, cut0], across, topF, false, ONE);
    const bz = [z0, ...zz.filter((z) => z > z0 + 0.02 && z < z1 - 0.02), z1];
    const xi = W * 0.8;
    for (const sx of [1, -1]) {
      const rim: Surf = (z, u) => { const e = side(1, false)(z, 1); return [sx * lerp(e[0], xi, u), e[1], e[2]]; };
      grid(parts.trim, bz, [0, 1], rim, sx > 0, DARK);
      const wall: Surf = (z, u) => [sx * xi, lerp(topY(z), floor, u), z];
      grid(parts.trim, bz, [0, 1], wall, sx > 0, DARK);
    }
    parts.trim.quad([-xi, floor, z1], [xi, floor, z1], [xi, floor, z0], [-xi, floor, z0], undefined, rgb(0x2f3236));
    parts.trim.quad([-xi, topY(z1), z1], [xi, topY(z1), z1], [xi, floor, z1], [-xi, floor, z1], undefined, DARK);
    parts.trim.quad([xi, topY(z0), z0], [-xi, topY(z0), z0], [-xi, floor, z0], [xi, floor, z0], undefined, DARK);
    for (let k = 0; k < 7; k++) parts.trim.box(-xi + 0.2 + k * ((xi * 2 - 0.4) / 6), floor, (z0 + z1) / 2, 0.08, 0.02, z1 - z0 - 0.06, 0, BLACK);
  }

  // 前后脸
  const front: Surf = (u, v) => { const e = side(1, false)(H, v); return [e[0] * u, e[1] + (v > 0.9 ? sh.crown * (1 - u * u) * ((v - 0.9) / 0.1) : 0), e[2] + sh.bulge * (1 - u * u)]; };
  const rear: Surf = (u, v) => { const e = side(1, false)(-H, v); return [e[0] * u, e[1] + (v > 0.9 ? sh.crown * (1 - u * u) * ((v - 0.9) / 0.1) : 0), e[2] - sh.bulge * 0.55 * (1 - u * u)]; };
  grid(parts.paint, across, rows, front, false, ONE);
  grid(parts.paint, across, rows, rear, true, ONE);
  // 轮眉；底盘和轮拱内衬在 chassis.ts
  const t = parts.trim;
  const y0 = Math.min(...sh.bottom.map((q) => q[1])) + 0.03;
  if (sh.flare > 0.05) for (const c of zw) for (const sx of [1, -1]) {
    // 一圈连续的弧形轮眉：从车身鼓出来，在轮拱口收边
    const body = (a: number, q: number): P3 => {
      const z = c + Math.cos(a) * q; const y = Math.max(sill(z), spec.wheelR + Math.sin(a) * q);
      return [side(sx, false)(z, clamp01((y - sill(z)) / (topY(z) - sill(z))))[0], y, z];
    };
    const out = [[0.085, -0.004], [0.075, 0.022], [0.03, 0.036], [-0.004, 0.03], [-0.006, -0.03]];
    const f: Surf = (a, k) => { const i = Math.max(0, Math.min(3, Math.floor(k * 4))); const q = k * 4 - i; const p = body(a, sh.arch + lerp(out[i][0], out[i + 1][0], q)); return [p[0] + sx * lerp(out[i][1], out[i + 1][1], q), p[1], p[2]]; };
    patch(t, f, -0.35, Math.PI + 0.35, 0, 1, 22, 4, DARK, 0, sx < 0);
  }

  const neat = style === 'sedan' || style === 'wagon' || style === 'muscle';
  /** 贴地的跑车 */
  const low = style === 'sport' || style === 'hyper' || style === 'coupe';
  const twoDoor = low || style === 'muscle';
  // ── 座舱 ──
  const { a: za, b: zb, c: zc, d: zd, roof, half, windows, inset = 0.985 } = sh.cab;
  const baseX = (z: number) => side(1, false)(z, 1)[0] * inset;
  const cabSide = (sx: number): Surf => (u, v) => {
    const z0 = lerp(zd, za, u);
    const z1 = lerp(zc, zb, u);
    const x = lerp(baseX(z0), half, v) + 0.035 * Math.sin(v * Math.PI);
    const y = lerp(topY(z0) - 0.015, roof - 0.035 * (2 * u - 1) ** 2, v);
    return [sx * x, y, lerp(z0, z1, v)];
  };
  const screen = (u01: number): Surf => (u, v) => {
    const s = cabSide(1)(u01, v);
    const dir = u01 > 0.5 ? 1 : -1;
    return [s[0] * u, s[1] + lerp(sh.crown, 0.045, v) * (1 - u * u), s[2] + dir * lerp(0.13, 0.05, v) * (1 - u * u)];
  };
  const roofF: Surf = (u, v) => { const e = cabSide(1)(u, 1); const f0 = screen(1)(v, 1); const r0 = screen(0)(v, 1); return [e[0] * v, e[1] + 0.045 * (1 - v * v) + 0.03 * Math.sin(u * Math.PI) * (1 - v * v), lerp(r0[2], f0[2], u)]; };
  const cu = [0, 0.12, 0.3, 0.5, 0.7, 0.88, 1];
  const cv = [0, 0.3, 0.65, 1];
  grid(cab.paint, cu, cv, cabSide(1), true, ONE);
  grid(cab.paint, cu, cv, cabSide(-1), false, ONE);
  grid(cab.paint, [-1, -0.6, -0.2, 0.2, 0.6, 1], cv, screen(1), false, ONE);
  grid(cab.paint, [-1, -0.6, -0.2, 0.2, 0.6, 1], cv, screen(0), true, ONE);
  grid(cab.paint, cu, [-1, -0.7, -0.35, 0, 0.35, 0.7, 1], roofF, false, ONE);
  const GL: RGB = [1, 1, 1];
  patch(cab.glass, screen(1), -0.93, 0.93, 0.03, 0.95, 8, 4, GL, 0.007);
  patch(cab.glass, screen(0), -0.9, 0.9, style === 'pickup' ? 0.2 : 0.06, 0.92, 8, 4, GL, 0.007, true);
  for (const [w0, w1] of windows) {
    patch(cab.glass, cabSide(1), w0, w1, 0.09, 0.92, 5, 4, GL, 0.008, true);
    patch(cab.glass, cabSide(-1), w0, w1, 0.09, 0.92, 5, 4, GL, 0.008);
  }
  // 窗沿饰条
  for (const sx of [1, -1]) patch(cab.trim, cabSide(sx), 0.03, 0.97, 0.0, 0.05, 10, 1, neat ? CHROME : BLACK, 0.012, sx > 0);

  // ── 细节 ──
  const sideP = (part: Geo, z0: number, z1: number, v0: number, v1: number, col: RGB, off = 0.006, nu = 6, nv = 3) => {
    patch(part, side(1, false), z0, z1, v0, v1, nu, nv, col, off, true);
    patch(part, side(-1, false), z0, z1, v0, v1, nu, nv, col, off);
  };
  const seam = (z: number, v0: number, v1: number) => sideP(t, z, z + 0.014, v0, v1, BLACK, sh.scoop ? 0.007 : 0.004, 1, sh.scoop ? 16 : 8);
  const L1: RGB = [1, 1, 1];
  const doorF = style === 'hyper' ? 0.72 : za - (low ? 0.12 : 0.02);
  seam(doorF, 0.12, 1);
  if (twoDoor) seam(style === 'muscle' ? -0.86 : style === 'hyper' ? -0.42 : -0.66, 0.14, 1); else { seam(lerp(zd, za, windows.length > 2 ? 0.62 : 0.5), 0.12, 1); seam(Math.max(-spec.axleR + sh.arch + 0.02, zd + 0.1), 0.35, 1); }
  // 裙边
  sideP(t, -spec.axleR + sh.arch, spec.axleF - sh.arch, 0, 0.11, DARK, 0.012, 12, 1);
  // 把手与后视镜
  for (const sx of [1, -1]) {
    for (const z of twoDoor ? [style === 'muscle' ? -0.66 : style === 'hyper' ? -0.2 : -0.46] : [lerp(zd, za, 0.56), lerp(zd, za, 0.2)]) {
      const p = side(sx, false)(z, 0.86);
      (neat ? parts.metal : t).box(p[0] + sx * 0.015, p[1], p[2], 0.035, 0.035, 0.17, 0, neat ? CHROME : BLACK, { bottom: true });
    }
    const m = cabSide(sx)(0.93, 0.12);
    const tall = spec.height > 1.7;
    const mh = tall ? 0.115 : 0.07; const mw = tall ? 0.1 : 0.105;
    const at: P3 = [m[0] + sx * (tall ? 0.18 : 0.19), m[1] + mh * 0.9 + 0.01, m[2] - 0.05];
    const shellG = new Geo();
    loft(shellG, [{ z: -0.05, y: 0, w: mw, h: mh }, { z: 0.0, y: 0.002, w: mw * 1.04, h: mh * 1.04 }, { z: 0.06, y: 0.003, w: mw * 0.86, h: mh * 0.84 }, { z: 0.095, y: 0.0, w: mw * 0.45, h: mh * 0.45 }], ONE, 3);
    move(shellG, at[0], at[1], at[2]); append(cab.paint, shellG);
    cab.trim.beam([m[0] - sx * 0.02, m[1] - 0.005, m[2] - 0.01], [at[0] - sx * mw * 0.5, at[1] - mh * 0.6, at[2] + 0.02], 0.05, 0.03, BLACK);
    cab.glass.quad([at[0] - mw * 0.86, at[1] - mh * 0.8, at[2] - 0.054], [at[0] + mw * 0.86, at[1] - mh * 0.8, at[2] - 0.054], [at[0] + mw * 0.86, at[1] + mh * 0.8, at[2] - 0.054], [at[0] - mw * 0.86, at[1] + mh * 0.8, at[2] - 0.054]);
  }
  const F = (part: Geo, u0: number, u1: number, v0: number, v1: number, col: RGB, off = 0.008) => patch(part, front, Math.min(u0, u1), Math.max(u0, u1), v0, v1, 8, 2, col, off);
  const R = (part: Geo, u0: number, u1: number, v0: number, v1: number, col: RGB, off = 0.008) => patch(part, rear, Math.min(u0, u1), Math.max(u0, u1), v0, v1, 8, 2, col, off, true);
  const plate = (f: Surf, v: number, sgn: number) => {
    const p = f(0, v);
    parts.metal.box(p[0], p[1] - 0.06, p[2] + sgn * 0.02, 0.4, 0.17, 0.02, 0, rgb(0xe9e7db), { bottom: true });
    parts.metal.box(p[0], p[1] + 0.0, p[2] + sgn * 0.026, 0.3, 0.055, 0.02, 0, rgb(0x23324f), { bottom: true });
  };
  /** 斜角四边形贴片：四个角按 (参数a, 参数b) 给出，a 要沿增大方向 */
  type Q4 = [[number, number], [number, number], [number, number], [number, number]];
  const skew = (part: Geo, f: Surf, q: Q4, col: RGB, off: number, flip: boolean, nu = 8, nv = 3) => patch(part, (u, v) => {
    const a = lerp(lerp(q[0][0], q[1][0], u), lerp(q[3][0], q[2][0], u), v); const b = lerp(lerp(q[0][1], q[1][1], u), lerp(q[3][1], q[2][1], u), v);
    return f(a, b);
  }, 0, 1, 0, 1, nu, nv, col, off, flip);
  const mir = (q: Q4): Q4 => [[-q[1][0], q[1][1]], [-q[0][0], q[0][1]], [-q[3][0], q[3][1]], [-q[2][0], q[2][1]]];
  /** 前后脸左右对称的一对，u 为正的一侧 */
  const FQ = (part: Geo, q: Q4, col: RGB, off = 0.008) => { skew(part, front, q, col, off, false); skew(part, front, mir(q), col, off, false); };
  const RQ = (part: Geo, q: Q4, col: RGB, off = 0.008) => { skew(part, rear, q, col, off, true); skew(part, rear, mir(q), col, off, true); };
  /** 车侧一对：(z, v) */
  const SQ = (part: Geo, q: Q4, col: RGB, off = 0.014) => { skew(part, side(1, false), q, col, off, true, 10, 6); skew(part, side(-1, false), q, col, off, false, 10, 6); };
  /** 上表面一对：(z, u)，u 为正的一侧 */
  const TQ = (part: Geo, q: Q4, col: RGB, off = 0.008) => { skew(part, topF, q, col, off, false); skew(part, topF, [[q[3][0], -q[3][1]], [q[2][0], -q[2][1]], [q[1][0], -q[1][1]], [q[0][0], -q[0][1]]], col, off, false); };
  /** 贴着前后脸下沿伸出去的唇：前铲、扩散器 */
  const lipPlate = (f: Surf, sgn: number, out: number, y: number, col: RGB, span = 1) => {
    for (const [yy, fl] of [[y + 0.012, sgn > 0], [y - 0.012, sgn < 0]] as const) patch(t, (u, v) => { const p = f(u, 0); return [p[0] * (1 + 0.02 * v), yy, p[2] + sgn * (v * out - 0.12 * (1 - v))]; }, -span, span, 0, 1, 12, 1, col, 0, !fl);
    patch(t, (u, v) => { const p = f(u, 0); return [p[0] * 1.02, y + (v - 0.5) * 0.024, p[2] + sgn * out]; }, -span, span, 0, 1, 12, 1, col, 0, sgn < 0);
  };
  /** 尾翼：两片支架托着一块弧形翼板 */
  const wing = (w: number, y: number, z: number, chord: number, foot: number, paint = true) => {
    const f: Surf = (u, v) => [u * w, y + 0.05 * v - 0.025 * u * u + 0.03 * v * v, z - v * chord];
    patch(paint ? parts.paint : t, (u, v) => { const p = f(u, v); return [p[0], p[1] + 0.02 * Math.sin(Math.min(1, v * 1.2) * Math.PI) + 0.012, p[2]]; }, -1, 1, 0, 1, 10, 4, paint ? ONE : BLACK);
    patch(t, f, -1, 1, 0, 1, 10, 4, BLACK, 0, true);
    for (const s of [1, -1]) {
      t.beam([s * w, y - 0.05, z + 0.02], [s * w, y + 0.05, z - chord - 0.02], 0.014, 0.16, BLACK);
      const b = topF(z - chord * 0.3, (s * w * 0.62) / side(1, false)(z - chord * 0.3, 1)[0]);
      t.beam([s * w * 0.62, b[1] - 0.02, z - chord * 0.3 + foot], [s * w * 0.62, y - 0.005, z - chord * 0.35], 0.022, 0.13, BLACK);
    }
  };
  /** 圆灯：朝前或朝后的一圈 */
  const round = (part: Geo, x: number, y: number, z: number, r: number, sgn: number, col: RGB, d = 0.03) => { const g = new Geo(); g.cyl(0, 0, 0, r, r, d, 18, col); rotX(g, (sgn * Math.PI) / 2); move(g, x, y, z); append(part, g); };
  const tips = (list: readonly [number, number][], r = 0.048) => { for (const [x, y] of list) { const z = rear(x / W, 0.1)[2]; const g = new Geo(); g.cyl(0, 0, 0, r, r * 1.08, 0.15, 14, CHROME, false); g.cyl(0, 0.005, 0, r * 0.86, r * 0.9, 0.13, 14, BLACK); rotX(g, -Math.PI / 2); move(g, x, y, z + 0.09); append(parts.metal, g); } };
  if (spec.wing === 'track' && wingsOf(spec).includes('track')) {
    // 赛道大尾翼：高、宽、两层
    const z = -H + 0.4; const y = Math.min(roof + 0.06, topY(z) + 0.38);
    wing(W * 0.88, y, z, 0.36, 0.05, false);
    patch(t, (u, v) => [u * W * 0.87, y + 0.1 + 0.07 * v - 0.025 * u * u, z - 0.3 - v * 0.13], -1, 1, 0, 1, 10, 2, DARK);
    patch(t, (u, v) => [u * W * 0.87, y + 0.09 + 0.07 * v - 0.025 * u * u, z - 0.3 - v * 0.13], -1, 1, 0, 1, 10, 2, BLACK, 0, true);
  }
  if (style === 'sport') {
    // 前脸：大嘴中网、两侧斜切进气口、贴着翼子板往后拉的大灯
    skew(t, front, [[-0.6, 0.1], [0.6, 0.1], [0.5, 0.62], [-0.5, 0.62]], BLACK, 0.006, false, 14, 4);
    for (let k = 0; k < 6; k++) { const u = 0.07 + k * 0.088; FQ(parts.metal, [[u, 0.13], [u + 0.014, 0.13], [u + 0.011, 0.59], [u - 0.003, 0.59]], STEEL, 0.02); }
    FQ(t, [[0.68, 0.08], [0.98, 0.12], [0.97, 0.5], [0.76, 0.4]], BLACK);
    FQ(parts.paint, [[0.7, 0.23], [0.985, 0.29], [0.985, 0.34], [0.71, 0.27]], ONE, 0.03);
    TQ(parts.glass, [[1.62, 0.8], [2.18, 0.52], [2.2, 0.97], [1.72, 0.97]], ONE, 0.008);
    TQ(parts.head, [[1.7, 0.915], [2.17, 0.89], [2.18, 0.95], [1.72, 0.95]], ONE, 0.015);
    TQ(parts.head, [[1.98, 0.7], [2.12, 0.64], [2.14, 0.78], [2.01, 0.82]], ONE, 0.014);
    
    lipPlate(front, 1, 0.07, sill(H) - 0.01, BLACK);
    // 机盖散热口、翼子板后的出风口、门槛侧裙
    TQ(t, [[0.98, 0.3], [1.5, 0.26], [1.56, 0.4], [1.06, 0.46]], BLACK, 0.005);
    for (let k = 0; k < 3; k++) TQ(parts.paint, [[1.08 + k * 0.14, 0.31], [1.12 + k * 0.14, 0.305], [1.18 + k * 0.14, 0.425], [1.14 + k * 0.14, 0.43]], ONE, 0.018);
    SQ(t, [[0.66, 0.3], [0.93, 0.24], [0.95, 0.68], [0.8, 0.72]], BLACK);
    SQ(parts.metal, [[0.62, 0.52], [0.93, 0.5], [0.93, 0.54], [0.62, 0.55]], STEEL, 0.02);
    SQ(t, [[-0.98, 0.52], [-0.74, 0.46], [-0.7, 0.78], [-0.86, 0.8]], BLACK);
    // 尾部：贯穿尾灯、扩散器、四出排气、上翘的鸭尾
    skew(t, rear, [[-0.97, 0.58], [0.97, 0.58], [0.97, 0.9], [-0.97, 0.9]], BLACK, 0.005, true, 14, 3);
    skew(parts.tail, rear, [[-0.98, 0.78], [0.98, 0.78], [0.98, 0.835], [-0.98, 0.835]], L1, 0.014, true, 16, 1);
    RQ(parts.tail, [[0.62, 0.68], [0.98, 0.72], [0.98, 0.8], [0.6, 0.8]], L1, 0.012);
    SQ(parts.tail, [[-H + 0.003, 0.72], [-H + 0.2, 0.8], [-H + 0.24, 0.84], [-H + 0.003, 0.84]], L1, 0.01);
    skew(t, rear, [[-0.9, 0.0], [0.9, 0.0], [0.8, 0.36], [-0.8, 0.36]], BLACK, 0.008, true, 12, 3);
    for (const x of [-0.5, -0.25, 0, 0.25, 0.5]) { const p = rear(x, 0.02); t.beam([p[0], p[1] + 0.09, p[2] + 0.02], [p[0], p[1] - 0.03, p[2] - 0.09], 0.016, 0.13, DARK); }
    tips(sh.pipes!);
    patch(parts.paint, (u, v) => { const p = topF(-H + 0.32 - v * 0.34, u * 0.97); return [p[0], p[1] + 0.085 * v * v * (1 - 0.35 * u ** 4), p[2] - 0.03 * v]; }, -1, 1, 0, 1, 14, 5, ONE, 0.004);
    patch(t, (u, v) => { const p = topF(-H - 0.02, u * 0.97); return [p[0], p[1] + lerp(-0.03, 0.082 * (1 - 0.35 * u ** 4), v), p[2] - 0.028 * v]; }, -1, 1, 0, 1, 14, 2, BLACK, 0, true);
    plate(rear, 0.47, -1);
  } else if (style === 'hyper') {
    // 尖鼻子、悬浮的前翼、竖着的灯带
    skew(t, front, [[-0.96, 0.05], [0.96, 0.05], [0.7, 0.5], [-0.7, 0.5]], BLACK, 0.006, false, 16, 4);
    skew(parts.paint, front, [[-0.16, 0.05], [0.16, 0.05], [0.3, 0.5], [-0.3, 0.5]], ONE, 0.03, false, 6, 4);
    skew(parts.paint, front, [[-0.99, 0.16], [0.99, 0.16], [0.99, 0.24], [-0.99, 0.24]], ONE, 0.035, false, 16, 1);
    TQ(parts.glass, [[1.72, 0.86], [2.2, 0.66], [2.28, 0.98], [1.8, 0.985]], ONE, 0.007);
    for (let k = 0; k < 3; k++) TQ(parts.head, [[1.84 + k * 0.14, 0.86 - k * 0.055], [1.9 + k * 0.14, 0.84 - k * 0.055], [1.94 + k * 0.14, 0.965], [1.88 + k * 0.14, 0.965]], ONE, 0.014);
    lipPlate(front, 1, 0.1, sill(H) - 0.015, BLACK);
    TQ(t, [[1.25, 0.18], [1.85, 0.12], [1.8, 0.46], [1.35, 0.5]], BLACK, 0.004);
    // 侧面大进气口与刀锋
    SQ(t, [[-0.76, 0.26], [-0.2, 0.36], [-0.16, 0.7], [-0.78, 0.86]], BLACK, 0.018);
    SQ(parts.paint, [[-0.8, 0.52], [0.25, 0.44], [0.25, 0.5], [-0.8, 0.64]], ONE, 0.045);
    SQ(t, [[0.74, 0.3], [0.92, 0.26], [0.94, 0.8], [0.84, 0.84]], BLACK);
    // 发动机盖百叶
    for (let k = 0; k < 4; k++) skew(t, topF, [[-1.98 + k * 0.05, -0.5], [-1.95 + k * 0.05, -0.5], [-1.95 + k * 0.05, 0.5], [-1.98 + k * 0.05, 0.5]], BLACK, 0.012, false, 1, 8);
    skew(t, rear, [[-0.97, 0.36], [0.97, 0.36], [0.97, 0.92], [-0.97, 0.92]], BLACK, 0.01, true, 18, 6);
    for (const v of [0.86, 0.62]) skew(parts.tail, rear, [[-0.98, v], [0.98, v], [0.98, v + 0.03], [-0.98, v + 0.03]], L1, 0.02, true, 18, 1);
    RQ(parts.tail, [[0.9, 0.62], [0.96, 0.62], [0.96, 0.89], [0.9, 0.89]], L1, 0.02);
    SQ(parts.tail, [[-H + 0.003, 0.86], [-H + 0.24, 0.88], [-H + 0.24, 0.9], [-H + 0.003, 0.9]], L1, 0.01);
    for (const x of [-0.66, -0.4, -0.14, 0.14, 0.4, 0.66]) { const p = rear(x, 0.02); t.beam([p[0], p[1] + 0.12, p[2] + 0.04], [p[0], p[1] - 0.05, p[2] - 0.12], 0.014, 0.16, DARK); }
    tips(sh.pipes!, 0.06);
    if (!spec.wing || spec.wing === 'stock') wing(0.86, 1.02, -1.98, 0.34, 0.1);
    plate(rear, 0.42, -1);
  } else if (style === 'muscle') {
    // 整幅黑中网里藏着四只圆灯，镀铬保险杠，机盖进气与双条纹
    skew(t, front, [[-0.94, 0.5], [0.94, 0.5], [0.94, 0.9], [-0.94, 0.9]], BLACK, 0.004, false, 12, 3);
    for (let k = 0; k < 5; k++) F(t, -0.6, 0.6, 0.55 + k * 0.07, 0.565 + k * 0.07, DARK, 0.02);
    for (const s of [1, -1]) for (const u of [0.68, 0.86]) { const p = front(s * u, 0.7); round(parts.metal, p[0], p[1], p[2] - 0.01, 0.092, 1, CHROME, 0.03); round(parts.head, p[0], p[1], p[2] + 0.0, 0.078, 1, ONE, 0.032); }
    { const p = front(0, 0.36); const q = rear(0, 0.36); for (const [z, sg] of [[p[2], 1], [q[2], -1]] as const) { parts.metal.box(0, (sg > 0 ? p : q)[1] - 0.05, z + sg * 0.03, spec.width * 0.97, 0.13, 0.11, 0, CHROME, { bottom: true }); for (const s of [1, -1]) parts.metal.box(s * spec.width * 0.475, (sg > 0 ? p : q)[1] - 0.05, z - sg * 0.1, 0.06, 0.13, 0.3, 0, CHROME, { bottom: true }); } }
    skew(t, front, [[-0.7, 0.03], [0.7, 0.03], [0.66, 0.24], [-0.66, 0.24]], BLACK, 0.006, false, 10, 2);
    { const g = new Geo(); loft(g, [{ z: 0.78, y: 0, w: 0.2, h: 0.02 }, { z: 1.0, y: 0.01, w: 0.24, h: 0.055 }, { z: 1.42, y: 0.012, w: 0.25, h: 0.07 }], ONE, 5); const y = topF(1.15, 0)[1]; move(g, 0, y, 0); append(parts.paint, g); t.quad([-0.22, y - 0.03, 1.426], [0.22, y - 0.03, 1.426], [0.22, y + 0.066, 1.426], [-0.22, y + 0.066, 1.426], undefined, BLACK); }
    const cream = rgb(0xe9e2d0);
    for (const s of [1, -1]) {
      const x = s * 0.17; const w = 0.075;
      const band = (to: Geo, z0: number, z1: number, n: number) => patch(to, (z, k) => { const e = side(1, false)(z, 1)[0]; const u = (x + (k - 0.5) * 2 * w) / e; return topF(z, u); }, z0, z1, 0, 1, n, 1, cream, 0.007);
      band(parts.trim, za + 0.02, 0.76, 2); band(parts.trim, 1.46, H - 0.03, 10); band(parts.trim, -H + 0.02, zd - 0.02, 8);
      patch(cab.trim, (u, k) => roofF(u, (x + (k - 0.5) * 2 * w) / half), 0.02, 0.98, 0, 1, 8, 1, cream, 0.007, true);
    }
    skew(t, rear, [[-0.94, 0.56], [0.94, 0.56], [0.94, 0.9], [-0.94, 0.9]], BLACK, 0.004, true, 12, 2);
    for (const s of [1, -1]) for (let k = 0; k < 3; k++) R(parts.tail, s * (0.42 + k * 0.17), s * (0.56 + k * 0.17), 0.62, 0.85, L1, 0.014);
    SQ(parts.metal, [[-1.0, 0.1], [0.98, 0.1], [0.98, 0.135], [-1.0, 0.135]], CHROME, 0.016);
    SQ(t, [[-1.02, 0.62], [-0.9, 0.62], [-0.9, 0.84], [-0.98, 0.84]], BLACK);
    tips(sh.pipes!, 0.052);
    plate(rear, 0.72, -1);
  } else if (style === 'hatch') {
    skew(t, front, [[-0.82, 0.05], [0.82, 0.05], [0.66, 0.44], [-0.66, 0.44]], BLACK, 0.006, false, 12, 3);
    skew(t, front, [[-0.5, 0.66], [0.5, 0.66], [0.46, 0.8], [-0.46, 0.8]], BLACK, 0.006, false, 8, 2);
    F(parts.tail, -0.5, 0.5, 0.63, 0.65, L1, 0.012);
    for (const s of [1, -1]) { const p = front(s * 0.76, 0.74); round(parts.metal, p[0], p[1], p[2] - 0.05, 0.12, 1, CHROME, 0.06); round(parts.head, p[0], p[1], p[2] - 0.045, 0.1, 1, ONE, 0.065); const q = front(s * 0.72, 0.24); round(parts.head, q[0], q[1], q[2] - 0.015, 0.05, 1, ONE, 0.035); }
    lipPlate(front, 1, 0.05, sill(H) - 0.005, BLACK);
    for (const s of [1, -1]) R(parts.tail, s * 0.72, s * 0.99, 0.6, 0.94, L1); SQ(parts.tail, [[-H + 0.003, 0.6], [-H + 0.16, 0.66], [-H + 0.2, 0.94], [-H + 0.003, 0.94]], L1, 0.009);
    skew(t, rear, [[-0.88, 0], [0.88, 0], [0.8, 0.26], [-0.8, 0.26]], BLACK, 0.008, true, 10, 2);
    tips(sh.pipes!, 0.045);
    // 车顶尾翼与黑色 A 柱
    for (const [dy, fl] of [[0.03, true], [0.0, false]] as const) patch(fl ? cab.paint : cab.trim, (u, v) => { const e = screen(0)(u * 0.98, 0.985); return [e[0], e[1] + dy + 0.015 * v, e[2] + 0.06 - v * 0.26]; }, -1, 1, 0, 1, 10, 2, fl ? ONE : BLACK, 0, !fl);
    SQ(t, [[-0.75, 0.13], [0.8, 0.13], [0.8, 0.2], [-0.75, 0.2]], BLACK, 0.01);
    plate(front, 0.55, 1); plate(rear, 0.46, -1);
  } else if (style === 'coupe') {
    skew(t, front, [[-0.72, 0.04], [0.72, 0.04], [0.6, 0.56], [-0.6, 0.56]], BLACK, 0.006, false, 14, 4);
    for (let k = 0; k < 3; k++) F(t, -0.6, 0.6, 0.16 + k * 0.13, 0.175 + k * 0.13, DARK, 0.02);
    FQ(t, [[0.79, 0.06], [0.98, 0.1], [0.98, 0.46], [0.84, 0.44]], BLACK);
    TQ(parts.glass, [[1.74, 0.62], [2.1, 0.52], [2.12, 0.96], [1.74, 0.96]], ONE, 0.008);
    for (const u of [0.63, 0.83]) { TQ(parts.head, [[1.88, u], [2.04, u - 0.02], [2.05, u + 0.11], [1.89, u + 0.12]], ONE, 0.014); }
    lipPlate(front, 1, 0.1, sill(H) - 0.012, BLACK);
    skew(t, topF, [[0.98, -0.34], [1.42, -0.28], [1.42, 0.28], [0.98, 0.34]], BLACK, 0.004, false, 4, 8);
    for (let k = 0; k < 4; k++) skew(parts.paint, topF, [[1.02 + k * 0.1, -0.31], [1.055 + k * 0.1, -0.31], [1.055 + k * 0.1, 0.31], [1.02 + k * 0.1, 0.31]], ONE, 0.02, false, 1, 8);
    SQ(t, [[0.7, 0.34], [0.88, 0.28], [0.9, 0.7], [0.76, 0.7]], BLACK);
    skew(t, rear, [[-0.97, 0.56], [0.97, 0.56], [0.97, 0.88], [-0.97, 0.88]], BLACK, 0.005, true, 12, 2);
    for (const s of [1, -1]) for (const u of [0.58, 0.84]) { const p = rear(s * u, 0.72); round(parts.tail, p[0], p[1], p[2] + 0.02, 0.085, -1, ONE, 0.04); round(t, p[0], p[1], p[2] - 0.012, 0.036, -1, BLACK, 0.012); }
    skew(t, rear, [[-0.92, 0], [0.92, 0], [0.84, 0.3], [-0.84, 0.3]], BLACK, 0.008, true, 12, 3);
    for (const x of [-0.45, -0.15, 0.15, 0.45]) { const p = rear(x, 0.02); t.beam([p[0], p[1] + 0.08, p[2] + 0.02], [p[0], p[1] - 0.03, p[2] - 0.08], 0.016, 0.12, DARK); }
    tips(sh.pipes!, 0.056);
    if (!spec.wing || spec.wing === 'stock') wing(0.8, 1.17, -1.86, 0.3, 0.06);
    plate(rear, 0.45, -1);
  } else if (style === 'sedan' || style === 'wagon') {
    F(t, -0.5, 0.5, 0.46, 0.76, BLACK); F(t, -0.85, 0.85, 0.05, 0.22, DARK);
    for (let k = 0; k < 4; k++) F(parts.metal, -0.48, 0.48, 0.5 + k * 0.065, 0.515 + k * 0.065, CHROME, 0.014);
    for (const s of [1, -1]) F(parts.head, s * 0.55, s * 0.99, 0.62, 0.8, L1);
    sideP(parts.head, H - 0.26, H - 0.005, 0.62, 0.8, L1);
    for (const s of [1, -1]) R(parts.tail, s * 0.48, s * 0.99, 0.66, 0.84, L1);
    sideP(parts.tail, -H + 0.003, -H + 0.24, 0.66, 0.84, L1);
    R(parts.metal, -0.46, 0.46, 0.74, 0.77, CHROME); R(t, -0.9, 0.9, 0.02, 0.2, DARK);
    plate(front, 0.34, 1); plate(rear, 0.5, -1);
    if (style === 'wagon') for (const s of [1, -1]) cab.trim.beam([s * 0.56, roof + 0.05, zc + 0.1], [s * 0.56, roof + 0.05, zb - 0.1], 0.04, 0.045, BLACK);
  } else {
    const pick = style === 'pickup';
    const heavy = style === 'armor';
    F(t, -0.62, 0.62, 0.5, 0.86, BLACK);
    for (let k = -3; k <= 3; k++) F(pick ? parts.metal : parts.paint, k * 0.165 - 0.02, k * 0.165 + 0.02, 0.5, 0.86, pick ? CHROME : ONE, 0.016);
    for (const s of [1, -1]) F(parts.head, s * 0.68, s * 0.96, 0.56, 0.84, L1);
    for (const s of [1, -1]) R(parts.tail, s * 0.84, s * 0.98, 0.42, 0.86, L1);
    sideP(parts.tail, -H + 0.003, -H + 0.1, 0.42, 0.86, L1);
    // 保险杠
    const bf = front(0, 0.2); const br = rear(0, 0.2);
    (pick ? parts.metal : t).box(0, bf[1] - 0.12, bf[2] + 0.02, spec.width * 0.96, 0.26, 0.2, 0, pick ? CHROME : DARK, { bottom: true });
    (pick ? parts.metal : t).box(0, br[1] - 0.12, br[2] - 0.03, spec.width * 0.94, 0.24, 0.18, 0, pick ? CHROME : DARK, { bottom: true });
    plate(front, 0.32, 1);
    if (pick) {
      // 防滚架与射灯
      for (const s of [1, -1]) { t.beam([s * 0.8, 1.12, -0.92], [s * 0.72, 1.86, -0.86], 0.08, 0.08, BLACK); t.beam([s * 0.72, 1.86, -0.86], [s * 0.8, 1.14, -1.9], 0.07, 0.07, BLACK); }
      t.beam([-0.72, 1.86, -0.86], [0.72, 1.86, -0.86], 0.08, 0.08, BLACK);
      for (const x of [-0.5, -0.17, 0.17, 0.5]) { t.box(x, 1.9, -0.86, 0.24, 0.17, 0.12, 0, BLACK, { bottom: true }); parts.head.box(x, 1.915, -0.79, 0.2, 0.13, 0.02, 0, L1); }
      plate(rear, 0.55, -1);
    } else if (style === 'truck') {
      const box = rgb(0xe6e4dc);
      t.box(0, 0.94, -1.08, 2.26, 1.92, 4.56, 0, box);
      for (let k = 0; k < 7; k++) for (const s of [1, -1]) t.box(s * 1.135, 1.0, -3.1 + k * 0.67, 0.03, 1.8, 0.06, 0, rgb(0xc9c7bf));
      for (const s of [1, -1]) t.box(s * 0.56, 1.0, -3.375, 1.06, 1.78, 0.03, 0, rgb(0xd4d2ca));
      t.box(0, 1.4, -3.4, 0.05, 0.9, 0.03, 0, STEEL);
      plate(rear, 0.4, -1);
    } else if (style === 'van') {
      for (const s of [1, -1]) sideP(t, s > 0 ? 0.62 : -1.9, s > 0 ? 0.64 : -0.55, 0.86, 0.88, BLACK, 0.006, 4, 1);
      plate(rear, 0.55, -1);
    } else if (heavy) {
      // 防撞铲、射击口、爬梯
      const f = front(0, 0.3);
      t.beam([-1.1, 0.62, H + 0.34], [1.1, 0.62, H + 0.34], 0.16, 0.5, BLACK);
      t.beam([-1.1, 0.98, H + 0.2], [1.1, 0.98, H + 0.2], 0.14, 0.12, BLACK);
      for (const s of [1, -1]) { t.beam([s * 0.8, 0.8, H - 0.1], [s * 0.8, 0.72, H + 0.36], 0.14, 0.14, BLACK); t.beam([s * 0.72, 1.5, 2.2], [s * 0.72, 2.5, 1.5], 0.05, 0.05, BLACK); }
      for (const z of [-2.1, -1.2, -0.3]) for (const s of [1, -1]) cab.trim.box(s * 1.07, 1.72, z, 0.05, 0.12, 0.2, 0, BLACK, { bottom: true });
      t.box(0, 0.7, -H - 0.12, 1.5, 0.1, 0.3, 0, BLACK, { bottom: true });
      plate(front, f[1] > 0 ? 0.62 : 0.6, 1); plate(rear, 0.5, -1);
    } else {
      for (const s of [1, -1]) { cab.trim.beam([s * 0.68, roof + 0.07, zc + 0.15], [s * 0.68, roof + 0.07, zb - 0.1], 0.05, 0.05, BLACK); for (const z of [zc + 0.2, (zb + zc) / 2, zb - 0.15]) cab.trim.box(s * 0.68, roof - 0.02, z, 0.05, 0.09, 0.08, 0, BLACK); }
      for (const z of [-1.6, -1.05, -0.5, 0.05]) cab.trim.beam([-0.68, roof + 0.075, z], [0.68, roof + 0.075, z], 0.05, 0.03, BLACK);
      // 备胎
      const w = wheelGeometry(spec); const g = new Geo().add(w); scaleGeo(g, 0.92); rotY(g, -Math.PI / 2); move(g, 0.12, 0.98, -H - 0.13); append(t, g);
      // 防撞杠与涉水喉
      t.beam([-0.55, 0.62, H + 0.12], [0.55, 0.62, H + 0.12], 0.08, 0.08, BLACK); t.beam([-0.42, 0.98, H + 0.1], [0.42, 0.98, H + 0.1], 0.07, 0.07, BLACK);
      for (const s of [1, -1]) t.beam([s * 0.55, 0.62, H + 0.12], [s * 0.42, 0.98, H + 0.1], 0.07, 0.07, BLACK);
      t.beam([-0.98, 1.05, 1.0], [-0.84, 1.85, 0.52], 0.07, 0.07, BLACK);
    }
  }

  // ── 底盘 ──
  const under = newParts();
  const arms = buildChassis(spec, { H, arch: sh.arch, edge: (z) => side(1, false)(z, 0)[0], sill, rim: (z) => side(1)(z, 0)[0], front: (u) => front(u, 0), rear: (u) => rear(u, 0) }, under.trim, under.metal, {
    engine: sh.engine ?? 'front', ladder: !!sh.ladder, aero: !!sh.aero, pipes: sh.pipes ?? [[0.62, sill(-H) - 0.02]], tail: rear(0, 0)[2], fine,
  });

  // ── 涂装 ──
  const decal = new Geo();
  if (spec.livery) {
    const zF = spec.axleF - sh.arch - 0.05;
    const zR = -spec.axleR + sh.arch + 0.05;
    const mid = (zb + zc) / 2;
    if (spec.livery === 'taxi') {
      cab.trim.box(0, roof + 0.03, mid + 0.2, 0.62, 0.17, 0.2, 0, rgb(0xf6f4ec), { bottom: true });
      const w = Math.min(0.55, (zF - zR) * 0.3);
      for (const sx of [1, -1]) {
        for (const [z0, v0, v1, hw, u0] of [[(zF + zR) / 2 + 0.42, 0.4, 0.72, w * 0.62, 0], [(zF + zR) / 2 - 0.42, 0.44, 0.62, w * 0.72, 0.5]] as const) decalPatch(decal, (u, v) => side(sx, false)(z0 + (u - 0.5) * 2 * hw * -sx, lerp(v0, v1, v)), u0, 0);
      }
    } else {
      const swat = spec.livery === 'swat';
      const band = rgb(0xeceeee);
      // 警车是黑白车：黑车身、白车门；特警车是深色车身一道白条
      if (swat) { sideP(t, zR, zF, 0.4, 0.74, band, 0.007, 14, 2); sideP(t, -H + 0.12, H - 0.2, 0.88, 0.93, band, 0.007, 24, 1); }
      else sideP(t, zR + 0.06, zF - 0.06, 0.1, 0.97, band, 0.007, 14, 5);
      const w = Math.min(0.62, (zF - zR) * 0.32);
      const zc0 = (zF + zR) / 2;
      const u0 = swat ? 0.5 : 0;
      for (const sx of [1, -1]) {
        const f: Surf = (u, v) => side(sx, false)(zc0 + (u - 0.5) * 2 * w * -sx, lerp(0.42, 0.72, v));
        decalPatch(decal, f, u0, 2);
      }
      cab.trim.box(0, roof + 0.02, mid + 0.1, spec.width * 0.6, 0.07, 0.34, 0, BLACK, { bottom: true });
      // 车顶的字给航拍视角看
      const rw = half * 0.8;
      const rf: Surf = (u, v) => [(0.5 - u) * 2 * rw, roof + 0.056, mid - 0.62 + (v - 0.5) * rw];
      if (!low) decalPatch(decal, rf, u0, 1);
    }
  }
  const shell: Shell = {
    side: cabSide, screen, roof: roofF, body: (sx) => side(sx, false), windows: [...windows].sort((p, q) => p[0] - q[0]), a: za, b: zb, c: zc, d: zd, top: roof, belt: topY(za), floor: y0 + 0.035, fire: Math.min(sh.cab.a, spec.axleF - sh.arch + 0.02), half, rearGlass: style === 'pickup' ? 0.2 : 0.06,
  };
  return { parts, cab, under, arms, decal, shell };
}
/** 带贴图坐标的薄片；字图集三排（自下而上）：0 出租车，1 白字，2 深字；左列 POLICE，右列 SWAT */
function decalPatch(g: Geo, f: Surf, u0: number, row: 0 | 1 | 2) {
  const base = g.count;
  const n = 6;
  const e = 1e-3;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= n; i++) {
    const u = i / n;
    const p = f(u, j);
    const a = f(u + e, j); const b = f(u - e, j); const c = f(u, j + e); const d = f(u, j - e);
    const nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
    const ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
    const nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
    const l = Math.hypot(nx, ny, nz) || 1;
    g.v(p[0] + (nx / l) * 0.014, p[1] + (ny / l) * 0.014, p[2] + (nz / l) * 0.014, nx / l, ny / l, nz / l, u0 + u * 0.5, (row + j) / 3);
  }
  const w = n + 1;
  for (let i = 0; i < n; i++) { const k = base + i; g.idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w); }
}


// ───────────────────────── 小工具 ─────────────────────────

function append(to: Geo, from: Geo) { to.add(from.geometry()); }
function mapGeo(g: Geo, f: (x: number, y: number, z: number, n: boolean) => P3) {
  const pos = g.pos.view; const nor = g.nor.view;
  for (let i = 0; i < pos.length; i += 3) {
    [pos[i], pos[i + 1], pos[i + 2]] = f(pos[i], pos[i + 1], pos[i + 2], false);
    [nor[i], nor[i + 1], nor[i + 2]] = f(nor[i], nor[i + 1], nor[i + 2], true);
  }
}
const move = (g: Geo, dx: number, dy: number, dz: number) => mapGeo(g, (x, y, z, n) => (n ? [x, y, z] : [x + dx, y + dy, z + dz]));
const scaleGeo = (g: Geo, k: number) => mapGeo(g, (x, y, z, n) => (n ? [x, y, z] : [x * k, y * k, z * k]));
const rotX = (g: Geo, a: number) => { const c = Math.cos(a); const s = Math.sin(a); mapGeo(g, (x, y, z) => [x, y * c - z * s, y * s + z * c]); };
const rotY = (g: Geo, a: number) => { const c = Math.cos(a); const s = Math.sin(a); mapGeo(g, (x, y, z) => [x * c + z * s, y, -x * s + z * c]); };

/** 轮子：轴向为 x，外侧朝 +x */
const RIMS: Partial<Record<ShapeId, RimId>> = { sport: 'twin', hyper: 'blade', muscle: 'dish', hatch: 'mesh', coupe: 'ten', wagon: 'ten' };
/** 这辆车现在（或原厂）是哪种轮毂 */
export const rimOf = (spec: VehicleSpec): RimId => spec.rim ?? RIMS[spec.shape ?? spec.id] ?? 'five';
const RIM_COLORS: Partial<Record<ShapeId, number>> = { sport: 0x565c63, hyper: 0x2f3338, muscle: 0xc4cace, hatch: 0xdedfda, coupe: 0xc79a3c, pickup: 0x9aa1a7, suv: 0x44494e };
export function wheelGeometry(spec: VehicleSpec): BufferGeometry {
  const g = new Geo();
  const R = spec.wheelR;
  const w = spec.wheelW / 2;
  const seg = 26;
  const ring = (prof: [number, number][], col: RGB) => {
    const base = g.count;
    for (let k = 0; k < prof.length - 1; k++) {
      const [x0, r0] = prof[k]; const [x1, r1] = prof[k + 1];
      const l = Math.hypot(x1 - x0, r1 - r0) || 1;
      const nx = -(r1 - r0) / l; const nr = (x1 - x0) / l;
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2; const c = Math.cos(a); const s = Math.sin(a);
        g.v(x0, r0 * c, r0 * s, nx, nr * c, nr * s, 0, 0, col);
        g.v(x1, r1 * c, r1 * s, nx, nr * c, nr * s, 0, 0, col);
      }
      const b = base + k * (seg + 1) * 2;
      for (let i = 0; i < seg; i++) { const q = b + i * 2; g.idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    }
  };
  const rr = R * (spec.bike ? 0.76 : spec.wheelR > 0.4 ? 0.62 : (spec.shape ?? spec.id) in RIMS ? 0.75 : 0.71);
  ring([[-w, rr], [-w, R * 0.93], [-w * 0.72, R], [w * 0.72, R], [w, R * 0.93], [w, rr]], RUBBER);
  const shape = spec.shape ?? spec.id;
  const rim = rimOf(spec);
  const RIM = rgb(spec.rimColor ?? RIM_COLORS[shape] ?? 0xb9c0c5);
  ring([[w, rr], [w * 0.92, rr * 0.93], [-w * 0.6, rr * 0.9]], RIM);
  ring([[-w * 0.95, rr * 0.9], [-w, rr]], RIM);
  // 辐条：a0/a1 是内外两端的角度，r0/r1 是半径比例，x0/x1 是内外两端的深浅
  const spoke = (a0: number, a1: number, r0: number, r1: number, x0: number, x1: number, wide: number, col = RIM) =>
    g.beam([x0, Math.cos(a0) * rr * r0, Math.sin(a0) * rr * r0], [x1, Math.cos(a1) * rr * r1, Math.sin(a1) * rr * r1], rr * wide, 0.035, col);
  const face = w * 0.7; const out = w * 0.84;
  if (spec.bike) { for (let i = 0; i < 6; i++) for (const f of [face, -face]) { const a = (i / 6) * Math.PI * 2; spoke(a, a, 0.16, 0.95, f * 0.9, f, 0.24); } } else for (let i = 0, n = { five: 5, twin: 5, ten: 10, mesh: 8, dish: 5, blade: 9 }[rim]; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    if (rim === 'five') spoke(a, a, 0.16, 0.95, face * 0.9, face, 0.24);
    else if (rim === 'twin') for (const s of [1, -1]) spoke(a + s * 0.2, a + s * 0.13, 0.14, 0.97, face * 0.86, out, 0.1);
    else if (rim === 'ten') spoke(a, a, 0.14, 0.97, face * 0.86, out, 0.1);
    else if (rim === 'mesh') for (const s of [1, -1]) spoke(a, a + s * 0.42, 0.2, 0.97, face * 0.8, out, 0.065);
    else if (rim === 'dish') spoke(a, a, 0.1, 0.82, face * 0.5, face * 0.35, 0.34);
    else spoke(a, a + 0.5, 0.2, 0.97, face * 0.9, out, 0.12);
  }
  if (rim === 'dish' && !spec.bike) ring([[w * 0.98, rr * 0.99], [w * 0.4, rr * 0.8], [w * 0.36, rr * 0.7]], CHROME);
  const disc = (x: number, r: number, col: RGB, sgn: number) => {
    const b = g.v(x, 0, 0, sgn, 0, 0, 0, 0, col);
    for (let i = 0; i <= 18; i++) { const a = (i / 18) * Math.PI * 2; g.v(x, Math.cos(a) * r, Math.sin(a) * r, sgn, 0, 0, 0, 0, col); }
    for (let i = 0; i < 18; i++) if (sgn > 0) g.idx.push(b, b + i + 1, b + i + 2); else g.idx.push(b, b + i + 2, b + i + 1);
  };
  disc(w * 0.72, rr * 0.22, RIM, 1);
  disc(w * 0.12, rr * 0.72, STEEL, 1);
  if (spec.bike) disc(-w * 0.8, rr * 0.9, BLACK, -1);
  else {
    // 从里侧看：轮辋内筒、刹车盘、轮毂
    ring([[-w * 0.05, rr * 0.84], [-w * 0.95, rr * 0.9]], RIM);
    disc(-w * 0.05, rr * 0.86, BLACK, -1); disc(-w * 0.12, rr * 0.7, STEEL, -1); disc(-w * 0.2, rr * 0.3, DARK, -1);
  }
  if (spec.bike) disc(-w * 0.72, rr * 0.22, RIM, -1);
  return g.geometry();
}

/** 沿 z 排列的椭圆截面放样 */
export function loft(g: Geo, secs: { z: number; y: number; w: number; h: number }[], col: RGB, pow = 2.4) {
  const n = 16;
  const base = g.count;
  const pt = (s: (typeof secs)[number], i: number): P3 => {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a); const q = Math.sin(a);
    return [Math.sign(c) * Math.abs(c) ** (2 / pow) * s.w, s.y + Math.sign(q) * Math.abs(q) ** (2 / pow) * s.h, s.z];
  };
  secs.forEach((s, k) => {
    for (let i = 0; i <= n; i++) {
      const p = pt(s, i);
      const a = pt(s, i + 1); const b = pt(s, i - 1);
      const c = pt(secs[Math.min(k + 1, secs.length - 1)], i); const d = pt(secs[Math.max(k - 1, 0)], i);
      let nx = (a[1] - b[1]) * (c[2] - d[2]) - (a[2] - b[2]) * (c[1] - d[1]);
      let ny = (a[2] - b[2]) * (c[0] - d[0]) - (a[0] - b[0]) * (c[2] - d[2]);
      let nz = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      g.v(p[0], p[1], p[2], nx, ny, nz, 0, 0, col);
    }
  });
  const w = n + 1;
  for (let k = 0; k < secs.length - 1; k++) for (let i = 0; i < n; i++) {
    const q = base + k * w + i;
    g.idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w);
  }
  for (const [k, flip] of [[0, true], [secs.length - 1, false]] as const) {
    const s = secs[k];
    const c = g.v(0, s.y, s.z, 0, 0, flip ? -1 : 1, 0, 0, col);
    for (let i = 0; i <= n; i++) { const p = pt(s, i); g.v(p[0], p[1], p[2], 0, 0, flip ? -1 : 1, 0, 0, col); }
    for (let i = 0; i < n; i++) if (flip) g.idx.push(c, c + i + 2, c + i + 1); else g.idx.push(c, c + i + 1, c + i + 2);
  }
}
/** 两端半径不同的肢体 */
export function limb(g: Geo, a: P3, b: P3, ra: number, rb: number, col: RGB) {
  const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  d.divideScalar(len);
  const s = new Vector3(0, 1, 0).cross(d);
  if (s.lengthSq() < 1e-4) s.set(1, 0, 0);
  s.normalize();
  const u = new Vector3().crossVectors(d, s);
  const n = 10;
  const rings: [number, number][] = [[-ra * 0.7, ra * 0.55], [0, ra], [len, rb], [len + rb * 0.7, rb * 0.55]];
  const base = g.count;
  for (const [t, r] of rings) for (let i = 0; i <= n; i++) {
    const q = (i / n) * Math.PI * 2;
    const nx = s.x * Math.cos(q) + u.x * Math.sin(q); const ny = s.y * Math.cos(q) + u.y * Math.sin(q); const nz = s.z * Math.cos(q) + u.z * Math.sin(q);
    g.v(a[0] + d.x * t + nx * r, a[1] + d.y * t + ny * r, a[2] + d.z * t + nz * r, nx, ny, nz, 0, 0, col);
  }
  const w = n + 1;
  for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) { const q = base + k * w + i; g.idx.push(q, q + 1, q + w, q + 1, q + w + 1, q + w); }
}

function buildBike(spec: VehicleSpec) {
  const parts = newParts();
  const { paint, trim, metal, head, tail } = parts;
  const shield = new Geo();
  const ONE: RGB = [1, 1, 1];
  // 油箱、整流罩、尾部
  loft(paint, [{ z: -0.18, y: 0.8, w: 0.1, h: 0.08 }, { z: -0.05, y: 0.84, w: 0.16, h: 0.12 }, { z: 0.16, y: 0.87, w: 0.19, h: 0.14 }, { z: 0.34, y: 0.86, w: 0.14, h: 0.12 }, { z: 0.42, y: 0.84, w: 0.09, h: 0.08 }], ONE);
  loft(paint, [{ z: 0.36, y: 0.86, w: 0.16, h: 0.16 }, { z: 0.52, y: 0.88, w: 0.19, h: 0.16 }, { z: 0.68, y: 0.84, w: 0.15, h: 0.11 }, { z: 0.8, y: 0.78, w: 0.07, h: 0.05 }], ONE);
  loft(paint, [{ z: -0.16, y: 0.5, w: 0.13, h: 0.12 }, { z: 0.1, y: 0.47, w: 0.18, h: 0.16 }, { z: 0.36, y: 0.52, w: 0.17, h: 0.2 }, { z: 0.5, y: 0.62, w: 0.13, h: 0.14 }], ONE, 3);
  loft(paint, [{ z: -0.92, y: 0.98, w: 0.05, h: 0.03 }, { z: -0.72, y: 0.94, w: 0.1, h: 0.06 }, { z: -0.4, y: 0.84, w: 0.13, h: 0.07 }], ONE);
  loft(trim, [{ z: -0.62, y: 0.955, w: 0.1, h: 0.035 }, { z: -0.4, y: 0.88, w: 0.14, h: 0.05 }, { z: -0.12, y: 0.86, w: 0.12, h: 0.05 }], BLACK);
  // 发动机与车架
  loft(trim, [{ z: -0.24, y: 0.52, w: 0.14, h: 0.16 }, { z: 0.02, y: 0.5, w: 0.15, h: 0.2 }, { z: 0.24, y: 0.52, w: 0.13, h: 0.16 }], DARK, 4);
  for (const s of [1, -1]) {
    metal.beam([s * 0.13, 0.86, 0.36], [s * 0.12, 0.46, -0.28], 0.04, 0.09, STEEL);
    metal.beam([s * 0.12, 0.44, -0.24], [s * 0.11, spec.wheelR, -spec.axleR], 0.04, 0.07, STEEL);
    trim.beam([s * 0.1, 0.8, -0.2], [s * 0.08, 0.9, -0.66], 0.03, 0.04, BLACK);
    trim.box(s * 0.2, 0.36, -0.24, 0.12, 0.03, 0.06, 0, BLACK, { bottom: true });
  }
  { const e = new Geo(); limb(e, [-0.17, 0.42, -0.2], [-0.2, 0.62, -0.86], 0.045, 0.062, STEEL); append(metal, e); }
  // 前叉、车把（随转向一起动）
  const fork = newParts();
  for (const s of [1, -1]) {
    // 挡泥板支架；前叉和车把由 bike.ts 雕
    fork.trim.beam([s * 0.105, spec.wheelR + 0.1, spec.axleF - 0.02], [s * 0.085, spec.wheelR * 2, spec.axleF + 0.02], 0.014, 0.03, BLACK);
  }
  { const f = new Geo(); loft(f, [{ z: -0.2, y: 0, w: 0.09, h: 0.03 }, { z: 0, y: 0.05, w: 0.095, h: 0.03 }, { z: 0.2, y: 0, w: 0.08, h: 0.025 }], ONE); move(f, 0, spec.wheelR * 2 - 0.0, spec.axleF); append(fork.paint, f); }
  // 风挡、灯
  patch(shield, (u, v) => [u * lerp(0.16, 0.115, v), lerp(0.965, 1.185, v), lerp(0.66, 0.485, v) - 0.13 * u * u - 0.05 * v * v], -1, 1, 0, 1, 14, 7, ONE);
  for (const s of [1, -1]) head.quad([s * 0.09 - 0.055, 0.79, 0.795], [s * 0.09 + 0.055, 0.79, 0.795], [s * 0.1 + 0.05, 0.87, 0.74], [s * 0.1 - 0.05, 0.87, 0.74]);
  tail.box(0, 0.93, -0.93, 0.12, 0.04, 0.03, 0, ONE, { bottom: true });
  metal.box(0, 0.62, -0.93, 0.2, 0.13, 0.015, 0.0, rgb(0xe8c02c), { bottom: true });
  trim.beam([0, 0.9, -0.84], [0, 0.72, -0.94], 0.12, 0.02, BLACK);

  return { parts, fork, glass: shield };
}

// ───────────────────────── 组装 ─────────────────────────

export interface CarMaterials {
  paint: MeshStandardMaterial; trim: MeshStandardMaterial; metal: MeshStandardMaterial; glass: MeshStandardMaterial; head: MeshStandardMaterial; tail: MeshStandardMaterial;
}
export function carMaterials(color: number, fancy: boolean): CarMaterials {
  const paint = fancy
    ? new MeshPhysicalMaterial({ color, metalness: 0.25, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.25 })
    : new MeshStandardMaterial({ color, metalness: 0.2, roughness: 0.34, envMapIntensity: 1.2 });
  return {
    paint,
    trim: new MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1 }),
    metal: new MeshStandardMaterial({ vertexColors: true, roughness: 0.28, metalness: 0.85, envMapIntensity: 1.3 }),
    glass: new MeshStandardMaterial({ color: 0x141c22, roughness: 0.06, metalness: 0.6, envMapIntensity: 1.8 }),
    head: new MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.18, metalness: 0.2, emissive: new Color(0xfff2d8), emissiveIntensity: 0.55 }),
    tail: new MeshStandardMaterial({ color: 0x7d0d0a, roughness: 0.25, emissive: new Color(0xff1c0e), emissiveIntensity: 0.35 }),
  };
}

export interface VehicleModel {
  root: Group;
  /** 车身（受悬挂与压弯影响） */
  body: Group;
  /** 座舱外壳，车内视角时隐藏 */
  cabin: Group;
  /** 底盘，车内视角时也隐藏 */
  under: Group;
  /** 跟着车轮上下摆的悬挂摆臂 */
  arms: { g: Group; len: number }[];
  wheels: Object3D[];
  mats: CarMaterials;
  fork?: Group;
  rider?: Group;
  kit?: BikeKit | BoatKit;
  cockpit?: Cockpit;
  /** 进入车内视角 */
  enter?(): Cockpit;
  /** 驾驶员眼睛位置 */
  eye: Vector3;
  setColor(hex: number): void;
  /** 警灯 */
  beacon?: { lamps: Mesh<BoxGeometry, MeshBasicMaterial>[]; x: number; y: number; z: number };
}

const addParts = (to: Group, parts: Parts, m: CarMaterials, depth?: Material) => {
  for (const k of Object.keys(parts) as Part[]) {
    if (!parts[k].idx.length) continue;
    const mesh = new Mesh(parts[k].geometry(), m[k]);
    mesh.castShadow = k !== 'head' && k !== 'tail';
    mesh.receiveShadow = true;
    mesh.name = k;
    if (depth) mesh.customDepthMaterial = depth;
    to.add(mesh);
  }
};

export function createVehicleModel(spec: VehicleSpec, color: number, dents?: Dents, who: Outfit = PLAYER): VehicleModel {
  const root = new Group();
  const body = new Group();
  const cabin = new Group();
  const mats = carMaterials(color, true);
  let depth: Material | undefined;
  root.add(body);
  body.add(cabin);
  const wg = spec.boat ? null! : wheelGeometry(spec);
  const wheelMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
  const model: VehicleModel = {
    root, body, cabin, under: new Group(), arms: [], wheels: [], mats, eye: new Vector3(),
    setColor(hex) { mats.paint.color.setHex(hex); },
  };
  if (spec.boat) {
    const b = buildBoat(spec);
    addParts(body, b.parts, mats);
    const kit = (model.kit = new BoatKit(spec, body, b, (to, parts) => addParts(to, parts, mats), who));
    model.rider = kit.rider;
    model.eye.copy(BoatKit.EYE);
    if (b.beacon) model.beacon = { lamps: kit.lamps, ...b.beacon };
  } else if (spec.bike) {
    const b = buildBike(spec);
    addParts(body, b.parts, mats);
    model.fork = new Group();
    addParts(model.fork, b.fork, mats);
    body.add(model.fork);
    const shield = new Mesh(b.glass.geometry(), smokedGlass);
    shield.renderOrder = 7;
    body.add(shield);
    model.kit = new BikeKit(spec, body, model.fork, color);
    body.add(model.kit.rider);
    model.rider = model.kit.rider;
    model.eye.copy(BikeKit.EYE);
    // 前后各一个真实的轮子
    for (let i = 0; i < 2; i++) {
      const hub = new Group();
      const w = new Mesh(wg, wheelMat);
      w.castShadow = true;
      hub.add(w);
      body.add(hub);
      model.wheels.push(hub);
    }
  } else {
    const sh = SHAPES[spec.shape ?? spec.id]!;
    const { parts, cab, under, arms, decal, shell } = buildCar(spec, sh, true);
    if (dents) {
      const src = { dents, half: new Vector3(spec.width / 2, spec.height, spec.length / 2) };
      dented(mats.paint, 'paint', src); dented(mats.trim, 'trim', src); dented(mats.metal, 'trim', src);
      dented(mats.glass, 'glass', src); dented(mats.head, 'lamp', src); dented(mats.tail, 'lamp', src);
      depth = dented(new MeshDepthMaterial(), 'depth', src);
    }
    addParts(body, parts, mats, depth);
    addParts(cabin, cab, mats, depth);
    addParts(model.under, under, mats, depth);
    body.add(model.under);
    for (const a of arms) {
      const g = new Group();
      g.position.set(a.x, a.y, a.z);
      for (const k of ['trim', 'metal'] as const) if (a[k].idx.length) { const o = new Mesh(a[k].geometry(), k === 'trim' ? wheelMat : mats.metal); o.receiveShadow = true; g.add(o); }
      model.under.add(g);
      model.arms.push({ g, len: a.len * Math.sign(a.x) });
    }
    if (decal.idx.length) {
      // 抢来的警车：贴花和警灯
      cabin.add(new Mesh(decal.geometry(), new MeshStandardMaterial({ map: decalTexture(), transparent: true, alphaTest: 0.3, roughness: 0.5 })));
      const y = sh.cab.roof + 0.1;
      const z = (sh.cab.b + sh.cab.c) / 2 + 0.1;
      const x = spec.width * 0.17;
      const lamps = [1, -1].map((s) => { const m = new Mesh(new BoxGeometry(x * 1.72, 0.11, 0.26), new MeshBasicMaterial()); m.position.set(s * x, y, z); cabin.add(m); return m; });
      model.beacon = { lamps, x, y, z };
    }
    for (let i = 0; i < 4; i++) {
      const hub = new Group();
      const w = new Mesh(wg, wheelMat);
      w.castShadow = true;
      if (i % 2 === 1) hub.scale.x = -1;
      hub.add(w);
      root.add(hub);
      model.wheels.push(hub);
    }
    const { a, b, roof, half } = sh.cab;
    model.eye.set(half * 0.56, Math.min(roof - 0.155, curve(sh.top, a) + (spec.shape === 'truck' ? 0.42 : 0.32)), Math.min(b - 0.05, a - 0.78));
    // 第一次坐进去时才造内饰
    model.enter = () => {
      if (!model.cockpit) { model.cockpit = new Cockpit(spec, shell, model.eye); body.add(model.cockpit.group); }
      return model.cockpit;
    };
  }
  return model;
}

/** 一侧车灯（x>0）的中心位置 */
export interface LampSpots { head: { x: number; y: number; z: number }; tail: { x: number; y: number; z: number } }
const spots = new Map<string, LampSpots>();
const middle = (g: Geo[]) => {
  let x = 0; let y = 0; let z = 0; let n = 0;
  for (const { pos: { view: pos } } of g) for (let i = 0; i < pos.length; i += 3) if (pos[i] >= 0) { x += pos[i]; y += pos[i + 1]; z += pos[i + 2]; n++; }
  return n ? { x: x / n, y: y / n, z: z / n } : null;
};
export function lampSpots(spec: VehicleSpec): LampSpots {
  if (spec.boat) return boatLamps(spec);
  const key = spec.shape ?? spec.id;
  let s = spots.get(key);
  if (!s) {
    const list = spec.bike ? [buildBike(spec)].flatMap((b) => [b.parts, b.fork]) : (({ parts }) => [parts])(buildCar(spec, SHAPES[key]!));
    const z = spec.length / 2;
    spots.set(key, (s = { head: middle(list.map((p) => p.head)) ?? { x: spec.width * 0.36, y: 0.65, z }, tail: middle(list.map((p) => p.tail)) ?? { x: spec.width * 0.36, y: 0.75, z: -z } }));
    if (spec.bike) s.head.x = s.tail.x = 0;
  }
  return s;
}

/** 实例化绘制用的合并几何：路边停车、车流与警车共用 */
export function fleetGeometry(spec: VehicleSpec) {
  const sh = SHAPES[spec.shape ?? spec.id]!;
  const { parts, cab, under, arms, decal } = buildCar(spec, sh);
  const paint = new Geo();
  const detail = new Geo();
  const glass = new Geo();
  const tail = new Geo();
  const below = new Geo();
  for (const a of arms) for (const g of [a.trim, a.metal]) { move(g, a.x, a.y, a.z); append(below, g); }
  append(below, under.trim); append(below, under.metal);
  for (const p of [parts, cab]) {
    append(paint, p.paint); append(glass, p.glass); append(detail, p.trim); append(detail, p.metal); append(tail, p.tail);
    // 大于 1 的颜色夜里自己发光
    detail.add(p.head.geometry(), [4.2, 3.9, 3.3]);
  }
  const { b, c, roof } = sh.cab;
  return {
    paint: paint.geometry(), detail: detail.geometry(), glass: glass.geometry(), tail: tail.geometry(), wheel: wheelGeometry(spec),
    /** 底盘，只有离得近才画 */
    under: below.geometry(),
    decal: decal.idx.length ? decal.geometry() : null,
    lamps: lampSpots(spec),
    /** 警灯位置 */
    beacon: { y: roof + 0.1, z: (b + c) / 2 + 0.1, x: spec.width * 0.17 },
  };
}
