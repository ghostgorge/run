import {
  Bone, BufferAttribute, BufferGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, Skeleton, SkinnedMesh, SRGBColorSpace,
} from 'three';
import { Geo, rgb, type RGB } from '../core/geo';

/**
 * 人物模型：一圈圈截面拼成的低多边形身体，绑在 13 根骨头上。
 * 静止姿态双臂下垂，脚底 y=0，面朝 +Z，左手在 +X。
 */
export type Hat = 'hair' | 'long' | 'bun' | 'cap' | 'peak' | 'helmet' | 'beanie';
export interface Outfit {
  skin: number; hair: number; top: number; under?: number; pants: number; shoes: number; sole?: number; hat: Hat; hatColor?: number;
  /** 防弹背心颜色 */
  vest?: number;
  /** 背上的字 */
  label?: string;
  /** 短袖 */
  bare?: boolean;
  bag?: number;
  belt?: number;
}

export enum B { hips, spine, head, armL, foreL, armR, foreR, thighL, shinL, footL, thighR, shinR, footR }
/** 各骨头在静止姿态下的位置与父骨头 */
export const REST: [number, number, number, number][] = [
  [0, 0.93, 0, -1], [0, 1.05, 0, 0], [0, 1.5, 0, 1],
  [0.2, 1.42, 0, 1], [0.2, 1.14, 0, 3], [-0.2, 1.42, 0, 1], [-0.2, 1.14, 0, 5],
  [0.095, 0.91, 0, 0], [0.095, 0.5, 0, 7], [0.095, 0.09, 0, 8], [-0.095, 0.91, 0, 0], [-0.095, 0.5, 0, 10], [-0.095, 0.09, 0, 11],
];
export const LEG = 0.41;
export const ARM = 0.28;
export const FORE = 0.29;

/** 一圈截面：高度、中心、半径、颜色、骨头与混合 */
interface Ring { y: number; x: number; z: number; a: number; b: number; c: RGB; bone: B; mix?: [B, number]; p?: number }

