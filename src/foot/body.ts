import { clamp01, smoothstep } from '../core/math';
import { Bodywork, blend, brick, carve, cast, cut, egg, hoop, mass, type Mold, type P3, type Paint, rod, S, type Sdf, type Weights } from './sculpt';

/**
 * 人体各部件。静止姿态双臂下垂、脚底 y=0、面朝 +Z、左手在 +X，骨架位置见 figure.ts。
 * 每个部件只雕一次，之后按颜色槽换装。
 */
export enum B { hips, spine, head, armL, foreL, armR, foreR, thighL, shinL, footL, thighR, shinR, footR, handL, handR }
export type Hat = 'hair' | 'long' | 'bun' | 'cap' | 'peak' | 'helmet' | 'beanie' | 'moto';
export type Face = 'a' | 'b' | 'f';
export type Hold = 'open' | 'pistol' | 'long' | 'wheel';
export interface Shape { hat: Hat; face: Face; bare: boolean; zip: boolean; vest: boolean; bag: boolean; gear: boolean; boots: boolean; duty: boolean; gloves?: boolean }

const gauss = (v: number, c: number, w: number) => Math.exp(-(((v - c) / w) ** 2));
const cache = new Map<string, Mold>();
function once(key: string, f: () => Mold) { let m = cache.get(key); if (!m) cache.set(key, (m = f())); return m; }
export const partSizes = () => [...cache].map(([k, m]) => [k, m.idx.length / 3] as const);

// ───────── 骨头权重 ─────────
const onHead: Weights = () => [[B.head, 1]];
const onNeck: Weights = (_x, y) => { const k = smoothstep(1.49, 1.57, y); return [[B.head, k], [B.spine, 1 - k]]; };
const onSpine: Weights = (_x, y) => { const k = smoothstep(1.1, 0.96, y); return [[B.spine, 1 - k], [B.hips, k]]; };
const onHips: Weights = () => [[B.hips, 1]];
const armBones = (x: number): [B, B] => (x > 0 ? [B.armL, B.foreL] : [B.armR, B.foreR]);
const onArm: Weights = (x, y) => {
  const [a, f] = armBones(x);
  const e = smoothstep(1.185, 1.095, y);
  const s = smoothstep(1.36, 1.48, y) * smoothstep(0.24, 0.12, Math.abs(x)) * 0.85;
  return [[a, (1 - e) * (1 - s)], [f, e], [B.spine, s]];
};
const onLeg: Weights = (x, y) => {
  const [t, s] = x > 0 ? [B.thighL, B.shinL] : [B.thighR, B.shinR];
  const k = smoothstep(0.565, 0.435, y);
  const h = smoothstep(0.8, 0.94, y - Math.max(0, 0.05 - Math.abs(x)) * -1.6);
  return [[t, (1 - k) * (1 - h)], [s, k], [B.hips, h]];
};

// ───────── 头 ─────────
/** 眼睛位置，也给眼球用 */
const EYE: P3 = [0.0315, 1.6735, 0.0735];
export function head(face: Face): Sdf {
  const f = face === 'f';
  const b = face === 'b';
  const jaw = f ? 0.88 : b ? 1.12 : 1;
  const fill = egg([0, 1.61, 0.068], [0.024, 0.017, 0.02]);
  const base = mass([
    [egg([0, 1.718, -0.012], [0.0765, 0.09, 0.097]), 0],
    [egg([0, 1.655, 0.02], [0.0625 * (f ? 0.97 : 1), 0.082, 0.072]), 0.035],
    [rod([0, 1.455, -0.018], [0, 1.6, -0.012], f ? 0.052 : 0.061, f ? 0.046 : 0.054), 0.03],
  ]);
  const side = mass([
    [rod([0.047 * jaw, 1.63, 0.002], [0.017 * jaw, f ? 1.583 : 1.578, 0.064], 0.024, 0.021), 0],
    [egg([0.042, 1.652, 0.058], [0.02, 0.017, 0.02]), 0.028],
  ]);
  const chin = egg([0, f ? 1.58 : 1.575, 0.073], [f ? 0.016 : 0.022, 0.016, 0.017]);
  const brow = rod([0.012, 1.695, f ? 0.081 : 0.085], [0.045, 1.6965, 0.066], f ? 0.0075 : 0.0105, 0.008);
  const socket = egg([0.031, 1.6745, 0.093], [0.0185, 0.0125, 0.0165]);
  const nose = rod([0, 1.687, 0.0865], [0, 1.645, b ? 0.108 : 0.103], 0.0065, f ? 0.0092 : 0.0112);
  const wing = egg([0.0105, 1.6405, 0.093], [0.0072, 0.0066, 0.009]);
  const ear = egg([0.0795, 1.662, -0.008], [0.0095, 0.029, 0.0165], 0.18);
  const pit = egg([0.0885, 1.664, -0.004], [0.006, 0.017, 0.0095], 0.18);
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = blend(base(x, y, z), side(x, y, z), 0.032);
    d = blend(d, chin(x, y, z), 0.022);
    d = blend(d, fill(x, y, z), 0.02);
    d = blend(d, brow(x, y, z), 0.016);
    d = carve(d, socket(x, y, z), 0.013);
    d = blend(d, nose(x, y, z), 0.013);
    d = blend(d, wing(x, y, z), 0.006);
    d = blend(d, carve(ear(x, y, z), pit(x, y, z), 0.005), 0.007);
    return d;
  };
}
/** 嘴唇：两瓣，中间一道暗缝 */
function lips(face: Face): Sdf {
  const f = face === 'f';
  const u = rod([0.004, 1.6132, f ? 0.0905 : 0.0898], [0.0205, 1.6095, 0.0862], f ? 0.0058 : 0.0046, 0.0022);
  const d = rod([0, 1.6032, f ? 0.0905 : 0.0892], [0.0165, 1.6065, 0.0868], f ? 0.0066 : 0.0052, 0.0024);
  const slit = rod([0, 1.6085, 0.0945], [0.0225, 1.609, 0.0875], 0.0021, 0.0016);
  return (x0, y, z) => { const x = Math.abs(x0); return carve(blend(u(x, y, z), d(x, y, z), 0.002), slit(x, y, z), 0.0025); };
}
const paintHead: Paint = (x, y, z, _nx, ny) => {
  const ax = Math.abs(x);
  const rosy = gauss(ax, 0.043, 0.02) * gauss(y, 1.645, 0.018) * (z > 0.03 ? 1 : 0);
  return [S.skin, 1 - rosy * 0.1 - (ny < -0.6 ? 0.08 : 0)];
};
function eyes(g: Bodywork, face: Face) {
  for (const s of [1, -1]) {
    const c: P3 = [EYE[0] * s, EYE[1], EYE[2]];
    g.dome(c, 0.0125, [-0.62, 0.62], 1.0, 18, 14, (az, el) => {
      const d = Math.hypot(az + s * 0.04, el);
      return d < 0.2 ? [S.iris, 0.1] : d < 0.47 ? [S.iris, 0.9] : [S.eye, 0.94 - 0.35 * smoothstep(0.6, 1, Math.abs(az)) - 0.35 * smoothstep(0.0, 0.4, el)];
    }, onHead);
    // 上下眼睑，睫毛处颜色深
    g.dome(c, 0.0142, [0.24, 1.3], 1.2, 12, 6, (_a, el) => (el < 0.3 ? [S.brow, 0.4] : [S.skin, el < 0.5 ? 0.8 : 0.93]), onHead);
    g.dome(c, 0.0138, [-1.2, -0.33], 1.15, 12, 4, (_a, el) => (el > -0.38 ? [S.skin, 0.7] : [S.skin, 0.92]), onHead);
    const w = face === 'f' ? 0.0026 : 0.0042;
    if (s > 0) g.add(once(`lips${face}`, () => cast(lips(face), [-0.028, 1.593, 0.068], [0.028, 1.623, 0.1], 0.0027)), (x, y) => [S.lip, Math.abs(y - 1.6088) < 0.0016 ? 0.42 : y > 1.609 ? 0.84 : 1.05 - Math.abs(x) * 4], onHead);
    const m = once(`brow${face}`, () => cast(mass([[rod([0.0125, 1.6965, 0.0955], [0.031, 1.7, 0.0905], w * 0.9, w * 0.95), 0], [rod([0.031, 1.7, 0.0905], [0.049, 1.6955, 0.0745], w * 0.95, w * 0.4), 0.003]]), [0.004, 1.68, 0.066], [0.058, 1.71, 0.104], 0.003));
    g.add(m, () => S.brow, onHead, s < 0);
  }
}

