import { BoxGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, Vector3 } from 'three';
import { Geo, rgb } from '../core/geo';
import { clamp, damp, lerp, smoothstep } from '../core/math';
import { Animator, palmFacing, type Seat } from '../foot/animate';
import { Figure, type Outfit } from '../foot/figure';
import { cabinMaterial, Dials, finish, lit, steeringWheel, TRIMS } from './cockpit';
import { decalTexture } from './decals';
import { limb, loft, newParts, type P3, type Parts, patch } from './models';
import type { VehicleSpec } from './specs';
import type { VehiclePhysics } from './VehiclePhysics';

/**
 * 快艇的造型。+Z 船头、+X 左舷，y=0 为静止时的水面。
 * t 为 0（船尾）到 1（船头），u 为 0（龙骨）到 1（船舷上沿）。
 */
const WHITE = rgb(0xf0eee7); const TEAK = rgb(0x8f6238); const TEAK2 = rgb(0x74492a); const BLACK = rgb(0x16181b); const DARK = rgb(0x2a2e33); const CHROME = rgb(0xd9dee1); const CREAM = rgb(0xe6dfd0); const GREY = rgb(0x9aa1a6); const NAVY = rgb(0x18335c);
/** 船底最深处 */
const KEEL = -0.36;
const CHINE = 0.44;
/** 座舱从哪到哪（t） */
const WELL = [0.12, 0.56] as const;
/** 驾驶位：右舷 */
const HELM = { x: -0.5, wheelY: 0.88, wheelZ: -0.17, tilt: -0.42, seat: -0.66 };

const beam = (s: VehicleSpec, t: number) => (s.width / 2) * (t < 0.45 ? lerp(0.93, 1, t / 0.45) : Math.max(0.012, 1 - ((t - 0.45) / 0.55) ** 2.5));
const sheer = (t: number) => 0.6 + 0.24 * t * t;
const keel = (t: number) => KEEL + (t < 0.55 ? 0 : 0.98 * ((t - 0.55) / 0.45) ** 2.6);
const chineY = (t: number) => -0.1 + 0.62 * smoothstep(0.35, 1.05, t);
const chineX = (s: VehicleSpec, t: number) => beam(s, t) * lerp(0.86, 0.55, smoothstep(0.35, 1, t));
/** 船壳表面；k 为 1 左舷、-1 右舷 */
const hull = (s: VehicleSpec, k: 1 | -1) => (u: number, t: number): P3 => {
  const y0 = keel(t); const y1 = Math.max(y0, chineY(t)); const y2 = sheer(t);
  let x: number; let y: number;
  if (u < CHINE) { const q = u / CHINE; x = chineX(s, t) * q; y = lerp(y0, y1, Math.sign(q) * Math.abs(q) ** 1.12); } else { const q = (u - CHINE) / (1 - CHINE); x = lerp(chineX(s, t), beam(s, t), q ** 0.85); y = lerp(y1, y2, q); }
  // 船头往前倾：越靠上越长
  const h = (y - KEEL) / (sheer(1) - KEEL);
  return [x * k, y, -s.length / 2 + t * s.length - 1.05 * t ** 3 * (1 - h)];
};
const zOf = (s: VehicleSpec, t: number) => -s.length / 2 + t * s.length;
/** 座舱内壁离船舷多远 */
const CAP = 0.2;