class Body {
  readonly pos: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  readonly bi: number[] = [];
  readonly bw: number[] = [];
  private vert(x: number, y: number, z: number, r: Ring) {
    this.pos.push(x, y, z);
    this.col.push(...r.c);
    const m = r.mix;
    this.bi.push(r.bone, m ? m[0] : 0, 0, 0);
    this.bw.push(m ? 1 - m[1] : 1, m ? m[1] : 0, 0, 0);
    return this.pos.length / 3 - 1;
  }
  /** 由下往上叠；两端封口 */
  tube(rings: Ring[], n = 12) {
    const base = this.pos.length / 3;
    for (const r of rings) for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const e = 2 / (r.p ?? 2);
      this.vert(r.x + Math.sign(c) * Math.abs(c) ** e * r.a, r.y, r.z + Math.sign(s) * Math.abs(s) ** e * r.b, r);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = base + k * n + i; const b = base + k * n + j;
      this.idx.push(a, a + n, b, b, a + n, b + n);
    }
    const f = rings[0];
    const l = rings[rings.length - 1];
    const c0 = this.vert(f.x, f.y, f.z, f);
    const c1 = this.vert(l.x, l.y, l.z, l);
    const top = base + (rings.length - 1) * n;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.idx.push(c0, base + i, base + j, c1, top + j, top + i); }
  }
  /** 直角小件：口袋、扣子、眼睛 */
  box(x: number, y: number, z: number, w: number, h: number, d: number, c: RGB, bone: B) {
    const r: Ring = { y: 0, x: 0, z: 0, a: 0, b: 0, c, bone };
    const P = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const face = (q: [number, number, number][]) => { const i = q.map((v) => this.vert(...v, r)); this.idx.push(i[0], i[1], i[2], i[0], i[2], i[3]); };
    const a = w / 2; const b = h / 2; const e = d / 2;
    face(P.map(([u, v]) => [x + u * a, y + v * b, z + e]));
    face(P.map(([u, v]) => [x - u * a, y + v * b, z - e]));
    face(P.map(([u, v]) => [x + a, y + v * b, z - u * e]));
    face(P.map(([u, v]) => [x - a, y + v * b, z + u * e]));
    face(P.map(([u, v]) => [x + u * a, y + b, z - v * e]));
    face(P.map(([u, v]) => [x + u * a, y - b, z + v * e]));
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(this.bi), 4));
    g.setAttribute('skinWeight', new BufferAttribute(new Float32Array(this.bw), 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}
const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

function build(o: Outfit) {
  const g = new Body();
  const skin = rgb(o.skin); const top = rgb(o.top); const pants = rgb(o.pants); const shoe = rgb(o.shoes); const sole = rgb(o.sole ?? 0xe8e4da); const hair = rgb(o.hair); const under = rgb(o.under ?? 0xe9e6de);
  const ring = (y: number, x: number, z: number, a: number, b: number, c: RGB, bone: B, mix?: [B, number], p?: number): Ring => ({ y, x, z, a, b, c, bone, mix, p });
  for (const s of [1, -1]) {
    const thigh = s > 0 ? B.thighL : B.thighR; const shin = s > 0 ? B.shinL : B.shinR; const foot = s > 0 ? B.footL : B.footR;
    const arm = s > 0 ? B.armL : B.armR; const fore = s > 0 ? B.foreL : B.foreR;
    const x = 0.095 * s;
    g.tube([
      ring(0.075, x, -0.008, 0.066, 0.076, mul(pants, 0.8), shin), ring(0.13, x, -0.01, 0.064, 0.074, pants, shin), ring(0.3, x, -0.018, 0.066, 0.076, pants, shin), ring(0.43, x, -0.004, 0.066, 0.071, pants, shin, [thigh, 0.12]),
      ring(0.5, x, 0.006, 0.07, 0.076, pants, shin, [thigh, 0.5]), ring(0.57, x, 0.004, 0.074, 0.08, pants, thigh, [shin, 0.12]), ring(0.72, x, 0, 0.084, 0.094, pants, thigh), ring(0.84, x * 0.96, -0.004, 0.09, 0.106, pants, thigh, [B.hips, 0.25]), ring(0.93, x * 0.86, -0.004, 0.084, 0.104, pants, B.hips, [thigh, 0.2]),
    ], 10);
    g.tube([
      ring(0, x, 0.045, 0.05, 0.138, mul(sole, 0.7), foot), ring(0.028, x, 0.045, 0.053, 0.143, sole, foot), ring(0.03, x, 0.043, 0.05, 0.138, shoe, foot, undefined, 2.4), ring(0.062, x, 0.03, 0.049, 0.118, shoe, foot, undefined, 2.4), ring(0.088, x, 0.0, 0.045, 0.078, shoe, foot), ring(0.12, x, -0.012, 0.04, 0.056, mul(shoe, 0.8), foot),
    ], 10);
    const ax = 0.2 * s;
    const lower = o.bare ? skin : top;
    g.tube([
      ring(0.79, ax, 0.012, 0.016, 0.026, skin, fore), ring(0.815, ax, 0.012, 0.024, 0.04, skin, fore), ring(0.86, ax, 0.01, 0.026, 0.044, skin, fore), ring(0.9, ax, 0.002, 0.027, 0.034, skin, fore), ring(0.925, ax, 0, 0.03, 0.033, skin, fore),
      ring(0.925, ax, 0, o.bare ? 0.031 : 0.041, o.bare ? 0.034 : 0.043, mul(lower, o.bare ? 1 : 0.75), fore), ring(0.96, ax, 0, o.bare ? 0.034 : 0.043, o.bare ? 0.037 : 0.046, lower, fore), ring(1.07, ax, 0, 0.046, 0.05, lower, fore, [arm, 0.12]), ring(1.14, ax, -0.004, 0.049, 0.053, lower, fore, [arm, 0.5]), ring(1.19, ax, -0.002, 0.051, 0.055, lower, arm, [fore, 0.12]),
      ...(o.bare ? [ring(1.215, ax, 0, 0.052, 0.056, skin, arm), ring(1.215, ax, 0, 0.064, 0.068, mul(top, 0.8), arm)] : []),
      ring(1.29, ax * 0.99, 0, 0.062, 0.067, top, arm), ring(1.38, ax * 0.96, 0, 0.07, 0.076, top, arm, [B.spine, 0.18]), ring(1.44, ax * 0.88, -0.002, 0.066, 0.072, top, arm, [B.spine, 0.45]), ring(1.475, ax * 0.74, -0.004, 0.04, 0.05, top, B.spine),
    ], 10);
    // 拇指、眼睛
    g.box(ax - s * 0.026, 0.862, 0.036, 0.018, 0.05, 0.02, skin, fore);
    g.box(s * 0.031, 1.678, 0.0935, 0.021, 0.013, 0.012, [0.018, 0.014, 0.012], B.head);
    g.box(s * 0.031, 1.698, 0.0935, 0.03, 0.006, 0.012, mul(hair, 0.8), B.head);
    g.box(s * 0.077, 1.668, -0.002, 0.012, 0.05, 0.03, mul(skin, 0.86), B.head);
  }
  g.box(0, 1.652, 0.106, 0.02, 0.034, 0.02, mul(skin, 0.94), B.head);
  g.box(0, 1.617, 0.091, 0.04, 0.008, 0.012, mul(skin, 0.5), B.head);
  // 躯干
  const belt = rgb(o.belt ?? 0x1a1c1e);
  g.tube([
    ring(0.83, 0, -0.004, 0.115, 0.09, pants, B.hips), ring(0.89, 0, -0.006, 0.158, 0.116, pants, B.hips), ring(0.965, 0, -0.004, 0.155, 0.112, pants, B.hips), ring(0.965, 0, -0.004, 0.16, 0.117, belt, B.hips), ring(0.998, 0, -0.004, 0.159, 0.116, belt, B.hips, [B.spine, 0.2]),
    ring(0.985, 0, -0.002, 0.169, 0.124, mul(top, 0.78), B.hips, [B.spine, 0.3], 2.3), ring(1.03, 0, 0, 0.168, 0.124, top, B.spine, [B.hips, 0.4], 2.3), ring(1.12, 0, 0, 0.166, 0.12, top, B.spine, [B.hips, 0.1], 2.4), ring(1.25, 0, 0, 0.183, 0.128, top, B.spine, undefined, 2.5), ring(1.35, 0, -0.002, 0.192, 0.127, top, B.spine, undefined, 2.5),
    ring(1.42, 0, -0.008, 0.172, 0.108, top, B.spine, undefined, 2.3), ring(1.465, 0, -0.012, 0.112, 0.082, top, B.spine), ring(1.51, 0, -0.008, 0.074, 0.076, mul(top, 0.85), B.spine),
    ring(1.505, 0, -0.004, 0.056, 0.058, skin, B.spine, [B.head, 0.5]), ring(1.57, 0, 0.002, 0.052, 0.056, mul(skin, 0.85), B.head),
  ], 16);
  // 领口露出的里衬与拉链
  if (o.under !== undefined) {
    g.tube([ring(1.49, 0, -0.002, 0.066, 0.07, under, B.spine), ring(1.527, 0, 0, 0.061, 0.066, under, B.spine, [B.head, 0.3])], 12);
    g.box(0, 1.22, 0.124, 0.012, 0.36, 0.012, mul(top, 0.45), B.spine);
  }
  if (o.hat === 'helmet') g.tube([ring(1.49, 0, -0.002, 0.068, 0.072, mul(top, 0.7), B.spine), ring(1.575, 0, 0.002, 0.06, 0.066, mul(top, 0.7), B.head), ring(1.6, 0, 0.012, 0.069, 0.084, mul(top, 0.7), B.head)], 12);
  // 头
  g.tube([
    ring(1.545, 0, 0.034, 0.03, 0.036, mul(skin, 0.86), B.head), ring(1.565, 0, 0.028, 0.05, 0.062, mul(skin, 0.95), B.head), ring(1.605, 0, 0.018, 0.066, 0.08, skin, B.head, undefined, 2.2), ring(1.66, 0, 0.008, 0.075, 0.093, skin, B.head, undefined, 2.2), ring(1.72, 0, 0.004, 0.077, 0.097, skin, B.head), ring(1.765, 0, 0, 0.066, 0.084, skin, B.head), ring(1.79, 0, -0.002, 0.036, 0.048, skin, B.head),
  ], 14);
  const cover = (c: RGB, k = 1, low = 1.64) => g.tube([
    ring(low, 0, -0.045, 0.074 * k, 0.058 * k, mul(c, 0.8), B.head), ring(1.69, 0, -0.032, 0.083 * k, 0.078 * k, c, B.head), ring(1.725, 0, -0.012, 0.085 * k, 0.1 * k, c, B.head), ring(1.765, 0, -0.006, 0.078 * k, 0.1 * k, c, B.head), ring(1.8, 0, -0.008, 0.056 * k, 0.074 * k, mul(c, 1.1), B.head), ring(1.818, 0, -0.01, 0.024 * k, 0.034 * k, mul(c, 1.1), B.head),
  ], 14);
  const hat = rgb(o.hatColor ?? 0x20262c);
  if (o.hat === 'hair' || o.hat === 'long' || o.hat === 'bun') {
    cover(hair);
    if (o.hat === 'long') g.tube([ring(1.43, 0, -0.092, 0.05, 0.02, hair, B.spine, [B.head, 0.4]), ring(1.5, 0, -0.085, 0.074, 0.032, hair, B.head), ring(1.6, 0, -0.06, 0.082, 0.05, hair, B.head), ring(1.7, 0, -0.045, 0.085, 0.07, hair, B.head)], 12);
    if (o.hat === 'bun') g.tube([ring(1.72, 0, -0.12, 0.02, 0.02, hair, B.head), ring(1.745, 0, -0.125, 0.042, 0.04, hair, B.head), ring(1.78, 0, -0.122, 0.04, 0.038, hair, B.head), ring(1.8, 0, -0.12, 0.018, 0.018, hair, B.head)], 10);
  } else if (o.hat === 'beanie') { cover(hair, 0.98, 1.6); cover(hat, 1.06, 1.69); } else if (o.hat === 'cap') {
    cover(hair, 0.98, 1.6);
    g.tube([ring(1.715, 0, -0.006, 0.088, 0.108, hat, B.head), ring(1.76, 0, -0.008, 0.086, 0.104, hat, B.head), ring(1.805, 0, -0.012, 0.066, 0.08, hat, B.head), ring(1.825, 0, -0.014, 0.026, 0.034, hat, B.head)], 14);
    g.tube([ring(1.712, 0, 0.115, 0.064, 0.062, mul(hat, 0.75), B.head), ring(1.722, 0, 0.115, 0.066, 0.064, hat, B.head)], 12);
  } else if (o.hat === 'peak') {
    // 大檐帽
    cover(hair, 0.97, 1.6);
    g.tube([ring(1.715, 0, -0.004, 0.087, 0.106, mul(hat, 0.6), B.head), ring(1.755, 0, -0.004, 0.09, 0.109, mul(hat, 0.6), B.head), ring(1.757, 0, -0.004, 0.092, 0.111, hat, B.head), ring(1.795, 0, 0.0, 0.118, 0.134, hat, B.head), ring(1.812, 0, -0.004, 0.112, 0.126, hat, B.head), ring(1.82, 0, -0.006, 0.05, 0.06, mul(hat, 0.92), B.head)], 16);
    g.tube([ring(1.71, 0, 0.1, 0.07, 0.058, [0.012, 0.013, 0.015], B.head), ring(1.722, 0, 0.096, 0.073, 0.06, [0.02, 0.022, 0.026], B.head)], 12);
    g.box(0, 1.775, 0.124, 0.026, 0.03, 0.014, rgb(0xd8dde0), B.head);
  } else {
    // 头盔与护目镜
    g.tube([ring(1.635, 0, -0.04, 0.094, 0.086, mul(hat, 0.7), B.head), ring(1.68, 0, -0.03, 0.104, 0.098, hat, B.head), ring(1.715, 0, -0.008, 0.106, 0.124, hat, B.head), ring(1.77, 0, -0.006, 0.1, 0.12, hat, B.head), ring(1.825, 0, -0.01, 0.07, 0.086, hat, B.head), ring(1.845, 0, -0.012, 0.026, 0.034, hat, B.head)], 16);
    g.box(0, 1.688, 0.093, 0.13, 0.044, 0.03, [0.03, 0.045, 0.055], B.head);
    g.box(0, 1.6, 0.075, 0.1, 0.075, 0.05, mul(hat, 0.5), B.head);
  }
  if (o.vest !== undefined) {
    const v = rgb(o.vest);
    g.tube([ring(1.075, 0, 0.002, 0.176, 0.137, mul(v, 0.7), B.spine, undefined, 2.7), ring(1.09, 0, 0.002, 0.181, 0.141, v, B.spine, undefined, 2.7), ring(1.25, 0, 0.002, 0.194, 0.149, v, B.spine, undefined, 2.7), ring(1.36, 0, 0, 0.19, 0.146, v, B.spine, undefined, 2.6), ring(1.43, 0, -0.006, 0.142, 0.118, v, B.spine, undefined, 2.4), ring(1.455, 0, -0.01, 0.098, 0.09, mul(v, 0.8), B.spine)], 16);
    for (const x of [-0.095, 0, 0.095]) g.box(x, 1.13, 0.15, 0.075, 0.095, 0.045, mul(v, 0.72), B.spine);
    g.box(0.1, 1.33, 0.146, 0.045, 0.085, 0.034, [0.018, 0.02, 0.022], B.spine);
    g.box(0.1, 1.39, 0.146, 0.008, 0.06, 0.008, [0.018, 0.02, 0.022], B.spine);
  }
  if (o.belt !== undefined) for (const [x, z, w] of [[0.165, 0.02, 0.05], [-0.168, 0.0, 0.045], [0.1, -0.12, 0.06], [-0.1, -0.12, 0.06]]) g.box(x, 0.955, z, w, 0.095, 0.05, mul(belt, 0.8), B.hips);
  if (o.bag !== undefined) {
    const c = rgb(o.bag);
    g.tube([ring(1.06, 0, -0.17, 0.105, 0.05, mul(c, 0.7), B.spine, undefined, 3), ring(1.09, 0, -0.178, 0.125, 0.068, c, B.spine, undefined, 3), ring(1.3, 0, -0.176, 0.125, 0.07, c, B.spine, undefined, 3), ring(1.4, 0, -0.16, 0.105, 0.056, c, B.spine, undefined, 3), ring(1.43, 0, -0.15, 0.06, 0.03, mul(c, 0.9), B.spine, undefined, 3)], 12);
    for (const s of [1, -1]) { g.box(s * 0.108, 1.29, 0.119, 0.034, 0.24, 0.014, mul(c, 0.6), B.spine); g.box(s * 0.108, 1.425, -0.02, 0.036, 0.09, 0.2, mul(c, 0.6), B.spine); }
    g.box(0, 1.16, -0.25, 0.15, 0.11, 0.02, mul(c, 0.8), B.spine);
  }
  return g.geometry();
}

const cache = new Map<string, BufferGeometry>();
const cloth = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
const gunMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 });
const labels = new Map<string, MeshStandardMaterial>();
function label(text: string) {
  let m = labels.get(text);
  if (!m) {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f2f4f2';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '900 84px "PingFang SC","Microsoft YaHei","Noto Sans SC","WenQuanYi Zen Hei",sans-serif';
    g.fillText(text, 128, 50, 240);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    m = new MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.3, roughness: 0.6 });
    labels.set(text, m);
  }
  return m;
}
export type GunShape = 'pistol' | 'smg' | 'shotgun';
const guns = new Map<GunShape, BufferGeometry>();
/** 枪口朝 +Z，握把在原点 */
function gunGeometry(k: GunShape) {
  let g = guns.get(k);
  if (g) return g;
  const o = new Geo();
  const steel = rgb(0x2a2d31); const dark = rgb(0x17191b); const wood = rgb(0x6b4022);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: RGB) => o.box(x, y - h / 2, z, w, h, d, 0, c, { bottom: true });
  if (k === 'pistol') { box(0, 0.045, 0.06, 0.028, 0.036, 0.19, steel); box(0, 0.02, 0.05, 0.024, 0.02, 0.13, dark); box(0, -0.03, -0.012, 0.027, 0.105, 0.045, dark); box(0, 0.068, -0.02, 0.006, 0.01, 0.012, dark); box(0, 0.068, 0.145, 0.005, 0.01, 0.008, dark); }
  if (k === 'smg') { box(0, 0.05, 0.08, 0.04, 0.062, 0.3, steel); box(0, 0.052, 0.28, 0.02, 0.02, 0.12, dark); box(0, -0.035, 0.0, 0.03, 0.11, 0.045, dark); box(0, -0.06, 0.13, 0.026, 0.17, 0.04, dark); box(0, 0.045, -0.15, 0.028, 0.05, 0.18, dark); box(0, 0.095, 0.08, 0.016, 0.024, 0.09, dark); }
  if (k === 'shotgun') { box(0, 0.05, 0.05, 0.036, 0.055, 0.22, steel); box(0, 0.058, 0.4, 0.024, 0.024, 0.5, dark); box(0, 0.026, 0.36, 0.034, 0.034, 0.2, wood); box(0, 0.02, -0.17, 0.034, 0.07, 0.26, wood); box(0, -0.02, -0.03, 0.03, 0.07, 0.05, wood); }
  guns.set(k, (g = o.geometry()));
  return g;
}
/** 掉在地上的枪 */
export const gunMesh = (k: GunShape) => new Mesh(gunGeometry(k), gunMat);
/** 枪口到握把的距离 */
export const MUZZLE: Record<GunShape, number> = { pistol: 0.17, smg: 0.35, shotgun: 0.66 };