// ───────── 头发与帽子 ─────────
const strand = (x: number, y: number, z: number) => Math.sin(x * 210 + Math.sin(z * 34 + y * 20) * 2.2) * 0.5 + Math.sin(x * 97 - z * 60 + y * 30) * 0.5;
function hair(kind: 'short' | 'long' | 'bun' | 'under', face: Face): Sdf {
  const cap = egg([0, 1.724, -0.016], [0.0845, 0.0965, 0.1055]);
  const nape = egg([0, 1.655, -0.052], [0.07, 0.07, 0.058]);
  // 露出脸和耳朵
  const window = mass([[egg([0, 1.635, 0.088], [0.066, 0.094, 0.074]), 0], [egg([0.086, 1.655, 0.014], [0.022, 0.036, 0.034]), 0.02]]);
  const quiff = kind === 'short' ? mass([
    [rod([-0.036, 1.782, 0.052], [0.03, 1.798, 0.044], 0.022, 0.025, 1, 1.1), 0], [rod([0.012, 1.8, 0.02], [-0.03, 1.8, -0.03], 0.026, 0.024), 0.03], [egg([0.04, 1.782, 0.036], [0.026, 0.022, 0.036]), 0.02],
  ]) : null;
  const back = kind === 'long' ? mass([[rod([0, 1.7, -0.05], [0, 1.5, -0.085], 0.075, 0.066, 1, 0.62), 0], [rod([0.062, 1.7, -0.01], [0.066, 1.53, -0.03], 0.024, 0.02), 0.03]]) : null;
  const knot = kind === 'bun' ? egg([0, 1.775, -0.108], [0.038, 0.036, 0.034]) : null;
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = blend(cap(x, y, z), nape(x, y, z), 0.03);
    if (quiff) d = blend(d, quiff(x0, y, z), 0.022);
    if (back) d = blend(d, back(x, y, z), 0.03);
    if (knot) d = blend(d, knot(x, y, z), 0.008);
    d = carve(d, window(x, y, z), 0.012);
    d = Math.max(d, 1.505 + (kind === 'long' ? -0.06 : 0.1) + (kind === 'long' ? 0 : Math.max(0, z + 0.02) * 0.6) - y);
    const amp = kind === 'under' ? 0.0008 : face === 'b' ? 0.0016 : 0.0026;
    return d - strand(x0, y, z) * amp;
  };
}
const paintHair: Paint = (x, y, z) => [S.hair, 0.86 + strand(x, y, z) * 0.16 + smoothstep(1.72, 1.81, y) * 0.22];