export function buildBoat(s: VehicleSpec) {
  const p = newParts();
  const police = s.livery === 'police';
  const decal = new Geo();
  const glass = new Geo();
  const motor = newParts();
  const L = s.length / 2;
  for (const k of [1, -1] as const) {
    const f = hull(s, k);
    const flip = k < 0;
    // 船底、船舷、一道水线、船舷上的护条
    patch(p.trim, f, 0, CHINE, 0, 1, 6, 34, police ? NAVY : rgb(0x2b3036), 0, flip);
    patch(p.paint, f, CHINE, 1, 0, 1, 9, 40, WHITE, 0, flip);
    patch(p.trim, f, CHINE + 0.012, CHINE + 0.075, 0, 0.985, 1, 40, WHITE, 0.006, flip);
    patch(p.trim, f, 0.9, 0.965, 0, 0.99, 2, 40, police ? NAVY : BLACK, 0.012, flip);
    if (police) patch(p.trim, f, 0.6, 0.83, 0.02, 0.4, 2, 14, NAVY, 0.007, flip); else patch(p.metal, f, 0.965, 1, 0, 0.99, 1, 40, CHROME, 0.016, flip);
    if (police) {
      // 船舷上的 POLICE，两边都是正字
      const n = 10; const t0 = 0.45; const t1 = 0.8;
      for (let i = 0; i < n; i++) {
        const [a, b] = [lerp(t0, t1, i / n), lerp(t0, t1, (i + 1) / n)];
        const q = (u: number, t: number): P3 => { const c = f(u, t); return [c[0] + k * 0.012, c[1], c[2]]; };
        const U = (t: number) => { const r = (t - t0) / (t1 - t0); return (k > 0 ? 1 - r : r) * 0.5; };
        const quad: [P3, P3, P3, P3] = k > 0 ? [q(0.56, b), q(0.56, a), q(0.88, a), q(0.88, b)] : [q(0.56, a), q(0.56, b), q(0.88, b), q(0.88, a)];
        const uv = k > 0 ? [U(b), U(a)] : [U(a), U(b)];
        decal.quad(...quad, [uv[0], 0.685, uv[1], 0.685, uv[1], 0.96, uv[0], 0.96]);
      }
    }
    // 舷板与座舱内壁
    const cap = (u: number, t: number): P3 => { const b = beam(s, t); return [k * (b - CAP * u), sheer(t) + 0.014 * Math.sin(u * Math.PI), zOf(s, t)]; };
    patch(p.trim, cap, 0, 1, WELL[0], WELL[1], 2, 18, WHITE, 0, flip);
    const wall = (v: number, t: number): P3 => [k * (beam(s, t) - CAP - 0.03 * v), lerp(sheer(t), 0.12, v), zOf(s, t)];
    patch(p.trim, wall, 0, 1, WELL[0], WELL[1], 2, 14, CREAM, 0, flip);
    // 内壁上的木条
    patch(p.trim, wall, 0.3, 0.42, WELL[0], WELL[1], 1, 14, TEAK, 0.012, flip);
    // 系缆桩
    for (const t of [0.05, 0.62, 0.9]) { const b = beam(s, t) - 0.1; const y = sheer(t) + (t > 0.56 ? 0.05 : 0.02); limb(p.metal, [k * b, y + 0.05, zOf(s, t) - 0.09], [k * b, y + 0.05, zOf(s, t) + 0.09], 0.013, 0.013, CHROME); p.metal.box(k * b, y, zOf(s, t), 0.03, 0.05, 0.06, 0, CHROME); }
    // 船头护栏
    const rail: P3[] = [0.6, 0.68, 0.76, 0.84, 0.91, 0.965].map((t) => [k * (beam(s, t) - 0.07), sheer(t) + lerp(0.12, 0.34, smoothstep(0.6, 0.76, t)), zOf(s, t) - 0.04]);
    for (let i = 0; i < rail.length - 1; i++) limb(p.metal, rail[i], rail[i + 1], 0.014, 0.014, CHROME);
    for (const i of [1, 3, 5]) limb(p.metal, rail[i], [rail[i][0], sheer([0.6, 0.68, 0.76, 0.84, 0.91, 0.965][i]), rail[i][2]], 0.011, 0.011, CHROME);
    // 航行灯：左红右绿
    p.trim.box(k * (beam(s, 0.86) - 0.12), sheer(0.86) + 0.045, zOf(s, 0.86), 0.05, 0.06, 0.12, 0, k > 0 ? [2.2, 0.08, 0.05] : [0.05, 1.7, 0.3]);
  }
  // 船头护栏在最前面合拢
  { const t = 0.965; const x = beam(s, t) - 0.07; limb(p.metal, [x, sheer(t) + 0.34, zOf(s, t) - 0.04], [-x, sheer(t) + 0.34, zOf(s, t) - 0.04], 0.014, 0.014, CHROME); }
  // 前甲板：中间微微拱起
  const deck = (u: number, t: number): P3 => { const x = (u * 2 - 1) * beam(s, t); return [x, sheer(t) + 0.085 * (1 - (u * 2 - 1) ** 2) * smoothstep(1, 0.8, t), zOf(s, t)]; };
  patch(p.trim, deck, 0, 1, WELL[1], 1, 12, 20, WHITE, 0, true);
  // 木条甲板
  for (let i = 0; i < 9; i++) { const u0 = 0.2 + i * 0.0675; patch(p.trim, deck, u0, u0 + 0.057, 0.62 + Math.abs(i - 4) * 0.004, 0.9 - Math.abs(i - 4) * 0.022, 1, 10, i % 2 ? TEAK2 : TEAK, 0.008, true); }
  // 船尾甲板与尾板
  patch(p.trim, deck, 0, 1, 0, WELL[0], 8, 3, WHITE, 0, true);
  const stern: P3[] = [];
  for (let i = 0; i <= 12; i++) stern.push(hull(s, 1)(i / 12, 0));
  for (let i = 12; i >= 0; i--) stern.push(hull(s, -1)(i / 12, 0));
  for (let i = 1; i < stern.length - 1; i++) { const a = stern[0]; const b = stern[i]; const c = stern[i + 1]; const n = p.paint.v(...a, 0, 0, -1); p.paint.v(...b, 0, 0, -1); p.paint.v(...c, 0, 0, -1); p.paint.tri(n, n + 2, n + 1); }
  // 座舱地板与前后挡板
  const zA = zOf(s, WELL[0]); const zB = zOf(s, WELL[1]);
  const floor = (u: number, t: number): P3 => [(u * 2 - 1) * (beam(s, t) - CAP - 0.02), 0.13, zOf(s, t)];
  for (let i = 0; i < 12; i++) patch(p.trim, floor, i / 12, (i + 0.9) / 12, WELL[0], WELL[1], 1, 8, i % 2 ? TEAK2 : TEAK, 0, true);
  patch(p.trim, (u, t) => { const c = floor(u, t); return [c[0], 0.122, c[2]]; }, 0, 1, WELL[0], WELL[1], 1, 8, BLACK, 0, true);
  const wa = beam(s, WELL[0]) - CAP; const wb = beam(s, WELL[1]) - CAP;
  p.trim.quad([-wa, 0.12, zA], [wa, 0.12, zA], [wa, sheer(WELL[0]) + 0.01, zA], [-wa, sheer(WELL[0]) + 0.01, zA], undefined, CREAM);
  // 仪表台：斜面朝着驾驶员
  const dash = (u: number, v: number): P3 => [(u * 2 - 1) * wb, lerp(0.42, 0.95, v), zB - 0.02 - 0.3 * Math.sin(Math.PI * (0.18 + 0.74 * v))];
  patch(p.trim, dash, 0, 1, 0, 1, 8, 8, DARK, 0, true);
  p.trim.quad([wb, 0.12, zB - 0.02], [-wb, 0.12, zB - 0.02], [-wb, 0.5, zB - 0.02], [wb, 0.5, zB - 0.02], undefined, CREAM);
  patch(p.trim, (u, v) => [(u * 2 - 1) * wb, lerp(0.95, sheer(WELL[1]) + 0.07, v), lerp(zB - 0.095, zB + 0.06, v)], 0, 1, 0, 1, 6, 2, WHITE, 0, false);
  // 仪表罩，正对驾驶位
  { const from = p.trim.pos.length; loft(p.trim, [{ z: HELM.wheelZ + 0.1, y: 1.0, w: 0.2, h: 0.085 }, { z: HELM.wheelZ + 0.2, y: 1.0, w: 0.22, h: 0.095 }, { z: zB + 0.02, y: 0.96, w: 0.2, h: 0.07 }], BLACK, 3); for (let i = from; i < p.trim.pos.length; i += 3) p.trim.pos.view[i] += HELM.x; }
  // 转向柱
  limb(p.trim, [HELM.x, HELM.wheelY - 0.02, HELM.wheelZ + 0.03], [HELM.x, HELM.wheelY - 0.16, zB - 0.12], 0.035, 0.05, BLACK);
  // 油门杆
  p.trim.box(-wb + 0.12, 0.62, 0.05, 0.1, 0.12, 0.2, 0, BLACK);
  limb(p.metal, [-wb + 0.13, 0.74, 0.04], [-wb + 0.13, 0.9, -0.03], 0.012, 0.012, CHROME); limb(p.trim, [-wb + 0.13, 0.9, -0.03], [-wb + 0.19, 0.91, -0.03], 0.024, 0.024, BLACK);
  // 座椅：前排两张、后排长椅
  const seat = (x: number, z: number, w: number, back = 0.62) => {
    loft(p.trim, [{ z: z - 0.25, y: 0.45, w: w * 0.96, h: 0.1 }, { z: z - 0.2, y: 0.46, w, h: 0.115 }, { z: z + 0.2, y: 0.475, w, h: 0.115 }, { z: z + 0.27, y: 0.46, w: w * 0.92, h: 0.08 }], WHITE, 4);
    loft(p.trim, [{ z: z - 0.4, y: 0.52 + back / 2, w: w * 0.9, h: back / 2 }, { z: z - 0.36, y: 0.52 + back / 2, w: w * 0.98, h: back / 2 + 0.01 }, { z: z - 0.27, y: 0.5 + back / 2, w: w * 0.98, h: back / 2 }, { z: z - 0.23, y: 0.49 + back / 2, w: w * 0.86, h: back / 2 - 0.05 }], WHITE, 4);
    // 彩色滚边
    loft(p.paint, [{ z: z - 0.232, y: 0.5 + back / 2, w: w * 0.6, h: back / 2 - 0.12 }, { z: z - 0.222, y: 0.5 + back / 2, w: w * 0.56, h: back / 2 - 0.14 }], WHITE, 4);
    loft(p.paint, [{ z: z - 0.14, y: 0.575, w: w * 0.62, h: 0.012 }, { z: z + 0.2, y: 0.59, w: w * 0.62, h: 0.012 }], WHITE, 4);
    p.trim.box(x, 0.13, z, 0.16, 0.24, 0.16, 0, GREY);
  };
  const shift = (from: number[], x: number, g: Geo) => { for (let i = from[0]; i < g.pos.length; i += 3) g.pos.view[i] += x; };
  for (const x of [HELM.x, -HELM.x]) { const a = [p.trim.pos.length]; const b = [p.paint.pos.length]; seat(0, HELM.seat, 0.27); shift(a, x, p.trim); shift(b, x, p.paint); }
  seat(0, zA + 0.44, wa * 0.92, 0.42);
  // 风挡：绕着仪表台的一整片
  const top = 0.36; const ws = (a: number, v: number): P3 => {
    const x = a * (wb + 0.14 - 0.06 * v);
    const curve2 = Math.sqrt(Math.max(0, 1 - Math.abs(a) ** 3));
    return [x, sheer(WELL[1]) + 0.05 + (0.07 * (1 - a * a)) * (1 - v) + top * v * (0.72 + 0.28 * curve2), zB - 0.5 + 0.66 * curve2 - 0.3 * v];
  };
  patch(glass, (u, v) => ws(u * 2 - 1, v), 0, 1, 0, 1, 28, 4, [1, 1, 1], 0, false);
  for (let i = 0; i < 24; i++) limb(p.metal, ws(-1 + i / 12, 1), ws(-1 + (i + 1) / 12, 1), 0.015, 0.015, CHROME);
  for (const a of [-1, -0.36, 0.36, 1]) limb(p.metal, ws(a, 0), ws(a, 1), 0.013, 0.011, CHROME);
  // 船尾：两台船外机的架子
  const mounts = [0.42, -0.42];
  for (const x of mounts) p.trim.box(x, 0.36, -L - 0.08, 0.26, 0.26, 0.18, 0, BLACK);
  // 船外机（绕自己的立轴转）
  const body = police ? WHITE : BLACK;
  loft(motor.trim, [{ z: -0.36, y: 0.86, w: 0.09, h: 0.13 }, { z: -0.33, y: 0.87, w: 0.17, h: 0.24 }, { z: -0.1, y: 0.9, w: 0.2, h: 0.29 }, { z: 0.12, y: 0.88, w: 0.19, h: 0.27 }, { z: 0.2, y: 0.85, w: 0.13, h: 0.19 }], body, 3.4);
  loft(motor.paint, [{ z: -0.345, y: 0.75, w: 0.176, h: 0.035 }, { z: -0.1, y: 0.76, w: 0.208, h: 0.035 }, { z: 0.14, y: 0.75, w: 0.196, h: 0.035 }], WHITE, 4);
  motor.trim.box(0, 0.4, -0.08, 0.24, 0.24, 0.36, 0, DARK, { bottom: true });
  motor.trim.box(0, -0.42, -0.1, 0.1, 0.84, 0.22, 0, body);
  motor.trim.box(0, -0.2, -0.16, 0.3, 0.02, 0.4, 0, DARK, { bottom: true });
  loft(motor.trim, [{ z: -0.34, y: -0.48, w: 0.05, h: 0.05 }, { z: -0.2, y: -0.48, w: 0.075, h: 0.08 }, { z: 0.06, y: -0.48, w: 0.02, h: 0.03 }], DARK, 2);
  // 尾灯与船头的灯
  p.tail.box(0, sheer(0) + 0.03, -L + 0.06, 0.18, 0.05, 0.05, 0, WHITE);
  for (const x of [0.16, -0.16]) p.head.box(x, sheer(0.93) + 0.05, zOf(s, 0.93), 0.09, 0.07, 0.07, 0, WHITE);
  let beacon: { x: number; y: number; z: number } | undefined;
  if (police) {
    // 龙门架、警灯底座、雷达
    const z = zA + 0.98; const w = beam(s, 0.3) - 0.08;
    for (const k of [1, -1]) { limb(p.metal, [k * w, sheer(0.3), z - 0.25], [k * w * 0.9, 2.0, z + 0.05], 0.045, 0.04, WHITE); limb(p.metal, [k * w, sheer(0.42), z + 0.62], [k * w * 0.9, 1.98, z + 0.15], 0.035, 0.03, WHITE); }
    p.trim.box(0, 1.97, z + 0.1, w * 1.86, 0.07, 0.62, 0, WHITE, { bottom: true });
    p.trim.box(0, 2.04, z + 0.06, 1.05, 0.05, 0.26, 0, BLACK);
    loft(p.trim, [{ z: z - 0.34, y: 2.1, w: 0.02, h: 0.02 }, { z: z - 0.3, y: 2.12, w: 0.2, h: 0.08 }, { z: z - 0.1, y: 2.12, w: 0.24, h: 0.09 }, { z: z - 0.06, y: 2.1, w: 0.1, h: 0.03 }], WHITE, 2.4);
    limb(p.trim, [w * 0.7, 2.04, z - 0.1], [w * 0.7, 3.1, z - 0.3], 0.012, 0.005, BLACK);
    beacon = { x: 0.27, y: 2.14, z: z + 0.06 };
  } else {
    // 尾部的遮阳垫
    loft(p.trim, [{ z: -L + 0.12, y: 0.63, w: wa * 0.86, h: 0.03 }, { z: -L + 0.16, y: 0.65, w: wa * 0.9, h: 0.05 }, { z: zA - 0.14, y: 0.66, w: wa * 0.9, h: 0.05 }, { z: zA - 0.1, y: 0.64, w: wa * 0.86, h: 0.03 }], WHITE, 5);
    limb(p.metal, [0, sheer(0) + 0.02, -L + 0.1], [0, 1.2, -L - 0.02], 0.013, 0.009, CHROME);
  }
  return { parts: p, motor, mounts: mounts.map((x) => ({ x, y: 0, z: -L - 0.26 })), glass, decal, beacon };
}
export const boatLamps = (s: VehicleSpec) => ({ head: { x: 0.16, y: sheer(0.93) + 0.085, z: zOf(s, 0.93) }, tail: { x: 0, y: sheer(0) + 0.06, z: -s.length / 2 + 0.04 } });