/** 一个可以摆姿势的人 */
export class Figure {
  readonly root = new Group();
  readonly bones: Bone[];
  readonly gun = new Mesh(undefined, gunMat);
  private held: GunShape | null = null;

  constructor(readonly outfit: Outfit) {
    const k = JSON.stringify(outfit);
    let g = cache.get(k);
    if (!g) cache.set(k, (g = build(outfit)));
    this.bones = REST.map(() => new Bone());
    REST.forEach(([x, y, z, p], i) => {
      const b = this.bones[i];
      const q = p < 0 ? [0, 0, 0] : REST[p];
      b.position.set(x - q[0], y - q[1], z - q[2]);
      if (p >= 0) this.bones[p].add(b);
    });
    const mesh = new SkinnedMesh(g, cloth);
    mesh.add(this.bones[0]);
    mesh.bind(new Skeleton(this.bones));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.root.add(mesh);
    if (outfit.label) {
      const t = new Mesh(new PlaneGeometry(0.24, 0.09), label(outfit.label));
      t.position.set(0, 1.305 - REST[B.spine][1], -(outfit.vest !== undefined ? 0.151 : 0.132));
      t.rotation.y = Math.PI;
      this.bones[B.spine].add(t);
    }
    this.gun.castShadow = true;
    this.gun.visible = false;
    this.bones[B.spine].add(this.gun);
  }
  hold(k: GunShape | null) {
    if (k === this.held) return;
    this.held = k;
    this.gun.visible = !!k;
    if (k) this.gun.geometry = gunGeometry(k);
  }
  get weapon() { return this.held; }
  dispose() { this.root.removeFromParent(); }
}