const far = (q: number) => q > 1.5;
function headgear(g: Bodywork, o: Shape, q: number) {
  const { hat } = o;
  const lo: P3 = [-0.115, 1.42, -0.17]; const hi: P3 = [0.115, 1.85, 0.12];
  const put = (kind: 'short' | 'long' | 'bun' | 'under') => g.add(once(`hair${kind}${o.face}${q}`, () => cast(hair(kind, o.face), lo, hi, 0.0118 * q)), paintHair, kind === 'long' ? (_x, y) => { const k = smoothstep(1.52, 1.6, y); return [[B.head, k], [B.spine, 1 - k]]; } : onHead);
  const n = q > 1.5 ? 14 : 28;
  if (hat === 'hair') put('short');
  else if (hat === 'long') put('long');
  else if (hat === 'bun') put('bun');
  else if (hat === 'beanie') {
    put(o.face === 'f' ? 'long' : 'under');
    g.add(once(`beanie${q}`, () => cast((x, y, z) => Math.max(blend(egg([0, 1.738, -0.014], [0.091, 0.102, 0.111])(x, y, z), hoop([0, 1.718, -0.012], 0.089, 0.108, 0.009, 0.016, -0.12)(x, y, z), 0.01) - Math.sin(Math.atan2(x, z + 0.012) * 44) * 0.0011, 1.695 - z * 0.12 - y), [-0.12, 1.66, -0.15], [0.12, 1.87, 0.12], 0.0095 * q)), (_x, y, z) => [S.hat, y < 1.742 + z * 0.12 ? 0.84 : 1], onHead);
  } else if (hat === 'cap') {
    put(o.face === 'f' ? 'long' : 'under');
    g.loft([{ y: 1.712, z: -0.008, a: 0.0875, b: 0.1085, s: S.hat, k: 0.8 }, { y: 1.73, z: -0.008, a: 0.0885, b: 0.1095, s: S.hat, k: 0.95 }, { y: 1.768, z: -0.012, a: 0.0865, b: 0.106, s: S.hat }, { y: 1.8, z: -0.015, a: 0.075, b: 0.092, s: S.hat }, { y: 1.822, z: -0.017, a: 0.05, b: 0.062, s: S.hat }, { y: 1.8315, z: -0.018, a: 0.018, b: 0.022, s: S.hat }, { y: 1.8335, z: -0.018, a: 0.008, b: 0.008, s: S.hat, k: 0.8 }], n, onHead);
    visor(g, S.hat, 0.066, 0.074, 1.721, 0.098, n);
  } else if (hat === 'peak') {
    put('under');
    g.loft([{ y: 1.705, z: -0.006, a: 0.087, b: 0.108, s: S.hat, k: 0.62 }, { y: 1.748, z: -0.006, a: 0.0885, b: 0.1095, s: S.hat, k: 0.62 }, { y: 1.75, z: -0.006, a: 0.0915, b: 0.1125, s: S.metal, k: 0.5 }, { y: 1.756, z: -0.006, a: 0.0915, b: 0.1125, s: S.metal, k: 0.5 }, { y: 1.758, z: -0.005, a: 0.092, b: 0.113, s: S.hat }, { y: 1.782, z: 0.0, a: 0.115, b: 0.133, s: S.hat }, { y: 1.794, z: 0.004, a: 0.121, b: 0.139, s: S.hat }, { y: 1.804, z: 0.006, a: 0.1195, b: 0.137, s: S.hat }, { y: 1.813, z: 0.006, a: 0.1, b: 0.114, s: S.hat, k: 0.96 }, { y: 1.8145, z: 0.004, a: 0.02, b: 0.02, s: S.hat, k: 0.92 }], n, onHead);
    visor(g, S.dark, 0.072, 0.056, 1.713, 0.092, n, 0.42);
    g.add(once('crest', () => cast(mass([[egg([0, 1.778, 0.118], [0.015, 0.02, 0.007], -0.35), 0], [egg([0.02, 1.782, 0.115], [0.013, 0.006, 0.005]), 0.004], [egg([-0.02, 1.782, 0.115], [0.013, 0.006, 0.005]), 0.004]]), [-0.045, 1.75, 0.1], [0.045, 1.806, 0.135], 0.006)), () => S.metal, onHead);
  } else if (hat === 'moto') {
    // 摩托头盔：外壳、下巴、镜片
    const shell = mass([[egg([0, 1.712, -0.008], [0.127, 0.138, 0.152]), 0], [egg([0, 1.612, 0.052], [0.096, 0.058, 0.098]), 0.05], [rod([-0.05, 1.79, -0.13], [0.05, 1.79, -0.13], 0.018, 0.018), 0.04]]);
    const port = egg([0, 1.692, 0.15], [0.118, 0.05, 0.13]);
    g.add(once(`moto${q}`, () => cast((x, y, z) => cut(carve(shell(x, y, z), port(x, y, z), 0.008), 1.545 + Math.max(0, z) * -0.05 - y), [-0.145, 1.5, -0.185], [0.145, 1.87, 0.17], 0.0125 * q)), (x) => [S.hat, Math.abs(x) < 0.018 ? 2.6 : 1], onHead);
    g.dome([0, 1.692, 0.0], 0.146, [-0.36, 0.36], 1.05, far(q) ? 8 : 20, 6, () => [S.iris, 0.18], onHead);
  } else {
    // 头盔、护目镜、面罩
    g.add(once(`mask${q}`, () => cast((x, y, z) => { const d = head('a')(x, y, z) - 0.005; return Math.max(d, y - 1.665, 1.45 - y); }, [-0.105, 1.43, -0.11], [0.105, 1.68, 0.125], 0.0125 * q)), () => [S.vest, 0.75], onNeck);
    g.add(once(`helm${q}`, () => cast((x, y, z) => {
      let d = egg([0, 1.728, -0.01], [0.112, 0.118, 0.132])(x, y, z);
      d = Math.max(d, 1.7 - y - Math.max(0, -z) * 0.55 - gauss(Math.abs(x), 0.1, 0.03) * 0.05);
      d = Math.max(d, -egg([0, 1.715, -0.01], [0.094, 0.104, 0.115])(x, y, z));
      d = blend(d, rod([-0.03, 1.8, 0.112], [0.03, 1.8, 0.112], 0.013, 0.013)(x, y, z), 0.012);
      return blend(d, rod([0.108, 1.742, -0.05], [0.108, 1.75, 0.055], 0.008, 0.008)(Math.abs(x), y, z), 0.004);
    }, [-0.14, 1.63, -0.17], [0.14, 1.87, 0.15], 0.0118 * q)), () => S.hat, onHead);
    g.add(once(`goggle${q}`, () => cast(brick([0, 1.688, 0.088], [0.066, 0.025, 0.021], 0.014), [-0.085, 1.65, 0.05], [0.085, 1.725, 0.125], 0.0085 * q)), (x, y, z) => (z > 0.096 && Math.abs(x) < 0.057 && Math.abs(y - 1.688) < 0.018 ? [S.iris, 0.35] : [S.dark, 1]), onHead);
  }
}
/** 弧形帽檐 */
function visor(g: Bodywork, s: S, w: number, len: number, y: number, z0: number, n: number, dip = 0.16) {
  const nu = n / 2; const nv = 5;
  for (const side of [1, -1]) {
    const base = g.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = -1 + (2 * i) / nu; const v = j / nv;
      const out = Math.sqrt(Math.max(0, 1 - u * u * 0.92));
      const x = u * (w + 0.01 * v); const zz = z0 - 0.055 * u * u + len * v * out;
      const yy = y - dip * len * v * out - 0.018 * u * u + side * 0.002;
      g.vert(x, yy, zz, u * 0.25 * side, side * 0.94, dip * 0.8 * side, s, side > 0 ? 1 : 0.55, onHead(0, 0, 0));
    }
    const k = nu + 1;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = base + j * k + i; if (side > 0) g.idx.push(a, a + k, a + 1, a + 1, a + k, a + k + 1); else g.idx.push(a, a + 1, a + k, a + 1, a + k + 1, a + k); }
  }
}