const pane = new MeshStandardMaterial({ color: 0x20303a, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.26, side: DoubleSide, depthWrite: false, envMapIntensity: 1.7 });
const inside = cabinMaterial(1, 0, true);
let wheel: ReturnType<typeof finish> | null = null;
const _f = new Vector3(); const _p = new Vector3();
const X = new Vector3(1, 0, 0);
const RIM = 0.175;

/** 船上会动的：船外机、方向盘、仪表、驾驶员 */
export class BoatKit {
  readonly rider = new Group();
  readonly man: Figure;
  readonly lamps: Mesh<BoxGeometry, MeshBasicMaterial>[] = [];
  private readonly motors: Group[] = [];
  private readonly dials: Dials;
  private readonly anim = new Animator();
  private readonly spin = new Group();
  private readonly column = new Quaternion().setFromAxisAngle(X, HELM.tilt);
  private readonly seat: Seat;
  private turn = 0; private lean = 0; private nod = 0; private tick = 0;
  static readonly EYE = new Vector3(HELM.x, 1.36, HELM.seat + 0.12);

  constructor(spec: VehicleSpec, body: Group, build: ReturnType<typeof buildBoat>, add: (to: Group, parts: Parts) => void, who: Outfit) {
    for (const m of build.mounts) { const g = new Group(); g.position.set(m.x, m.y, m.z); add(g, build.motor); body.add(g); this.motors.push(g); }
    const w = new Mesh(build.glass.geometry(), pane); w.renderOrder = 7; body.add(w);
    if (build.decal.idx.length) body.add(new Mesh(build.decal.geometry(), new MeshStandardMaterial({ map: decalTexture(), transparent: true, alphaTest: 0.3, roughness: 0.5 })));
    const { beacon } = build;
    if (beacon) for (const s of [1, -1]) { const m = new Mesh(new BoxGeometry(0.48, 0.12, 0.24), new MeshBasicMaterial()); m.position.set(s * beacon.x, beacon.y, beacon.z); body.add(m); this.lamps.push(m); }
    wheel ??= finish(steeringWheel(TRIMS.sport, RIM), TRIMS.sport);
    const rim = new Mesh(wheel, inside); rim.castShadow = rim.receiveShadow = true;
    const hub = new Group(); hub.position.set(HELM.x, HELM.wheelY, HELM.wheelZ); hub.quaternion.copy(this.column);
    this.spin.add(rim); hub.add(this.spin); body.add(hub);
    this.dials = new Dials(spec, 'sport', 512, 256);
    const face = new Mesh(new PlaneGeometry(0.3, 0.15).rotateY(Math.PI), lit(this.dials.texture));
    face.position.set(HELM.x, 1.02, HELM.wheelZ + 0.094); face.rotation.x = 0.24; body.add(face);
    this.man = new Figure(who);
    this.man.dress('wheel');
    this.rider.add(this.man.root);
    body.add(this.rider);
    this.seat = {
      hip: new Vector3(HELM.x, 0.66, HELM.seat - 0.02), recline: 0.05, lean: 0, look: 0, knees: 0.3, elbows: 0.6, toe: [-0.2, -0.2],
      feet: [new Vector3(HELM.x + 0.13, 0.22, HELM.seat + 0.52), new Vector3(HELM.x - 0.13, 0.22, HELM.seat + 0.54)], hands: [{ at: new Vector3(), q: new Quaternion() }, { at: new Vector3(), q: new Quaternion() }],
    };
  }
  update(car: VehiclePhysics, dt: number, first: boolean, near: boolean) {
    const { seat: s } = this;
    this.turn = damp(this.turn, clamp(car.steerInput * 2.1, -2.1, 2.1), 12, dt);
    this.spin.rotation.z = -this.turn;
    for (const m of this.motors) m.rotation.y = -this.turn * 0.24;
    for (const i of [0, 1] as const) {
      const base = i ? -1.28 : 1.28;
      const a = base + 1.15 * Math.tanh(this.turn / 1.15);
      const h = s.hands[i]; const sn = Math.sin(a); const cs = Math.cos(a);
      h.at.set(sn * RIM, cs * RIM, 0).applyQuaternion(this.column); h.at.x += HELM.x; h.at.y += HELM.wheelY; h.at.z += HELM.wheelZ;
      _f.set(0, 0.18, 1).applyQuaternion(this.column); _p.set(-sn, -cs, 0.25).applyQuaternion(this.column);
      palmFacing(i ? -1 : 1, _f, _p, h.q);
    }
    // 船往里压，人往外正；浪一颠身子跟着点头
    this.lean = damp(this.lean, clamp(car.left.y * 0.8, -0.25, 0.25), 5, dt);
    this.nod = damp(this.nod, clamp(-car.longAccel * 0.006, -0.05, 0.08) + clamp(car.vel.y * 0.03, -0.06, 0.06), 6, dt);
    s.lean = this.lean * 0.5; s.curl = first ? 0 : this.nod;
    s.look = first ? 0 : clamp(car.steerInput * 0.45, -0.4, 0.4);
    this.man.firstPerson(first); this.man.detail(first || near);
    this.anim.sit(this.man, s);
    if (this.tick++ % 2 === 0 && (first || near)) this.dials.draw(car, this.turn);
  }
  dispose() { this.dials.texture.dispose(); this.man.dispose(); }
}