// ───────── 上衣 ─────────
/** 布料褶皱：绕轴的斜向波纹 */
const fold = (x: number, y: number, z: number, f: number) => { const w = Math.sin(x * 19 + z * 15 + 1) * 1.9 + Math.sin(y * 13) * 1.1; const a = Math.sin(y * f * 0.72 + x * 41 + w); return (a > 0 ? a * a : a * 0.35) + 0.4 * Math.sin(y * f * 1.3 - z * 44 - x * 29 + w * 1.4); };
export function torso(o: Shape): Sdf {
  const f = o.face === 'f';
  const w = f ? 0.93 : 1;
  const core = mass([
    [rod([0, 1.0, -0.004], [0, 1.31, 0], f ? 0.148 : 0.158, 0.186 * w, 1, 0.68), 0],
    [rod([0.04, 1.405, -0.012], [0.135 * w, 1.402, -0.006], 0.072, 0.066), 0.055],
    [rod([0, 1.41, -0.016], [0, 1.485, -0.012], 0.1, 0.064), 0.05],
    [egg(f ? [0.07, 1.285, 0.088] : [0.075, 1.31, 0.066], f ? [0.056, 0.056, 0.052] : [0.074, 0.056, 0.05]), 0.05],
    [egg([0.08, 1.33, -0.076], [0.06, 0.09, 0.04]), 0.05],
  ]);
  const hem = hoop([0, 0.965, -0.003], 0.158, 0.109, 0.011, 0.018);
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = core(x, y, z);
    d = cut(d, 0.94 - y);
    if (o.zip) d = blend(d, hem(x, y, z), 0.012);
    // 脖子由领子盖住接缝
    d = cut(d, y - 1.486);
    const amp = 0.0026 * gauss(y, 1.04, 0.06) + 0.0007 * gauss(y, 1.2, 0.1) + 0.0022 * gauss(x, 0.16, 0.05) * gauss(y, 1.33, 0.07);
    d -= fold(x0, y, z, 62) * amp;
    return d;
  };
}
const paintTorso = (o: Shape): Paint => (_x, y) => [S.top, y > 1.485 ? 0.8 : 1];
/** 左袖（右袖镜像） */
function sleeve(o: Shape): Sdf {
  const cap = rod([0.158, 1.415, -0.006], [0.2, 1.37, -0.002], 0.058, 0.061);
  if (o.bare) {
    const s = mass([[cap, 0], [rod([0.198, 1.38, -0.002], [0.202, 1.245, 0], 0.062, 0.061), 0.03]]);
    return (x, y, z) => cut(s(x, y, z), 1.215 - y) - fold(x, y, z, 70) * 0.0012;
  }
  const s = mass([[cap, 0], [rod([0.198, 1.38, -0.002], [0.2, 1.145, -0.006], 0.061, 0.049), 0.03], [rod([0.2, 1.145, -0.006], [0.2, 0.955, 0], 0.0485, 0.041), 0.02]]);
  return (x, y, z) => cut(s(x, y, z), 0.935 - y) - fold(x, y, z, 88) * (0.0034 * gauss(y, 1.135, 0.06) + 0.0026 * gauss(y, 0.99, 0.04) + 0.0006);
}
/** 露出来的胳膊 */
const armSkin = mass([[rod([0.2, 1.36, 0], [0.2, 1.14, -0.004], 0.046, 0.036), 0], [egg([0.2, 1.24, 0.012], [0.034, 0.07, 0.034]), 0.03], [rod([0.2, 1.14, -0.004], [0.2, 0.925, 0], 0.037, 0.0235, 1, 1.1), 0.02], [egg([0.203, 1.075, 0.002], [0.036, 0.06, 0.038]), 0.03]]);

// ───────── 手 ─────────
export interface Grip { curl: [number, number, number][]; thumb: [P3, P3]; spread: number }
const D = Math.PI / 180;
/** 手指弯曲：食指到小指，每指三节 */
export const GRIPS: Record<'relax' | 'grip' | 'trigger' | 'cup' | 'wheel' | 'flat', Grip> = {
  relax: { curl: [[14, 22, 14], [20, 28, 18], [25, 32, 20], [30, 34, 22]], thumb: [[-0.3, -0.78, 0.52], [-0.38, -0.88, 0.2]], spread: 1 },
  grip: { curl: [[62, 88, 48], [66, 90, 52], [68, 92, 52], [70, 92, 52]], thumb: [[-0.62, -0.7, 0.36], [-0.72, -0.66, -0.1]], spread: 0.7 },
  trigger: { curl: [[18, 48, 26], [66, 90, 52], [68, 92, 52], [70, 92, 52]], thumb: [[-0.5, -0.82, 0.3], [-0.42, -0.9, 0.05]], spread: 0.7 },
  cup: { curl: [[52, 62, 34], [54, 64, 36], [56, 66, 38], [58, 66, 38]], thumb: [[-0.4, -0.86, 0.34], [-0.3, -0.94, 0.12]], spread: 0.8 },
  wheel: { curl: [[56, 82, 46], [60, 84, 48], [62, 84, 48], [64, 84, 46]], thumb: [[-0.45, -0.75, 0.48], [-0.62, -0.74, 0.2]], spread: 0.9 },
  flat: { curl: [[6, 10, 6], [6, 10, 6], [8, 10, 8], [10, 12, 8]], thumb: [[-0.1, -0.7, 0.7], [-0.1, -0.85, 0.5]], spread: 1.2 },
};
/** 左手：腕在原点，手指朝 -Y，掌心朝 -X，拇指在 +Z */
export function hand(g: Grip): Sdf {
  const parts: [Sdf, number][] = [
    [rod([0, 0.006, 0], [0, -0.012, 0], 0.022, 0.025, 0.92, 1.1), 0],
    [rod([0.001, -0.022, 0], [0.002, -0.074, 0], 0.031, 0.0385, 0.44, 1), 0.016],
    [rod([-0.007, -0.02, 0.018], [-0.0095, -0.056, 0.036], 0.0155, 0.0125), 0.012],
    [egg([-0.007, -0.05, -0.022], [0.012, 0.034, 0.016]), 0.012],
  ];
  const bz = [0.0295, 0.0098, -0.0102, -0.0286]; const by = [-0.086, -0.0895, -0.0865, -0.079]; const len = [0.95, 1.04, 0.98, 0.78];
  for (let i = 0; i < 4; i++) {
    let p: [number, number, number] = [0.001, by[i], bz[i]];
    let a = 0;
    const seg = [0.0435, 0.0265, 0.0205];
    const r = [0.0098, 0.0089, 0.0082, 0.0072].map((v) => v * (i === 3 ? 0.88 : 1));
    for (let k = 0; k < 3; k++) {
      a += g.curl[i][k] * D;
      const l = seg[k] * len[i];
      const q: [number, number, number] = [p[0] - Math.sin(a) * l, p[1] - Math.cos(a) * l, p[2] + (1.5 - i) * 0.0016 * g.spread * (k ? 0.6 : 1)];
      parts.push([rod(p, q, r[k], r[k + 1]), k ? 0.0035 : 0.008]);
      p = q;
    }
  }
  let p: [number, number, number] = [-0.0095, -0.052, 0.0355];
  [0.034, 0.028].forEach((l, k) => {
    const v = g.thumb[k]; const n = Math.hypot(...v);
    const q: [number, number, number] = [p[0] + (v[0] / n) * l, p[1] + (v[1] / n) * l, p[2] + (v[2] / n) * l];
    parts.push([rod(p, q, 0.0118 - k * 0.001, 0.0106 - k * 0.0022), k ? 0.004 : 0.012]);
    p = q;
  });
  return mass(parts);
}
export const HAND_BOX: [P3, P3] = [[-0.095, -0.205, -0.06], [0.045, 0.05, 0.085]];
const at = (f: Sdf, x: number, y: number, z: number): Sdf => (a, b, c) => f(a - x, b - y, c - z);

// ───────── 裤子与鞋 ─────────
function trousers(o: Shape): Sdf {
  const seat = mass([[rod([0.05, 0.9, -0.004], [0.052, 0.965, -0.004], 0.106, 0.1, 1, 1.02), 0], [egg([0.066, 0.885, -0.052], [0.072, 0.075, 0.062]), 0.04]]);
  const loose = o.gear ? 0.006 : 0;
  const leg = mass([
    [rod([0.088, 0.88, -0.002], [0.095, 0.52, 0.006], 0.095, 0.066 + loose), 0], [egg([0.096, 0.7, 0.03], [0.062, 0.14, 0.06]), 0.04],
    [rod([0.095, 0.52, 0.006], [0.095, 0.12, -0.01], 0.064 + loose, 0.056 + loose, 1, 1.12), 0.03], [egg([0.095, 0.36, -0.032], [0.05, 0.11, 0.046]), 0.03],
  ]);
  const pads = o.gear ? egg([0.095, 0.505, 0.062], [0.05, 0.072, 0.03]) : null;
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = blend(seat(x, y, z), leg(x, y, z), 0.05);
    // 裤腿之间不粘连
    d = Math.max(d, -(x - 0.004) - Math.max(0, y - 0.83) * 3);
    d = cut(cut(d, 0.066 - y), y - 0.985);
    if (pads) d = blend(d, pads(x, y, z), 0.006);
    return d - fold(x0 * (x0 > 0 ? 1 : 1.3), y, z, 74) * (0.0036 * gauss(y, 0.5, 0.055) + 0.005 * gauss(y, 0.115, 0.05) + 0.0028 * gauss(y, 0.85, 0.05) + 0.0005);
  };
}
const paintLegs = (o: Shape): Paint => (_x, y, z) => [S.pants, (o.gear || o.duty ? 1 : 1 + 0.26 * gauss(y, 0.68, 0.14) * (z > 0.03 ? 1 : 0.2)) * (y < 0.09 ? 0.86 : 1)];
function shoe(o: Shape, sole = false): Sdf {
  const x = 0.095;
  const upper = mass([
    [egg([x, 0.052, -0.028], [0.039, 0.05, 0.05]), 0], [rod([x, 0.056, 0.02], [x + 0.004, 0.04, 0.118], 0.041, 0.0355, 1, 1), 0.03], [egg([x + 0.004, 0.034, 0.135], [0.042, 0.03, 0.048]), 0.02],
    [rod([x, 0.075, -0.012], [x, o.boots ? 0.17 : 0.118, -0.012], 0.044, o.boots ? 0.05 : 0.041, 1, 1.12), 0.025],
  ]);
  const plan = (px: number, pz: number) => { const t = clamp01((pz + 0.075) / 0.25); const w = 0.036 + 0.013 * Math.sin(t * 2.6 - 0.5); const cx = x + 0.004 * smoothstep(0, 1, t); const dz = Math.max(-0.032 - pz, pz - 0.137, 0); const qx = Math.abs(px - cx) - w + 0.036; return Math.hypot(Math.max(0, qx), dz) - 0.036 + Math.min(0, qx) * 0.3; };
  return (px, y, z) => {
    const u = Math.max(upper(px, y, z), 0.022 - y);
    if (!sole) return u;
    const lift = Math.max(0, z - 0.11) * 0.16;
    return cut(plan(px, z) - 0.003, Math.abs(y - 0.016 - lift) - 0.017, 0.006);
  };
}
// ───────── 装备 ─────────
export function vest(o: Shape): Sdf {
  const body = torso({ ...o, zip: false });
  return vestShell(body);
}
const mag = brick([0.09, 1.135, 0.148], [0.037, 0.05, 0.024], 0.01, -0.22);
const mid = brick([0, 1.135, 0.158], [0.037, 0.05, 0.022], 0.01);
const radio = mass([[brick([0.112, 1.335, 0.128], [0.021, 0.04, 0.017], 0.006), 0], [rod([0.124, 1.37, 0.124], [0.124, 1.43, 0.112], 0.004, 0.0035), 0.003]]);
function vestShell(body: Sdf): Sdf {
  return (x0, y, z) => {
    const x = Math.abs(x0);
    let d = body(x0, y, z) - 0.021;
    d = cut(cut(d, 1.05 - y), y - 1.462 + Math.max(0, x - 0.05) * 0.1);
    d = carve(d, egg([0.235, 1.34, 0], [0.085, 0.15, 0.13])(x, y, z), 0.014);
    d = carve(d, egg([0, 1.505, 0.05], [0.074, 0.085, 0.13])(x, y, z), 0.014);
    return d;
  };
}
const pouches: Sdf = (x0, y, z) => { const x = Math.abs(x0); return Math.min(mag(x, y, z), mid(x, y, z)); };
const pack = (() => {
  const main = mass([[brick([0, 1.235, -0.185], [0.118, 0.175, 0.064], 0.05), 0], [brick([0, 1.155, -0.25], [0.088, 0.075, 0.025], 0.02), 0.008], [rod([-0.03, 1.425, -0.165], [0.03, 1.425, -0.165], 0.009, 0.009), 0.012]]);
  return (x0: number, y: number, z: number) => main(x0, y, z) - fold(x0, y, z, 40) * 0.0018;
})();
const beltGear = mass([[brick([0.165, 0.925, 0.012], [0.022, 0.06, 0.04], 0.01), 0], [brick([-0.166, 0.945, 0.0], [0.02, 0.036, 0.03], 0.008), 0.001], [brick([0.085, 0.945, -0.118], [0.032, 0.034, 0.018], 0.008), 0.001], [brick([-0.085, 0.945, -0.118], [0.032, 0.034, 0.018], 0.008), 0.001], [brick([0.1, 0.945, 0.108], [0.026, 0.03, 0.016], 0.006), 0.001]]);

const FRONT = (x: number, y: number): [P3, P3] => [[x, y, 0.4], [x, y, 0]];
const BACK = (x: number, y: number): [P3, P3] => [[x, y, -0.5], [x, y, 0]];
const OVER = (x: number, a: number): [P3, P3] => [[x, 1.36 + Math.sin(a) * 0.4, Math.cos(a) * 0.4], [x, 1.36, 0]];

/** 拼出一个人。q 为网格粗细倍率：1 近看，3 远看 */
export function sculptBody(o: Shape, hold: Hold, q: number, headless = false): Bodywork {
  const g = new Bodywork();
  const far = q > 1.5;
  const fine = (cap: number) => (far ? Math.min(q, cap * 1.45) : 1.38);
  const seg = far ? 12 : 26;
  // 头；第一人称时镜头就在头里，不画
    if (!headless) {
    if (o.hat === 'moto') g.add(once(`neck${q}`, () => cast(rod([0, 1.455, -0.018], [0, 1.62, -0.012], 0.061, 0.054), [-0.09, 1.37, -0.1], [0.09, 1.7, 0.09], 0.014 * q)), () => S.skin, onNeck);
    else if (o.hat !== 'helmet') g.add(once(`head${o.face}${q}`, () => cast(head(o.face), [-0.1, 1.44, -0.125], [0.1, 1.825, 0.125], 0.0082 * q)), paintHead, onNeck);
    else g.add(once(`headh${q}`, () => cast((x, y, z) => Math.max(head('a')(x, y, z), 1.64 - y), [-0.1, 1.62, -0.125], [0.1, 1.825, 0.125], 0.011 * q)), paintHead, onHead);
    if (!far && o.hat !== 'helmet' && o.hat !== 'moto') eyes(g, o.face);
    headgear(g, o, q);
  }
  // 上衣
  const tk = `${o.face === 'f'}${o.zip}`;
  const chest = torso(o);
  g.add(once(`torso${tk}${q}`, () => cast(chest, [-0.27, 0.92, -0.16], [0.27, 1.545, 0.17], 0.0175 * fine(1.8))), paintTorso(o), onSpine);
  if (o.zip) {
    g.add(once(`tee${q}`, () => cast((x, y, z) => cut(rod([0, 1.44, -0.012], [0, 1.505, -0.009], 0.069, 0.062)(x, y, z), y - 1.507 - z * 0.12, 0.006), [-0.09, 1.4, -0.09], [0.09, 1.53, 0.09], 0.012 * fine(1.6))), () => S.under, onNeck);
    // 罗纹下摆
    g.loft([{ y: 0.934, z: -0.003, a: 0.162, b: 0.114, s: S.top, k: 0.5 }, { y: 0.938, z: -0.003, a: 0.169, b: 0.121, s: S.top, k: 0.66 }, { y: 0.985, z: -0.003, a: 0.172, b: 0.124, s: S.top, k: 0.7 }, { y: 0.992, z: -0.003, a: 0.167, b: 0.119, s: S.top, k: 0.6 }], seg, onSpine);
  }
  // 领子
  if (!headless) g.loft(o.zip
    ? [{ y: 1.462, z: -0.011, a: 0.082, b: 0.086, s: S.top, k: 0.8 }, { y: 1.492, z: -0.01, a: 0.075, b: 0.079, s: S.top, k: 0.9 }, { y: 1.522, z: -0.008, a: 0.071, b: 0.075, s: S.top, k: 0.95 }, { y: 1.526, z: -0.008, a: 0.067, b: 0.071, s: S.top, k: 0.7 }, { y: 1.515, z: -0.008, a: 0.062, b: 0.066, s: S.top, k: 0.4 }]
    : [{ y: 1.47, z: -0.012, a: 0.077, b: 0.081, s: S.top, k: 0.76 }, { y: 1.497, z: -0.01, a: 0.0685, b: 0.0725, s: S.top, k: 0.84 }, { y: o.duty ? 1.516 : 1.503, z: -0.009, a: 0.0655, b: 0.0695, s: S.top, k: 0.9 }, { y: o.duty ? 1.518 : 1.505, z: -0.009, a: 0.0615, b: 0.0655, s: S.top, k: 0.6 }, { y: 1.496, z: -0.009, a: 0.058, b: 0.062, s: S.top, k: 0.35 }], seg, onNeck);
  if (!far) {
    if (o.zip) {
      g.ribbon(chest, [FRONT(0, 0.99), FRONT(0, 1.12), FRONT(0, 1.3), FRONT(0, 1.475)], 0.013, 0.0022, S.dark, 1.6, onSpine);
      g.ribbon(chest, [FRONT(0, 1.462), FRONT(0, 1.437)], 0.007, 0.006, S.metal, 0.9, onSpine, 0.01);
      for (const k of [1, -1]) {
        g.ribbon(chest, [FRONT(k * 0.092, 1.035), FRONT(k * 0.128, 1.15)], 0.011, 0.0018, S.top, 0.6, onSpine);
        g.ribbon(chest, [FRONT(k * 0.03, 1.366), FRONT(k * 0.12, 1.38)], 0.004, 0.0012, S.top, 0.62, onSpine);
      }
    } else if (o.duty && !o.vest) {
      g.ribbon(chest, [FRONT(0, 1.482), FRONT(0, 1.3), FRONT(0, 1.13), FRONT(0, 1.085)], (t) => (t < 0.06 ? 0.03 : t > 0.9 ? 0.058 * (1 - (t - 0.9) * 8.5) : 0.026 + t * 0.036), 0.006, S.belt, 1.4, onSpine);
      g.ribbon(chest, [FRONT(-0.028, 1.255), FRONT(0.028, 1.255)], 0.007, 0.0085, S.metal, 0.9, onSpine, 0.01);
      for (const k of [1, -1]) {
        g.ribbon(chest, [FRONT(k * 0.052, 1.32), FRONT(k * 0.125, 1.32)], 0.03, 0.0035, S.top, 0.9, onSpine);
        g.ribbon(chest, [FRONT(k * 0.052, 1.303), FRONT(k * 0.052, 1.225), FRONT(k * 0.122, 1.225), FRONT(k * 0.122, 1.303)], 0.003, 0.001, S.top, 0.68, onSpine);
        g.ribbon(chest, [[[k * 0.068, 1.8, -0.01], [k * 0.068, 1.3, -0.01]], [[k * 0.142, 1.8, -0.008], [k * 0.142, 1.3, -0.008]]], 0.044, 0.005, S.belt, 1.5, onSpine);
        g.ribbon(chest, [[[k * 0.12, 1.8, -0.01], [k * 0.12, 1.3, -0.01]], [[k * 0.128, 1.8, -0.01], [k * 0.128, 1.3, -0.01]]], 0.03, 0.008, S.metal, 1, onSpine, 0.01);
      }
    }
  }
  for (const m of [false, true]) {
    const k = m ? -1 : 1;
    g.add(once(`sleeve${o.bare}${q}`, () => cast(sleeve(o), [0.08, o.bare ? 1.18 : 0.895, -0.09], [0.29, 1.5, 0.09], 0.0145 * fine(1.9))), () => S.top, onArm, m);
    if (o.bare) {
      g.add(once(`arm${q}`, () => cast(armSkin, [0.14, 0.9, -0.07], [0.265, 1.33, 0.07], 0.0135 * fine(1.7))), () => S.skin, onArm, m);
      g.loft([{ y: 1.212, x: 0.2015 * k, z: 0, a: 0.057, b: 0.057, s: S.top, k: 0.5 }, { y: 1.214, x: 0.2015 * k, z: 0, a: 0.0635, b: 0.0635, s: S.top, k: 0.78 }, { y: 1.234, x: 0.2015 * k, z: 0, a: 0.0645, b: 0.0645, s: S.top, k: 0.8 }, { y: 1.238, x: 0.2015 * k, z: 0, a: 0.061, b: 0.061, s: S.top, k: 0.7 }], far ? 8 : 18, onArm);
    } else g.loft([{ y: 0.912, x: 0.2 * k, z: 0, a: 0.031, b: 0.034, s: S.top, k: 0.45 }, { y: 0.915, x: 0.2 * k, z: 0, a: 0.038, b: 0.041, s: S.top, k: 0.68 }, { y: 0.95, x: 0.2 * k, z: 0, a: 0.041, b: 0.044, s: S.top, k: 0.72 }, { y: 0.955, x: 0.2 * k, z: 0, a: 0.037, b: 0.04, s: S.top, k: 0.6 }], far ? 8 : 18, onArm);
    const pose = hold === 'open' ? 'relax' : hold === 'wheel' ? 'wheel' : m ? 'trigger' : 'cup';
    const glove = o.gear || o.gloves;
    g.add(once(`hand${pose}${q}`, () => cast(at(hand(GRIPS[pose]), 0.2, 0.925, 0), HAND_BOX[0].map((v, i) => v + [0.2, 0.925, 0][i]) as unknown as P3, HAND_BOX[1].map((v, i) => v + [0.2, 0.925, 0][i]) as unknown as P3, 0.0072 * fine(1.9))), (_x, y) => (glove ? [S.dark, 1.2] : [S.skin, y < 0.79 ? 1.04 : 1]), (x) => [[x > 0 ? B.handL : B.handR, 1]], m);
    const onFoot: Weights = (x) => [[x > 0 ? B.footL : B.footR, 1]];
    g.add(once(`shoe${o.boots}${q}`, () => cast(shoe(o), [0.03, 0.005, -0.1], [0.165, o.boots ? 0.23 : 0.17, 0.2], 0.0105 * fine(2))), () => S.shoes, onFoot, m);
    g.add(once(`sole${o.boots}${q}`, () => cast(shoe(o, true), [0.03, -0.015, -0.1], [0.165, 0.055, 0.2], 0.0115 * Math.min(fine(2), 1.6))), (_x, y, z) => [S.sole, y < 0.006 + Math.max(0, z - 0.11) * 0.16 ? 0.6 : 1], onFoot, m);
    if (!far && !o.boots) {
      const up = shoe(o); const f = (x: number, y: number, z: number) => up(Math.abs(x), y, z);
      for (let i = 0; i < 4; i++) { const z = 0.036 + i * 0.019; g.ribbon(f, [[[k * 0.074, 0.3, z], [k * 0.08, 0.03, z]], [[k * 0.119, 0.3, z + 0.004], [k * 0.112, 0.03, z + 0.004]]], 0.0065, 0.003, S.sole, 1, onFoot, 0.012); }
      for (const e of [1, -1]) g.ribbon(f, [[[k * (0.097 + e * 0.12), 0.07, -0.012], [k * 0.097, 0.07, -0.012]], [[k * (0.097 + e * 0.12), 0.044, 0.062], [k * 0.097, 0.044, 0.062]]], 0.011, 0.0018, S.belt, 1.4, onFoot);
    }
  }
  const legs = trousers(o);
  g.add(once(`legs${o.gear}${q}`, () => cast(legs, [-0.215, 0.045, -0.15], [0.215, 1.0, 0.15], 0.0185 * fine(1.8))), paintLegs(o), onLeg);
  if (!far) for (const k of [1, -1]) {
    g.ribbon(legs, [[[k * 0.4, 0.93, 0.02], [k * 0.05, 0.93, 0]], [[k * 0.4, 0.5, 0.0], [k * 0.09, 0.5, 0]], [[k * 0.4, 0.09, 0], [k * 0.09, 0.09, 0]]], 0.006, 0.001, S.pants, 0.68, onLeg, 0.05);
    g.ribbon(legs, [FRONT(k * 0.06, 0.945), FRONT(k * 0.115, 0.9)], 0.005, 0.0012, S.pants, 0.62, onLeg);
    if (o.gear) g.ribbon(legs, [FRONT(k * 0.095, 0.56), FRONT(k * 0.095, 0.45)], 0.082, 0.012, S.dark, 1.5, onLeg);
  }
  g.loft([{ y: 0.95, z: -0.004, a: 0.157, b: 0.111, s: S.belt, k: 0.7 }, { y: 0.952, z: -0.004, a: 0.1615, b: 0.1155, s: S.belt }, { y: 0.99, z: -0.004, a: 0.1615, b: 0.1155, s: S.belt }, { y: 0.993, z: -0.004, a: 0.156, b: 0.11, s: S.belt, k: 0.8 }], seg, onHips);
  if (!o.zip) g.add(once('buckle', () => cast(brick([0, 0.971, 0.113], [0.023, 0.018, 0.007], 0.004), [-0.032, 0.945, 0.1], [0.032, 0.997, 0.128], 0.008)), () => S.metal, onHips);
  if (o.duty) g.add(once(`gear${q}`, () => cast(beltGear, [-0.2, 0.85, -0.15], [0.2, 0.995, 0.14], 0.0105 * fine(1.7))), () => S.belt, onHips);
  if (o.vest) {
    const shell = vest(o);
    g.add(once(`vest${q}`, () => cast(shell, [-0.23, 1.03, -0.18], [0.23, 1.48, 0.2], 0.0135 * fine(1.8))), () => S.vest, onSpine);
    g.add(once(`pouch${q}`, () => cast(pouches, [-0.14, 1.07, 0.11], [0.14, 1.2, 0.195], 0.0095 * fine(1.7))), (_x, y) => [S.vest, y > 1.165 ? 0.7 : 0.86], onSpine);
    if (!far) {
      g.add(once('radio', () => cast(radio, [0.08, 1.285, 0.1], [0.142, 1.445, 0.155], 0.008)), () => S.dark, onSpine);
      for (const y of [1.225, 1.262]) for (const [f, x] of [[FRONT, 0.125], [BACK, 0.13]] as const) g.ribbon(shell, [f(-x, y), f(0, y), f(x, y)], 0.017, 0.003, S.vest, 0.74, onSpine, 0.03);
      g.ribbon(shell, [FRONT(-0.13, 1.33), FRONT(-0.05, 1.33)], 0.034, 0.004, S.metal, 0.75, onSpine);
    }
  } else if (o.duty) g.add(once('badge', () => cast(egg([-0.087, 1.352, 0.121], [0.0165, 0.02, 0.0065], -0.1), [-0.112, 1.325, 0.105], [-0.062, 1.38, 0.137], 0.006)), () => S.metal, onSpine);
  if (o.bag) {
    g.add(once(`pack${q}`, () => cast(pack, [-0.14, 1.03, -0.3], [0.14, 1.45, -0.1], 0.0165 * fine(1.7))), (_x, _y, z) => [S.bag, z > -0.14 ? 0.75 : 1], onSpine);
    if (!far) {
      g.ribbon(pack, [BACK(-0.066, 1.212), BACK(0.066, 1.212)], 0.008, 0.002, S.dark, 1.6, onSpine);
      g.ribbon(pack, [[[-0.4, 1.33, -0.19], [0, 1.33, -0.19]], [[-0.25, 1.33, -0.5], [0, 1.33, -0.19]], [[0.25, 1.33, -0.5], [0, 1.33, -0.19]], [[0.4, 1.33, -0.19], [0, 1.33, -0.19]]], 0.008, 0.002, S.dark, 1.6, onSpine);
    }
    const path = (k: number): [P3, P3][] => [FRONT(k * 0.128, 1.13), FRONT(k * 0.1, 1.24), OVER(k * 0.092, 0.15), OVER(k * 0.09, 0.8), OVER(k * 0.092, 1.4), OVER(k * 0.092, 2.0), OVER(k * 0.09, 2.7)];
    for (const k of [1, -1]) g.ribbon(chest, path(k), 0.044, 0.01, S.bag, 0.78, onSpine, far ? 0.09 : 0.03);
  }
  return g;
}
