import { CRACK } from './dentShader';
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CustomBlending, CylinderGeometry, Euler, FrontSide, Group, LinearFilter, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  OneFactor, OneMinusSrcAlphaFactor, PlaneGeometry, Quaternion, ShaderMaterial, SRGBColorSpace, type Texture, TorusGeometry, Vector3,
} from 'three';
import { type RGB, rgb } from '../core/geo';
import { clamp, clamp01, damp, lerp } from '../core/math';
import { Animator, palmFacing, type Seat } from '../foot/animate';
import { Figure, pack } from '../foot/figure';
import { PLAYER } from '../foot/outfits';
import { blend, Bodywork, brick, carve, cast, egg, mass, type P3, rod, S, type Sdf, STILL } from '../foot/sculpt';
import { MiniMap } from '../ui/map';
import { AIR, airUniforms } from '../world/air';
import type { VehicleSpec } from './specs';
import type { VehiclePhysics } from './VehiclePhysics';

/** 车内：内饰贴着真实的车身曲面生成，窗洞、立柱都对得上 */
export type Surface = (u: number, v: number) => P3;
export interface Shell {
  /** 座舱侧面、前后窗、车顶、腰线以下的车身侧面 */
  side(sx: number): Surface; screen(front: 0 | 1): Surface; roof: Surface; body(sx: number): Surface;
  windows: [number, number][];
  /** 前窗下沿、上沿与座舱后端的 z */
  a: number; b: number; c: number; d: number;
  top: number; belt: number; floor: number; half: number;
  /** 防火墙：脚坑最前能到哪，不能伸进前轮拱 */
  fire: number;
  rearGlass: number;
}

/** 内饰配色：上部软包、下部、座椅、座椅中间、缝线、饰条、顶棚 */
interface Trim { pad: number; low: number; seat: number; insert: number; thread: number; accent: number; roof: number; sport?: boolean; dial: 'sport' | 'twin' }
const TRIMS: Record<string, Trim> = {
  sport: { pad: 0x46494f, low: 0x5b5e65, seat: 0x44474d, insert: 0xa03226, thread: 0xff5a40, accent: 0xc6ccd1, roof: 0x5c5f66, sport: true, dial: 'sport' },
  hyper: { pad: 0x3c3f44, low: 0x54575d, seat: 0x33363b, insert: 0xb8641c, thread: 0xffa040, accent: 0xa9afb5, roof: 0x4c4f55, sport: true, dial: 'sport' },
  coupe: { pad: 0x42464d, low: 0x585c64, seat: 0x3a3e45, insert: 0x2c4f96, thread: 0x6fa0ff, accent: 0xb6bcc2, roof: 0x5b5f66, sport: true, dial: 'sport' },
  muscle: { pad: 0x3d3a37, low: 0x5a4a3f, seat: 0x6e3b2a, insert: 0x8a5a38, thread: 0xe9c79a, accent: 0xc8ccd0, roof: 0x8d877c, dial: 'twin' },
  hatch: { pad: 0x4b4e53, low: 0x63676d, seat: 0x50545b, insert: 0xa83a30, thread: 0xff6a50, accent: 0xb4babf, roof: 0xb2b3b0, sport: true, dial: 'twin' },
  sedan: { pad: 0x57504a, low: 0xb07a50, seat: 0xb58258, insert: 0xc29064, thread: 0xe9d3b4, accent: 0xb9bdbf, roof: 0xcfc7b8, dial: 'twin' },
  suv: { pad: 0x4c4f46, low: 0x666a5d, seat: 0x94593a, insert: 0xa56c44, thread: 0xe0b98a, accent: 0x9ea39f, roof: 0xb7b3a5, dial: 'twin' },
  pickup: { pad: 0x514a43, low: 0x776555, seat: 0x7b6453, insert: 0x9a7d65, thread: 0xd9c3a0, accent: 0xa7a5a0, roof: 0xc3bcad, dial: 'twin' },
  van: { pad: 0x53585d, low: 0x71777c, seat: 0x5e656b, insert: 0x748a98, thread: 0x9aa4aa, accent: 0x8b9195, roof: 0xcacbc6, dial: 'twin' },
  police: { pad: 0x474b50, low: 0x5a5f65, seat: 0x4b5056, insert: 0x5a6472, thread: 0x9aa6b2, accent: 0xb3babf, roof: 0xa9acae, dial: 'twin' },
  bike: { pad: 0x26282b, low: 0x26282b, seat: 0x26282b, insert: 0x26282b, thread: 0xe04a35, accent: 0xb9bec2, roof: 0x26282b, sport: true, dial: 'sport' },
};
const trimOf = (spec: VehicleSpec) => (spec.bike ? TRIMS.bike : spec.livery === 'police' || spec.livery === 'swat' ? TRIMS.police : TRIMS[spec.shape ?? spec.id] ?? TRIMS.van);
/** 颜色槽在内饰里的用途 */
const PAD = S.belt; const LOW = S.shoes; const PLASTIC = S.dark; const METAL = S.metal; const GLOSS = S.eye; const SEAT = S.bag; const INSERT = S.vest; const ROOF = S.under; const THREAD = S.hat; const CARPET = S.pants; const RED = S.iris;
const KINDS: Partial<Record<S, number>> = { [PAD]: 1, [LOW]: 1, [PLASTIC]: 2, [METAL]: 3, [GLOSS]: 4, [SEAT]: 1, [INSERT]: 1, [ROOF]: 0, [THREAD]: 0, [CARPET]: 0, [RED]: 4 };

/** 内饰材质：皮纹、塑料细砂、金属、亮黑；车里比外面暗 */
function cabinMaterial(belt: number, floor: number, open = false) {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0 });
  // 车顶和车门挡住了大半路灯
  m.defines = { ...m.defines, INDOOR: '0.16' };
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float kind;\nvarying float vKind;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKind = kind; vRest = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', /* glsl */ `#include <common>
        varying float vKind; varying vec3 vRest;
        float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        // 皮革的颗粒：到最近格点的距离
        float grain(vec3 p) {
          vec3 c = floor(p), f = fract(p); float d = 1.0;
          for (int i = 0; i < 8; i++) { vec3 o = vec3(float(i & 1), float((i >> 1) & 1), float(i >> 2)); vec3 q = o + (hash3(c + o) - 0.5) * 0.8 - f; d = min(d, dot(q, q)); }
          return d;
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        float isPad = step(0.5, vKind) * step(vKind, 1.5), isPlastic = step(1.5, vKind) * step(vKind, 2.5), isMetal = step(2.5, vKind) * step(vKind, 3.5), isGloss = step(3.5, vKind);
        roughnessFactor = isGloss > 0.5 ? 0.09 : isMetal > 0.5 ? 0.3 : isPad > 0.5 ? 0.58 : isPlastic > 0.5 ? 0.5 : 0.95;`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = isMetal * 0.9;')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
        {
          float near = smoothstep(1.3, 0.35, length(vViewPosition)) * (isPad + isPlastic * 0.5);
          if (near > 0.01) {
            float g = grain(vRest * (isPad > 0.5 ? 420.0 : 800.0));
            vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition);
            vec3 r1 = cross(dy, normal), r2 = cross(normal, dx); float det = dot(dx, r1);
            vec3 slope = sign(det) * (dFdx(g) * r1 + dFdy(g) * r2);
            normal = normalize(abs(det) * normal + slope * near * 0.0007);
          }
        }`)
      .replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
        {
          float up = ${open ? '1.0' : `smoothstep(${floor.toFixed(3)}, ${(belt + 0.1).toFixed(3)}, vRest.y)`};
          reflectedLight.indirectDiffuse *= mix(0.8, ${open ? '1.0' : '1.2'}, up);
          reflectedLight.indirectSpecular *= mix(0.2, ${open ? '1.0' : '0.7'}, up);
        }`);
  };
  return m;
}

/** 贴在车身曲面里侧的一块内饰板，四边卷回车身 */
function pane(b: Bodywork, f: Surface, us: [number, number], vs: [number, number], nu: number, nv: number, depth: number, to: P3, s: S, k = 1, edge = 0.014) {
  const len = (a: P3, c: P3) => Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]) || 1e-3;
  const um = (us[0] + us[1]) / 2; const vm = (vs[0] + vs[1]) / 2;
  const eu = Math.min(0.3, edge / len(f(us[0], vm), f(us[1], vm))); const ev = Math.min(0.3, edge / len(f(um, vs[0]), f(um, vs[1])));
  const steps = (e: number, n: number) => { const o = [0, e * 0.35]; for (let i = 0; i <= n; i++) o.push(e + ((1 - 2 * e) * i) / n); o.push(1 - e * 0.35, 1); return o; };
  const su = steps(eu, nu); const sv = steps(ev, nv);
  const lift = (i: number, n: number) => { const j = Math.min(i, n - 1 - i); return j === 0 ? 0 : j === 1 ? 0.72 : 1; };
  const pts = sv.map((q, j) => su.map((p, i): P3 => {
    const u = lerp(us[0], us[1], p); const v = lerp(vs[0], vs[1], q); const e = 1e-3;
    const o = f(u, v); const x = f(u + e, v); const y = f(u, v + e);
    const a = [x[0] - o[0], x[1] - o[1], x[2] - o[2]]; const c = [y[0] - o[0], y[1] - o[1], y[2] - o[2]];
    let nx = a[1] * c[2] - a[2] * c[1]; let ny = a[2] * c[0] - a[0] * c[2]; let nz = a[0] * c[1] - a[1] * c[0];
    let l = Math.hypot(nx, ny, nz) || 1; if (nx * (to[0] - o[0]) + ny * (to[1] - o[1]) + nz * (to[2] - o[2]) < 0) l = -l;
    nx /= l; ny /= l; nz /= l;
    const d = depth * Math.min(lift(i, su.length), lift(j, sv.length));
    return [o[0] + nx * d, o[1] + ny * d, o[2] + nz * d];
  }));
  sheet(b, pts, to, s, k);
}
/** 把一张点阵变成朝向 to 的光滑曲面 */
function sheet(b: Bodywork, pts: P3[][], to: P3, s: S, k = 1) {
  const h = pts.length; const w = pts[0].length;
  const nrm = (j: number, i: number): P3 => {
    const a = pts[j][Math.min(i + 1, w - 1)]; const c = pts[j][Math.max(i - 1, 0)]; const d = pts[Math.min(j + 1, h - 1)][i]; const e = pts[Math.max(j - 1, 0)][i];
    const x = [a[0] - c[0], a[1] - c[1], a[2] - c[2]]; const y = [d[0] - e[0], d[1] - e[1], d[2] - e[2]];
    return [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  };
  const m = pts[h >> 1][w >> 1]; const q = nrm(h >> 1, w >> 1);
  const flip = q[0] * (to[0] - m[0]) + q[1] * (to[1] - m[1]) + q[2] * (to[2] - m[2]) < 0;
  const base = b.pos.length / 3;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const n = nrm(j, i); const l = (Math.hypot(...n) || 1) * (flip ? -1 : 1);
    b.vert(pts[j][i][0], pts[j][i][1], pts[j][i][2], n[0] / l, n[1] / l, n[2] / l, s, k, [[0, 1]]);
  }
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) { const p = base + j * w + i; if (flip) b.idx.push(p, p + w, p + 1, p + 1, p + w, p + w + 1); else b.idx.push(p, p + 1, p + w, p + 1, p + w + 1, p + w); }
}
const slab = (f: (u: number, v: number) => P3, nu: number, nv: number) => Array.from({ length: nv + 1 }, (_, j) => Array.from({ length: nu + 1 }, (_, i) => f(i / nu, j / nv)));

/** 各部件的关键位置 */
interface Plan { eye: Vector3; top: number; dash: number; wide: number; hip: Vector3; wheel: Vector3; tilt: number; gauge: Vector3; radius: number }
export function planOf(sh: Shell, eye: Vector3, sport: boolean): Plan {
  const top = sh.belt + 0.012;
  const dash = eye.z + 0.62;
  const gauge = new Vector3(eye.x, top - (sport ? 0.075 : 0.03), dash - 0.005);
  const wz = dash - 0.215;
  // 视线从方向盘上半圈的空当里穿过，正好看见表盘
  const line = eye.y + ((gauge.y - eye.y) * (wz - eye.z)) / (gauge.z - eye.z);
  return {
    eye, top, dash, wide: Math.abs(sh.body(1)(Math.min(dash, sh.a), 0.9)[0]) - 0.07, tilt: 0.36, radius: 0.183, gauge,
    wheel: new Vector3(eye.x, line - 0.112, wz), hip: new Vector3(eye.x, eye.y - 0.72, eye.z + 0.05),
  };
}

function interior(sh: Shell, p: Plan, t: Trim, police: boolean) {
  const b = new Bodywork();
  const { top, dash, wide, eye, hip } = p;
  const mid: P3 = [0, (sh.top + sh.belt) / 2, (sh.b + Math.max(sh.c, eye.z - 1.2)) / 2];
  const ex = eye.x;
  const plate = t.sport ? PLASTIC : ROOF; const pk = t.sport ? 1.6 : 0.82;
  // ── 立柱、窗框、顶棚 ──
  // 车内的窗洞比外面的玻璃略大，前柱更细
  const w = sh.windows.map(([q0, q1], i, all): [number, number] => [q0, i === all.length - 1 ? lerp(q1, 1, 0.56) : q1]);
  for (const sx of [1, -1]) {
    const f = sh.side(sx);
    const posts: [number, number][] = [[0, w[0][0]], ...w.slice(1).map((q, i): [number, number] => [w[i][1], q[0]]), [w[w.length - 1][1], 1]];
    for (const [u0, u1] of posts) pane(b, f, [u0, u1], [0, 1], 2, 8, 0.05, mid, plate, pk);
    for (const [u0, u1] of w) { pane(b, f, [u0 - 0.004, u1 + 0.004], [0.915, 1], 6, 2, 0.048, mid, plate, pk); pane(b, f, [u0 - 0.004, u1 + 0.004], [0, 0.095], 6, 2, 0.05, mid, PLASTIC, 1.3); }
    pane(b, sh.screen(1), sx > 0 ? [0.955, 1] : [-1, -0.955], [0, 1], 1, 8, 0.034, mid, plate, pk);
    pane(b, sh.screen(0), sx > 0 ? [0.89, 1] : [-1, -0.89], [0, 1], 1, 6, 0.034, mid, plate, pk);
    // 腰线以下的内衬
    pane(b, sh.body(sx), [Math.max(sh.d, sh.c - 0.3), Math.max(sh.a + 0.02, sh.fire + 0.1)], [0.02, 1], 12, 4, 0.06, mid, PLASTIC, 1.25);
  }
  pane(b, sh.screen(1), [-1, 1], [0.94, 1], 10, 1, 0.03, mid, plate, pk);
  pane(b, sh.screen(1), [-0.95, 0.95], [0, 0.05], 10, 1, 0.012, mid, PLASTIC, 0.5, 0.006);
  pane(b, sh.screen(0), [-1, 1], [0.91, 1], 10, 1, 0.03, mid, plate, pk);
  pane(b, sh.screen(0), [-1, 1], [0, sh.rearGlass + 0.01], 10, 1, 0.03, mid, plate, pk);
  pane(b, sh.roof, [0, 1], [-1, 1], 10, 12, 0.032, mid, ROOF);
  // 地板、前围
  const fx = Math.max(Math.abs(sh.body(1)(eye.z, 0.2)[0]), Math.abs(sh.body(1)(sh.fire, 0.2)[0])) - 0.04;
  const zb = Math.max(sh.d + 0.04, sh.c - 0.2);
  sheet(b, slab((u, v) => [lerp(-fx, fx, u), sh.floor, lerp(zb, sh.fire - 0.02, v)], 6, 10), mid, CARPET, 0.8);
  sheet(b, slab((u, v) => [lerp(-fx, fx, u), lerp(sh.floor, top - 0.08, v), sh.fire - 0.02 + (1 - v) * (sh.fire < sh.a ? 0.01 : 0.1)], 6, 4), mid, CARPET, 0.6);

  // ── 仪表台 ──
  const far = sh.a + 0.04;
  const L = (far - dash) / 2;
  const cz = dash + L;
  const hood = brick([ex, p.gauge.y + 0.08, dash + 0.03], [0.184, 0.03, 0.1], 0.026, 0, 0.12);
  const well = brick([ex, p.gauge.y + 0.004, dash - 0.07], [0.158, 0.064, 0.078], 0.034);
  const pad = mass([[brick([0, top - 0.058, cz], [wide, 0.05, L], 0.034, 0, 0.05), 0], [brick([0, top - 0.02, dash + 0.08], [0.17, 0.034, 0.07], 0.028), 0.06], [hood, 0.05]]);
  const sculpt: Sdf = (x, y, z) => carve(pad(x, y, z), well(x, y, z), 0.014);
  const q = 0.0165;
  const boxD = (c: number, h: number, lo: number, hi: number): [P3, P3] => [[c - h, lo, dash - 0.13], [c + h, hi, far + 0.03]];
  b.add(cast(sculpt, ...boxD(0, wide + 0.02, top - 0.15, Math.max(top, p.gauge.y + 0.1) + 0.05), q), (_x, _y, _z, _nx, ny) => [PAD, ny > 0.4 ? 1 : 1.12], STILL);
  // 中段饰条与下半部分
  const low = mass([
    [brick([0, top - 0.212, dash + 0.085], [wide, 0.088, 0.085], 0.04, 0, -0.25), 0], [brick([0, top - 0.2, dash + 0.03], [0.142, 0.15, 0.062], 0.03, 0, -0.18), 0.05],
    [egg([ex, p.wheel.y - 0.012, dash - 0.05], [0.062, 0.058, 0.13], 0.36), 0.05], [brick([-ex, top - 0.215, dash + 0.055], [0.2, 0.062, 0.07], 0.03, 0, -0.25), 0.03],
  ]);
  b.add(cast(low, [-wide - 0.02, top - 0.38, dash - 0.2], [wide + 0.02, top - 0.09, dash + 0.2], q), (x, y) => [Math.abs(x - ex) < 0.08 && y > p.wheel.y - 0.09 && y < p.wheel.y + 0.06 && x > ex - 0.07 ? PLASTIC : LOW, 1], STILL);
  const band = brick([0, top - 0.12, dash + 0.062], [wide - 0.01, 0.02, 0.06], 0.012);
  b.add(cast(band, [-wide, top - 0.15, dash - 0.01], [wide, top - 0.09, dash + 0.14], 0.012), () => [t.sport ? GLOSS : METAL, t.sport ? 1 : 0.8], STILL);
  // 手套箱缝、缝线
  const front = (x: number, y: number): [P3, P3] => [[x, y, dash - 0.4], [x, y, dash + 0.3]];
  const over = (x: number, z: number): [P3, P3] => [[x, top + 0.25, z], [x, top - 0.2, z]];
  for (const e of [-1, 1]) b.ribbon(low, [front(-ex + e * 0.165, top - 0.165), front(-ex + e * 0.165, top - 0.262)], 0.004, 0.0004, PLASTIC, 0.4, STILL, 0.03);
  b.ribbon(low, [front(-ex - 0.165, top - 0.165), front(-ex + 0.165, top - 0.165)], 0.004, 0.0004, PLASTIC, 0.4, STILL, 0.03);
  b.ribbon(sculpt, [over(-wide + 0.03, dash + 0.03), over(-0.2, dash + 0.03)], 0.0028, 0.0011, THREAD, 1, STILL, 0.03);
  b.ribbon(sculpt, [over(-wide + 0.03, dash + 0.042), over(-0.2, dash + 0.042)], 0.0028, 0.0011, THREAD, 1, STILL, 0.03);
  // 出风口：横叶片
  const vent = (x: number, half: number) => {
    b.add(cast((X, Y, Z) => carve(brick([x, top - 0.068, dash + 0.018], [half, 0.028, 0.03], 0.012)(X, Y, Z), brick([x, top - 0.068, dash - 0.006], [half - 0.008, 0.02, 0.026], 0.008)(X, Y, Z), 0.004), [x - half - 0.015, top - 0.11, dash - 0.03], [x + half + 0.015, top - 0.025, dash + 0.06], 0.0085), () => [METAL, 0.7], STILL);
    for (let i = 0; i < 4; i++) b.put(new PlaneGeometry(half * 2 - 0.02, 0.013).rotateX(-1.05).rotateY(Math.PI), [x, top - 0.083 + i * 0.0105, dash + 0.004], PLASTIC, 1.3);
    b.put(new PlaneGeometry(half * 2 - 0.016, 0.04).rotateY(Math.PI), [x, top - 0.068, dash + 0.013], PLASTIC, 0.25);
    b.add(cast(brick([x, top - 0.068, dash - 0.004], [0.006, 0.013, 0.01], 0.004), [x - 0.012, top - 0.09, dash - 0.02], [x + 0.012, top - 0.048, dash + 0.012], 0.005), () => [PLASTIC, 1.8], STILL);
  };
  vent(wide - 0.1, 0.066); vent(-wide + 0.1, 0.066); vent(-0.215, 0.058);
  // 中控屏外框（屏幕另画）
  const scr = brick([0, 0, 0], [0.134, 0.082, 0.0085], 0.0075);
  const sm = new Matrix4().makeRotationFromEuler(new Euler(0.2, 0.16, 0, 'YXZ')).setPosition(-0.0, top + 0.022, dash - 0.045);
  const frame = new Bodywork(); frame.add(cast(scr, [-0.15, -0.1, -0.02], [0.15, 0.1, 0.02], 0.0065), () => GLOSS, STILL);
  b.put(pack(frame, FLAT, false), sm, GLOSS, 1);
  // 空调面板：旋钮
  for (const e of [-1, 0, 1]) {
    const c: P3 = [e * 0.085, top - 0.2, dash - 0.04];
    b.put(new CylinderGeometry(0.019, 0.021, 0.024, 26).rotateX(-Math.PI / 2 - 0.18), c as [number, number, number], PLASTIC, 1.1);
    b.put(new TorusGeometry(0.0196, 0.0024, 8, 28).rotateX(-0.18), [c[0], c[1] - 0.0022, c[2] - 0.0118], METAL, 1);
  }
  for (let i = 0; i < 5; i++) b.add(cast(brick([-0.09 + i * 0.045, top - 0.158, dash - 0.032], [0.0175, 0.0062, 0.008], 0.004), [-0.115 + i * 0.045, top - 0.17, dash - 0.045], [-0.065 + i * 0.045, top - 0.146, dash - 0.02], 0.005), () => [i === 2 ? RED : PLASTIC, i === 2 ? 0.8 : 1.6], STILL);

  // ── 中央扶手与换挡杆 ──
  const cy = hip.y + 0.06;
  const consoleZ0 = hip.z - 0.42; const consoleZ1 = dash + 0.04;
  const tunnel = mass([
    [brick([0, cy - 0.1, (consoleZ0 + consoleZ1) / 2], [0.105, 0.12, (consoleZ1 - consoleZ0) / 2], 0.03), 0], [brick([0, cy + 0.045, consoleZ0 + 0.17], [0.094, 0.045, 0.17], 0.034), 0.03],
    [brick([0, (cy + top - 0.24) / 2, consoleZ1 - 0.04], [0.118, Math.max(0.05, (top - 0.24 - cy) / 2 + 0.05), 0.07], 0.03, 0, -0.3), 0.06],
  ]);
  const cups = [consoleZ0 + 0.44, consoleZ0 + 0.53];
  const shifter = consoleZ0 + 0.66;
  b.add(cast((x, y, z) => { let d = tunnel(x, y, z); for (const c of cups) d = carve(d, rod([0.045 * (c === cups[0] ? 1 : -1), cy + 0.06, c], [0.045 * (c === cups[0] ? 1 : -1), cy - 0.05, c], 0.036, 0.034)(x, y, z), 0.008); return d; }, [-0.14, cy - 0.24, consoleZ0 - 0.02], [0.14, Math.max(cy + 0.12, top - 0.18), consoleZ1 + 0.06], 0.0165),
    (_x, y, z) => (z < consoleZ0 + 0.35 && y > cy ? [SEAT, 1] : [PLASTIC, 1.35]), STILL);
  const boot = mass([[rod([0, cy, shifter], [0, cy + 0.07, shifter - 0.012], 0.04, 0.014), 0], [rod([0, cy + 0.06, shifter - 0.01], [0, cy + 0.115, shifter - 0.024], 0.0085, 0.0085), 0.01]]);
  b.add(cast(boot, [-0.06, cy - 0.02, shifter - 0.07], [0.06, cy + 0.13, shifter + 0.06], 0.0085), (_x, y) => (y > cy + 0.07 ? [METAL, 1] : [LOW, 0.75]), STILL);
  b.add(cast(mass([[egg([0, cy + 0.135, shifter - 0.03], [0.021, 0.03, 0.025], -0.2), 0], [brick([0, cy + 0.15, shifter - 0.036], [0.017, 0.012, 0.022], 0.01), 0.01]]), [-0.035, cy + 0.09, shifter - 0.075], [0.035, cy + 0.18, shifter + 0.01], 0.007), (_x, y) => (y > cy + 0.158 ? [METAL, 0.9] : [PAD, 1]), STILL);

  // ── 车门 ──
  const doorX = Math.abs(sh.body(1)(eye.z, 0.8)[0]) - 0.075;
  const dz = eye.z + 0.1; const by = sh.belt;
  const door = mass([
    [brick([doorX + 0.02, by - 0.24, dz], [0.036, 0.215, 0.58], 0.03), 0], [rod([doorX - 0.002, by - 0.038, dz - 0.56], [doorX - 0.002, by - 0.038, dz + 0.56], 0.036, 0.036), 0.04],
    [brick([doorX - 0.03, by - 0.215, dz - 0.05], [0.042, 0.026, 0.25], 0.022, 0, 0.06), 0.035],
  ]);
  const pocket = brick([doorX - 0.03, by - 0.36, dz + 0.05], [0.03, 0.045, 0.4], 0.025);
  b.add(cast((x, y, z) => carve(door(x, y, z), pocket(x, y, z), 0.02), [doorX - 0.1, by - 0.48, dz - 0.61], [doorX + 0.07, by + 0.02, dz + 0.61], 0.02), (_x, y) => (y > by - 0.1 ? [PAD, 1] : y < by - 0.29 ? [PLASTIC, 1.4] : [LOW, 1]), STILL);
  b.add(cast((x, y, z) => carve(door(x, y, z), pocket(x, y, z), 0.02), [doorX - 0.1, by - 0.48, dz - 0.61], [doorX + 0.07, by + 0.02, dz + 0.61], 0.02), (_x, y) => (y > by - 0.1 ? [PAD, 1] : y < by - 0.29 ? [PLASTIC, 1.4] : [LOW, 1]), STILL, true);
  for (const k of [1, -1]) {
    const f: Sdf = (x, y, z) => door(Math.abs(x), y, z);
    const ray = (y: number, z: number): [P3, P3] => [[k * (doorX - 0.3), y, z], [k * (doorX + 0.1), y, z]];
    b.ribbon(f, [ray(by - 0.098, dz - 0.54), ray(by - 0.098, dz + 0.54)], 0.012, 0.0035, METAL, 0.85, STILL, 0.05);
    b.ribbon(f, [ray(by - 0.112, dz - 0.54), ray(by - 0.112, dz + 0.54)], 0.0026, 0.0012, THREAD, 1, STILL, 0.05);
    // 门把手、车窗按键
    b.add(cast(rod([doorX - 0.034, by - 0.135, dz + 0.27], [doorX - 0.036, by - 0.14, dz + 0.16], 0.0085, 0.007, 1, 1), [doorX - 0.06, by - 0.16, dz + 0.13], [doorX - 0.015, by - 0.11, dz + 0.3], 0.007), () => METAL, STILL, k < 0);
    for (let i = 0; i < 3; i++) b.add(cast(brick([doorX - 0.04, by - 0.182, dz + 0.02 + i * 0.045], [0.013, 0.007, 0.014], 0.005), [doorX - 0.06, by - 0.2, dz - 0.002 + i * 0.045], [doorX - 0.02, by - 0.165, dz + 0.042 + i * 0.045], 0.0065), () => [PLASTIC, 1.8], STILL, k < 0);
  }

  // ── 座椅 ──
  const rec = -0.32;
  const seat = (hw: number): { f: Sdf; back: (y: number, z: number) => [number, number] } => {
    const c = Math.cos(rec); const s = Math.sin(rec);
    const back = (y: number, z: number): [number, number] => [hip.y + y * c - z * s, hip.z + y * s + z * c];
    const [y1, z1] = back(0.29, -0.175); const [y2, z2] = back(0.7, -0.185); const [y3, z3] = back(0.6, -0.185);
    const parts: [Sdf, number][] = [[brick([0, hip.y - 0.155, hip.z + 0.16], [hw, 0.062, 0.29], 0.05, 0, 0.12), 0], [brick([0, y1, z1], [hw, 0.32, 0.058], 0.05, 0, rec), 0.05], [brick([0, y2, z2], [Math.min(hw, 0.13), 0.085, 0.045], 0.038, 0, rec), 0.012]];
    for (const k of [1, -1]) {
      const [a1, a2] = back(0.08, -0.1); const [c1, c2] = back(0.48, -0.115);
      parts.push([rod([k * (hw - 0.035), a1, a2], [k * (hw - 0.045), c1, c2], 0.052, 0.038), 0.05], [rod([k * (hw - 0.03), hip.y - 0.1, hip.z + 0.02], [k * (hw - 0.03), hip.y - 0.075, hip.z + 0.4], 0.05, 0.042), 0.05], [rod([k * 0.05, y2, z2], [k * 0.05, y3, z3], 0.008, 0.008), 0.004]);
    }
    return { f: mass(parts), back };
  };
  const one = seat(0.235);
  const [ty] = one.back(0.82, -0.2); const [, tz] = one.back(0.82, -0.27);
  const chair = cast(one.f, [-0.27, hip.y - 0.25, tz - 0.05], [0.27, ty + 0.02, hip.z + 0.5], 0.0215);
  const paintSeat = (x: number, _y: number, _z: number, _nx: number, _ny: number, nz: number): readonly [S, number] => (Math.abs(x) < 0.135 && nz > -0.3 ? [INSERT, 1] : [SEAT, 1]);
  const put = (x: number) => {
    const m = { ...chair, pos: chair.pos.map((v, i) => (i % 3 ? v : v + x)) };
    b.add(m, (X, Y, Z, a, c, d) => paintSeat(X - x, Y, Z, a, c, d), STILL);
    const f: Sdf = (X, Y, Z) => one.f(X - x, Y, Z);
    for (const e of [-1, 1]) {
      const at = (y: number): [P3, P3] => { const [a1, a2] = one.back(y, 0.3); const [c1, c2] = one.back(y, -0.2); return [[x + e * 0.135, a1, a2], [x + e * 0.135, c1, c2]]; };
      b.ribbon(f, [at(0.02), at(0.3), at(0.56)], 0.005, 0.0016, THREAD, 1, STILL, 0.05);
      const down = (z: number): [P3, P3] => [[x + e * 0.135, hip.y + 0.15, hip.z + z], [x + e * 0.135, hip.y - 0.3, hip.z + z]];
      b.ribbon(f, [down(0.0), down(0.42)], 0.005, 0.0016, THREAD, 1, STILL, 0.05);
    }
  };
  put(ex); put(-ex);
  // 后排或后隔板
  const rear = hip.z - 1.0;
  if (rear - 0.35 > sh.c - 0.25 && !t.sport) {
    const bench = seat(Math.min(0.62, wide - 0.14));
    const [y0] = bench.back(0.64, -0.2); const z0 = bench.back(0.64, -0.27)[1];
    const m = cast((x, y, z) => blend(bench.f(x, y, z), 9, 0.01), [-wide, hip.y - 0.25, z0 - 0.06], [wide, y0 + 0.12, hip.z + 0.5], 0.034);
    b.add({ ...m, pos: m.pos.map((v, i) => (i % 3 === 2 ? v - 1.0 : v)) }, () => [SEAT, 0.95], STILL);
    const zz = z0 - 1.0;
    sheet(b, slab((u, v) => [lerp(-wide, wide, u), sh.belt - (sh.c < zz - 0.6 ? 0.32 : 0.03), lerp(zz + 0.08, Math.max(sh.d, sh.c - 0.3), v)], 6, 3), [0, 9, zz], CARPET, 1.3);
  } else {
    const zz = Math.max(sh.c - 0.02, hip.z - 0.62);
    sheet(b, slab((u, v) => [lerp(-wide - 0.03, wide + 0.03, u), lerp(sh.floor, sh.belt - 0.02, v), zz - v * 0.08], 6, 4), mid, CARPET, 1.2);
    sheet(b, slab((u, v) => [lerp(-wide - 0.03, wide + 0.03, u), sh.belt - 0.02, lerp(zz - 0.08, sh.d, v)], 6, 3), [0, 9, zz], CARPET, 1.2);
  }

  // ── 遮阳板、车内后视镜 ──
  for (const k of [1, -1]) {
    const v = sh.roof(0.97, k * 0.5);
    b.add(cast(brick([v[0], v[1] - 0.052, v[2] - 0.075], [0.165, 0.011, 0.072], 0.01, 0, -0.1), [v[0] - 0.19, v[1] - 0.09, v[2] - 0.17], [v[0] + 0.19, v[1] - 0.02, v[2] + 0.02], 0.011), () => [ROOF, 0.9], STILL);
  }
  const mirror = mirrorSpot(sh, eye);
  const stem = mirrorRoot(sh, mirror);
  const cap = new Bodywork();
  cap.add(cast(mass([[brick([0, 0, 0], [0.128, 0.036, 0.012], 0.012), 0], [egg([0, 0, 0.014], [0.1, 0.024, 0.02]), 0.02]]), [-0.145, -0.05, -0.022], [0.145, 0.05, 0.045], 0.0085), () => PLASTIC, STILL);
  b.put(pack(cap, FLAT, false), new Matrix4().makeRotationY(mirrorYaw(mirror, eye)).setPosition(mirror), PLASTIC);
  b.add(cast(rod([mirror.x, mirror.y + 0.01, mirror.z + 0.015], [stem.x, stem.y, stem.z], 0.0085, 0.013), [-0.05, Math.min(mirror.y, stem.y) - 0.04, Math.min(mirror.z, stem.z) - 0.04], [0.05, Math.max(mirror.y, stem.y) + 0.03, Math.max(mirror.z, stem.z) + 0.05], 0.0085), () => PLASTIC, STILL);

  // ── 外后视镜 ──
  for (const k of [1, -1]) {
    const m = doorMirror(sh, 1); const h = sh.top > 1.6 ? 0.1 : 0.066;
    const face = m.z - 0.012;
    const shape = mass([[egg([m.x, m.y, m.z + 0.02], [0.126, h + 0.022, 0.072]), 0], [rod([m.x - 0.2, m.y - h * 0.8, m.z + 0.03], [m.x - 0.04, m.y - h * 0.45, m.z + 0.035], 0.02, 0.022), 0.03]]);
    b.add(cast((x, y, z) => Math.max(shape(x, y, z), face - z), [m.x - 0.24, m.y - h - 0.05, m.z - 0.04], [m.x + 0.14, m.y + h + 0.03, m.z + 0.11], 0.014), () => [PLASTIC, 1.1], STILL, k < 0);
  }
  if (police) {
    // 车载电台：话筒和弹簧线
    b.add(cast(brick([-0.115, top - 0.26, dash - 0.05], [0.028, 0.042, 0.016], 0.012), [-0.16, top - 0.32, dash - 0.08], [-0.07, top - 0.2, dash - 0.02], 0.0075), () => [PLASTIC, 1.4], STILL);
    for (let i = 0; i < 26; i++) b.put(new TorusGeometry(0.008, 0.0022, 6, 12).rotateX(Math.PI / 2 + 0.2), [-0.115 + Math.sin(i * 0.12) * 0.03, top - 0.305 - i * 0.0062, dash - 0.05 + Math.sin(i * 0.1) * 0.02], PLASTIC, 1.2);
  }
  return b;
}
const FLAT = Object.fromEntries(Object.values(S).filter((v) => typeof v === 'number').map((v) => [v, [1, 1, 1]])) as unknown as Record<number, RGB>;
const mirrorYaw = (at: Vector3, eye: Vector3) => Math.atan2(eye.x - at.x, -(eye.z - at.z)) * -0.5;
function mirrorSpot(sh: Shell, eye: Vector3) {
  const f = sh.screen(1);
  let v = 1;
  while (v > 0.3 && f(0, v)[2] < eye.z + 0.36) v -= 0.01;
  const p = f(0, v);
  return new Vector3(-0.02, Math.min(p[1] - 0.058, sh.top - 0.09, eye.y + 0.2), p[2] - 0.045);
}
function mirrorRoot(sh: Shell, m: Vector3) { const f = sh.screen(1); let v = 1; while (v > 0.3 && f(0, v)[2] < m.z + 0.03) v -= 0.01; const p = f(0, v); return new Vector3(0, p[1] - 0.004, p[2] - 0.004); }
function doorMirror(sh: Shell, sx: 1 | -1) { const m = sh.side(1)(0.93, 0.12); return new Vector3(sx * (m[0] + 0.17), m[1] + (sh.top > 1.6 ? 0.12 : 0.075), m[2] - 0.05); }

/** 方向盘，中心在原点，朝向驾驶员的一面为 −Z */
function steeringWheel(t: Trim, R: number) {
  const b = new Bodywork();
  const rim: Sdf = (x, y, z) => {
    let d = Math.hypot(x, y) - R;
    if (t.sport) d = -blend(-d, y + R - 0.032, 0.05);
    const a = Math.atan2(Math.abs(x), y);
    // 十点、两点处加粗，拇指处有凸起
    const fat = 0.0145 + 0.0032 * Math.exp(-(((a - 1.15) / 0.34) ** 2));
    return Math.hypot(d, z * 0.92) - fat;
  };
  b.add(cast(rim, [-R - 0.03, -R - 0.03, -0.026], [R + 0.03, R + 0.03, 0.026], 0.0068), (x, y) => { const a = Math.atan2(Math.abs(x), y); return a > 0.75 && a < 1.75 ? [PAD, 1.25] : [PAD, 0.95]; }, STILL);
  const spokes: [Sdf, number][] = [[brick([0, -0.004, -0.006], [0.064, 0.05, 0.022], 0.028), 0]];
  for (const k of [1, -1]) spokes.push([brick([k * 0.105, 0.008, 0.004], [0.072, 0.019, 0.008], 0.008), 0.026], [rod([k * 0.022, -0.04, 0.002], [k * 0.034, -R + 0.03, 0.004], 0.0135, 0.0115, 1, 0.7), 0.02]);
  const hub = mass(spokes);
  b.add(cast(hub, [-R + 0.004, -R + 0.01, -0.036], [R - 0.004, 0.06, 0.026], 0.0075), (x, y) => (Math.hypot(x / 0.07, (y + 0.004) / 0.056) < 1 ? [PAD, 1.1] : [PLASTIC, 1.25]), STILL);
  const at = (x: number, y: number): [P3, P3] => [[x, y, -0.2], [x, y, 0.1]];
  for (const k of [1, -1]) {
    b.ribbon(hub, [at(k * 0.079, 0.0245), at(k * 0.15, 0.021)], 0.0035, 0.0012, METAL, 1, STILL, 0.02);
    b.ribbon(hub, [at(k * 0.079, -0.0095), at(k * 0.15, -0.004)], 0.0035, 0.0012, METAL, 1, STILL, 0.02);
    // 按键与拨轮
    for (const [x, y, w] of [[0.097, 0.015, 0.0075], [0.118, 0.015, 0.0075], [0.097, 0.0005, 0.0075], [0.118, 0.0015, 0.0075]] as const) b.add(cast(brick([k * x, y, -0.006], [w, 0.0048, 0.0045], 0.003), [k * x - 0.012, y - 0.009, -0.014], [k * x + 0.012, y + 0.009, 0.002], 0.0045), () => [PLASTIC, 2.4], STILL);
    b.put(new CylinderGeometry(0.0062, 0.0062, 0.0075, 16).rotateZ(Math.PI / 2), [k * 0.139, 0.0085, -0.006], METAL, 0.8);
    // 换挡拨片
    b.add(cast(brick([k * 0.122, 0.038, 0.03], [0.03, 0.03, 0.0028], 0.0026, k * 0.12), [k * 0.122 - 0.04, 0.0, 0.018], [k * 0.122 + 0.04, 0.075, 0.042], 0.006), () => [METAL, t.sport ? 0.9 : 0.6], STILL);
  }
  // 车标：一圈金属和一只飞鸟
  b.put(new TorusGeometry(0.0165, 0.0017, 8, 36), [0, 0.004, -0.0292], METAL, 1.1);
  for (const k of [1, -1]) b.add(cast(mass([[rod([0, -0.0045, -0.029], [k * 0.0115, 0.0052, -0.029], 0.0022, 0.0009), 0], [rod([0, -0.004, -0.029], [0, 0.003, -0.029], 0.002, 0.001), 0.002]]), [-0.015, -0.012, -0.034], [0.015, 0.012, -0.024], 0.0022), () => METAL, STILL);
  // 缝线沿内圈
  const T: P3[][] = [];
  for (let i = 0; i <= 96; i++) { const a = (i / 96) * Math.PI * 2; const r = R - 0.0135; if (t.sport && Math.cos(a) < -0.72) { T.push([]); continue; } T.push([[Math.sin(a) * r, Math.cos(a) * r, -0.0068], [Math.sin(a) * (r - 0.002), Math.cos(a) * (r - 0.002), -0.0045]]); }
  for (let i = 0; i < 96; i++) if (T[i].length && T[i + 1].length && i % 2 === 0) sheet(b, [T[i], T[i + 1]], [0, 0, -1], THREAD, 1);
  return b;
}

/** 仪表：整块屏幕自己画，数字、刻度、指针都随车况变化 */
class Dials {
  readonly canvas = document.createElement('canvas');
  readonly texture: CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private back: HTMLCanvasElement | null = null;
  private readonly max: number;
  constructor(readonly spec: VehicleSpec, readonly style: Trim['dial'], readonly w = 640, readonly h = 256) {
    this.canvas.width = w; this.canvas.height = h;
    this.g = this.canvas.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.max = Math.ceil((spec.topSpeed * 1.04) / 40) * 40;
  }
  private font(px: number, w = 600) { return `${w} ${px}px "Barlow Condensed","Arial Narrow",sans-serif`; }
  private face(g: CanvasRenderingContext2D, x: number, y: number, r: number, n: number, sub: number, label: (i: number) => string, red: number) {
    const A = (q: number) => Math.PI * (0.75 + 1.5 * q);
    const rim = g.createRadialGradient(x, y, r * 0.5, x, y, r);
    rim.addColorStop(0, '#0c0e10'); rim.addColorStop(0.86, '#15181b'); rim.addColorStop(1, '#2b3035');
    g.fillStyle = rim; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.lineWidth = r * 0.03; g.strokeStyle = '#8f979d'; g.beginPath(); g.arc(x, y, r * 0.985, 0, Math.PI * 2); g.stroke();
    if (red < 1) { g.lineWidth = r * 0.06; g.strokeStyle = '#d8301e'; g.beginPath(); g.arc(x, y, r * 0.9, A(red), A(1)); g.stroke(); }
    g.lineCap = 'butt';
    for (let i = 0; i <= n * sub; i++) {
      const q = i / (n * sub); const big = i % sub === 0; const c = Math.cos(A(q)); const s = Math.sin(A(q));
      g.strokeStyle = q >= red ? '#ff5a44' : big ? '#f2f1ea' : '#8b9196'; g.lineWidth = big ? r * 0.032 : r * 0.014;
      g.beginPath(); g.moveTo(x + c * r * (big ? 0.77 : 0.84), y + s * r * (big ? 0.77 : 0.84)); g.lineTo(x + c * r * 0.93, y + s * r * 0.93); g.stroke();
      if (!big) continue;
      g.fillStyle = q >= red ? '#ff7a66' : '#f2f1ea'; g.font = this.font(r * 0.25); g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(label(i / sub), x + c * r * 0.58, y + s * r * 0.58);
    }
  }
  private get layout() {
    const { w, h } = this;
    return this.style === 'sport' ? { tach: [w / 2, h * 0.5, h * 0.48] as const, speed: null } : { tach: [w * 0.81, h * 0.5, h * 0.455] as const, speed: [w * 0.19, h * 0.5, h * 0.455] as const };
  }
  private paintBack() {
    const c = document.createElement('canvas'); c.width = this.w; c.height = this.h;
    const g = c.getContext('2d')!;
    g.fillStyle = '#07090a'; g.fillRect(0, 0, this.w, this.h);
    const { tach, speed } = this.layout;
    this.face(g, ...tach, 8, 5, (i) => String(i), 0.84);
    if (speed) { const n = this.max / (this.max > 160 ? 40 : 20); this.face(g, ...speed, n, 4, (i) => String((i * this.max) / n), 2); }
    return c;
  }
  private needle(x: number, y: number, r: number, q: number) {
    const { g } = this;
    const a = Math.PI * (0.75 + 1.5 * clamp01(q));
    g.save(); g.translate(x, y); g.rotate(a);
    g.shadowColor = 'rgba(255,60,30,.7)'; g.shadowBlur = 9;
    g.fillStyle = '#ff4128'; g.beginPath(); g.moveTo(-r * 0.16, -r * 0.03); g.lineTo(r * 0.86, -r * 0.011); g.lineTo(r * 0.86, r * 0.011); g.lineTo(-r * 0.16, r * 0.03); g.fill();
    g.shadowBlur = 0; g.fillStyle = '#23272b'; g.beginPath(); g.arc(0, 0, r * 0.11, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  draw(car: VehiclePhysics, turn: number) {
    const { g, w, h } = this;
    this.back ??= this.paintBack();
    g.drawImage(this.back, 0, 0);
    const kmh = Math.abs(car.kmh); const { tach, speed } = this.layout;
    const mid = w / 2;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const gear = car.speed < -0.5 ? 'R' : String(Math.max(1, car.gear));
    if (!speed) {
      this.needle(...tach, car.rpm);
      g.fillStyle = '#0b0d0f'; g.beginPath(); g.arc(tach[0], tach[1], tach[2] * 0.4, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.font = this.font(h * 0.25, 700); g.fillText(String(Math.round(kmh)), tach[0], tach[1] - h * 0.02);
      g.fillStyle = '#a9b0b5'; g.font = this.font(h * 0.075); g.fillText('km/h', tach[0], tach[1] + h * 0.115);
      // 两侧：挡位与发动机状况
      g.fillStyle = '#fff'; g.font = this.font(h * 0.46, 700); g.fillText(gear, w * 0.13, h * 0.47);
      this.bar(w * 0.8, h * 0.3, w * 0.15, 0.78, 'FUEL'); this.bar(w * 0.8, h * 0.62, w * 0.15, car.flats ? 0.15 : 0.62, 'TIRES');
    } else {
      this.needle(...speed, kmh / this.max); this.needle(...tach, car.rpm);
      g.fillStyle = '#fff'; g.font = this.font(h * 0.34, 700); g.fillText(String(Math.round(kmh)), mid, h * 0.36);
      g.fillStyle = '#a9b0b5'; g.font = this.font(h * 0.08); g.fillText('km/h', mid, h * 0.545);
      g.fillStyle = '#fff'; g.font = this.font(h * 0.17, 700); g.fillText(gear, mid, h * 0.73);
    }
    // 转向灯、手刹、爆胎
    const on = Math.floor(performance.now() / 380) % 2 === 0;
    const tri = (x: number, k: number) => { g.fillStyle = on && turn * k > 0.35 ? '#5fe07f' : '#23292d'; g.beginPath(); g.moveTo(x - k * h * 0.07, h * 0.1); g.lineTo(x + k * h * 0.015, h * 0.035); g.lineTo(x + k * h * 0.015, h * 0.165); g.fill(); };
    if (speed) { tri(mid - w * 0.09, 1); tri(mid + w * 0.09, -1); }
    const lamp = (x: number, lit: boolean, c: string, s: string) => { g.fillStyle = lit ? c : '#23292d'; g.font = this.font(h * 0.085, 700); g.fillText(s, x, h * 0.92); };
    if (speed) { lamp(mid - w * 0.045, car.handbrake, '#ff4b36', 'P'); lamp(mid + w * 0.045, car.flats > 0, '#ffb02e', '!'); }
    this.texture.needsUpdate = true;
  }
  private bar(x: number, y: number, len: number, k: number, name: string) {
    const { g, h } = this;
    g.textAlign = 'left'; g.fillStyle = '#a9b0b5'; g.font = `500 ${h * 0.085}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`; g.fillText(name, x, y);
    g.fillStyle = '#23292d'; g.fillRect(x, y + h * 0.075, len, h * 0.045);
    g.fillStyle = k < 0.25 ? '#ff4b36' : '#e8e7e0'; g.fillRect(x, y + h * 0.075, len * k, h * 0.045);
    g.textAlign = 'center';
  }
}

/** 前风挡：天光反射、仪表台倒影、迎光时的灰尘；下雨时有水珠和雨刮扫过的痕迹 */
const wipe = { value: 0 };
const aspect = { value: 2.3 };
const crack = { value: 0 };
/** 雨刮：支点在下沿的横向位置、长度（以玻璃高度为单位） */
const WIPE = [{ x: 0.2, r: 0.98 }, { x: 0.6, r: 0.98 }];
const glass = new ShaderMaterial({
  transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, side: FrontSide,
  uniforms: { ...airUniforms(), uWipe: wipe, uAsp: aspect, uCrack: crack },
  vertexShader: /* glsl */ `varying vec3 vN, vW; varying vec2 vQ; void main() { vQ = uv; vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */ `
    uniform vec3 airSun, airBeam, airSky; uniform vec4 airK, airT; uniform float uWipe, uAsp, uCrack;
    ${CRACK}
    varying vec3 vN, vW; varying vec2 vQ;
    float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
    float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    // 一层水珠：每格一颗，按自己的节奏出现、长大、被刮掉；返回法线偏移与覆盖
    vec3 beads(vec2 p, float scale, float dens, float since) {
      vec2 g = p * scale, i = floor(g), f = fract(g) - 0.5;
      float a = h(i), b = h(i + 3.7), c = h(i + 9.1);
      float t = airT.x * (0.25 + 0.5 * b) + a * 9.0;
      float on = step(1.0 - dens, h(i + floor(t) * 1.37)) * step(c * 1.1, since);
      vec2 o = f - vec2(a - 0.5, b - 0.5) * 0.55;
      o.y *= 0.82;
      float r = (0.1 + 0.2 * c) * smoothstep(0.0, 0.2, fract(t)) * smoothstep(1.0, 0.75, fract(t));
      float d = length(o) / max(r, 1e-3);
      return vec3(o / max(r, 1e-3), smoothstep(1.0, 0.8, d) * on);
    }
    void main() {
      vec3 v = normalize(vW - cameraPosition), nn = normalize(vN);
      float f = pow(1.0 - abs(dot(v, nn)), 3.0);
      // 仪表台映在玻璃下半部
      float dash = smoothstep(0.75, 0.0, vQ.y) * (0.6 + 0.4 * n(vec2(vQ.x * 7.0, vQ.y * 3.0)));
      float into = pow(max(dot(v, airSun), 0.0), 10.0) * min(airBeam.g, 1.0) * (1.0 - airK.z);
      float dust = n(vQ * vec2(60.0, 34.0)) * 0.5 + n(vQ * vec2(210.0, 120.0)) * 0.5;
      vec3 c = vec3(0.62, 0.72, 0.8) * airSky * f * 0.1 + vec3(0.5, 0.42, 0.34) * airSky * dash * (0.012 + f * 0.07) + vec3(1.0, 0.82, 0.58) * into * (0.05 + dust * 0.16);
      float al = 0.0;
      if (airK.y > 0.02) {
        // 离上次被雨刮扫过有多久（0..1）
        vec2 q = vec2(vQ.x * uAsp, vQ.y);
        float since = 1.0;
        ${WIPE.map((w) => `{
          vec2 o = q - vec2(${w.x.toFixed(3)} * uAsp, -0.05);
          float r = length(o), at = atan(o.y, o.x) / 3.14159;
          if (r < ${w.r.toFixed(2)} && r > 0.16 && at > 0.0 && at < 0.94) { float a1 = uWipe - at, a2 = uWipe - 2.0 + at; since = min(since, a2 > 0.0 ? a2 : a1 > 0.0 ? a1 : uWipe + at); }
        }`).join('\n        ')}
        since = clamp(since * 0.9, 0.0, 1.0);
        vec3 b1 = beads(q, 26.0, 0.55 * airK.y + 0.15, since), b2 = beads(q + 1.7, 52.0, 0.7 * airK.y, since);
        vec3 d = b1.z > b2.z ? b1 : b2;
        // 水珠像小透镜：上暗下亮，边缘有一圈暗边
        float rim = smoothstep(0.4, 1.0, length(d.xy));
        vec3 sky = vec3(0.6, 0.68, 0.74) * airSky + vec3(0.9, 0.75, 0.5) * airT.z * 0.12;
        c = mix(c, sky * mix(0.95, 0.12, smoothstep(-0.7, 0.7, d.y)) * (1.0 - 0.6 * rim), d.z * 0.62);
        al = d.z * 0.55;
        // 水膜：没刮到的地方略微发雾
        float film = since * airK.y * (0.05 + 0.06 * n(q * vec2(22.0, 5.0) + vec2(0.0, airT.x * 1.4)));
        c += sky * film; al = max(al, film);
      }
      if (uCrack > 0.12) {
        // 裂纹：迎着光的断面发白
        vec2 q = vec2(vQ.x * uAsp, vQ.y);
        float k = crackAt((q - vec2(0.62 * uAsp, 0.58)) * 0.62, uCrack * 1.15);
        if (uCrack > 0.5) k = max(k, crackAt((q - vec2(0.2 * uAsp, 0.34)) * 0.62, (uCrack - 0.4) * 1.2));
        c = mix(c, vec3(0.7, 0.76, 0.8) * (airSky + airBeam * 0.25 + airT.z * 0.12), k * 0.7);
        al = max(al, k * 0.6);
      }
      gl_FragColor = vec4(c, al);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
function glassGeometry(f: Surface, to: P3, u: [number, number], v: [number, number]) {
  const nu = 12; const nv = 8;
  const b = new Bodywork();
  sheet(b, slab((p, q) => f(lerp(u[0], u[1], p), lerp(v[0], v[1], q)), nu, nv), to, S.eye);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(b.nor), 3));
  const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { uv[(j * (nu + 1) + i) * 2] = i / nu; uv[(j * (nu + 1) + i) * 2 + 1] = j / nv; }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(b.idx);
  return g;
}

const rubber = new MeshStandardMaterial({ color: 0x17191b, roughness: 0.7 });
const colors = (t: Trim): Record<number, RGB> => ({
  ...FLAT, [PAD]: rgb(t.pad), [LOW]: rgb(t.low), [PLASTIC]: rgb(0x474b50), [METAL]: rgb(t.accent), [GLOSS]: rgb(0x0a0b0d), [SEAT]: rgb(t.seat), [INSERT]: rgb(t.insert), [ROOF]: rgb(t.roof), [THREAD]: rgb(t.thread), [CARPET]: rgb(0x46484b), [RED]: rgb(0xc22a1c),
});
/** 合成几何并换成内饰的材质种类 */
function finish(b: Bodywork, t: Trim) {
  const g = pack(b, colors(t), false);
  const kind = g.getAttribute('kind') as BufferAttribute;
  for (let i = 0; i < kind.count; i++) kind.setX(i, KINDS[b.slot[i] as S] ?? 2);
  return g;
}
interface Baked { body: BufferGeometry; wheel: BufferGeometry; glass: BufferGeometry; material: MeshStandardMaterial }
export { cabinMaterial, colors as trimColors, Dials, finish, lit, pane2, steeringWheel, TRIMS };
const baked = new Map<string, Baked>();

/** 一面镜子的镜面 */
function pane2(w: number, h: number, u0: number, u1: number, v0: number, v1: number, r = 0.35) {
  const n = 28; const pos: number[] = [0, 0, 0]; const uv: number[] = [(u0 + u1) / 2, (v0 + v1) / 2]; const idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2; const e = r; const x = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** e; const y = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** e;
    pos.push((x * w) / 2, (y * h) / 2, 0); uv.push(lerp(u0, u1, (x + 1) / 2), lerp(v0, v1, (y + 1) / 2));
    if (i) idx.push(0, i + 1, i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(pos.map((_, i) => (i % 3 === 2 ? -1 : 0))), 3));
  g.setIndex(idx);
  return g;
}
/** 所有镜子共用一张后视画面 */
export const mirrorGlass = new MeshBasicMaterial({ color: new Color(0.84, 0.88, 0.9) });
/** 车里屏幕要用到的外部信息 */
export const dashInfo: { map: HTMLCanvasElement | null; place: string; clock: string } = { map: null, place: '', clock: '' };

const X = new Vector3(1, 0, 0);
const driver = () => { const f = new Figure(PLAYER); f.dress('wheel'); f.detail(true); f.firstPerson(true); f.root.traverse((o) => { o.frustumCulled = false; }); return f; };
const v3 = () => new Vector3();

/** 车里的一切：内饰、方向盘、仪表、导航、镜子和开车的人 */
export class Cockpit {
  readonly group = new Group();
  /** 风挡裂到什么程度 0..1 */
  set crack(v: number) { crack.value = v; }
  private readonly plan: Plan;
  private readonly spin = new Group();
  private readonly dials: Dials;
  private readonly nav: { map: MiniMap; canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; tex: CanvasTexture } | null = null;
  private readonly man = driver();
  private readonly anim = new Animator();
  private readonly seat: Seat;
  private readonly column = new Quaternion();
  private turn = 0;
  private lean = 0;
  private nod = 0;
  private tick = 0;

  constructor(readonly spec: VehicleSpec, shell: Shell, readonly eye: Vector3) {
    const t = trimOf(spec);
    const p = (this.plan = planOf(shell, eye, !!t.sport));
    const key = `${spec.shape ?? spec.id}|${spec.livery ?? ''}`;
    let k = baked.get(key);
    if (!k) {
      const mid: P3 = [0, (shell.top + shell.belt) / 2, eye.z];
      baked.set(key, (k = {
        body: finish(interior(shell, p, t, spec.livery === 'police' || spec.livery === 'swat'), t), wheel: finish(steeringWheel(t, p.radius), t),
        glass: glassGeometry(shell.screen(1), mid, [-0.94, 0.94], [0.03, 0.96]), material: cabinMaterial(shell.belt, shell.floor),
      }));
    }
    const mesh = (g: BufferGeometry, m = k!.material) => { const o = new Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };
    this.group.add(mesh(k.body));
    const screen = new Mesh(k.glass, glass); screen.renderOrder = 8; this.group.add(screen);
    this.wipers(shell.screen(1));
    const wheel = new Group();
    wheel.position.copy(p.wheel); wheel.rotation.x = p.tilt;
    this.column.copy(wheel.quaternion.setFromAxisAngle(X, p.tilt));
    this.spin.add(mesh(k.wheel)); wheel.add(this.spin); this.group.add(wheel);
    // 仪表
    this.dials = new Dials(spec, t.dial);
    const face = new Mesh(new PlaneGeometry(0.29, 0.116).rotateY(Math.PI), lit(this.dials.texture));
    face.position.copy(p.gauge); face.rotation.x = 0.3; face.position.z -= 0.012;
    this.group.add(face);
    // 导航
    if (dashInfo.map) {
      const c = document.createElement('canvas'); c.width = 512; c.height = 304;
      const tex = new CanvasTexture(c); tex.colorSpace = SRGBColorSpace; tex.anisotropy = 4;
      this.nav = { map: new MiniMap(dashInfo.map, 256, 128), canvas: c, g: c.getContext('2d')!, tex };
      const s = new Mesh(new PlaneGeometry(0.252, 0.1495).rotateY(Math.PI), lit(tex));
      s.position.set(0, 0, -0.0089);
      const holder = new Group(); holder.rotation.set(0.2, 0.16, 0, 'YXZ'); holder.position.set(0, p.top + 0.022, p.dash - 0.045); holder.add(s); this.group.add(holder);
    }
    // 镜子
    const m = mirrorSpot(shell, eye);
    const inner = new Mesh(pane2(0.243, 0.061, 0.12, 0.88, 0.1, 0.9), mirrorGlass);
    const yaw = mirrorYaw(m, eye); inner.rotation.y = yaw; inner.position.set(m.x - Math.sin(yaw) * 0.0155, m.y, m.z - Math.cos(yaw) * 0.0155); this.group.add(inner);
    const h = shell.top > 1.6 ? 0.18 : 0.115;
    for (const s of [1, -1] as const) {
      const d = doorMirror(shell, s);
      const g = new Mesh(pane2(0.2, h, s > 0 ? 0.56 : 0, s > 0 ? 1 : 0.44, 0.05, 0.95, 0.5), mirrorGlass);
      g.position.set(d.x, d.y, d.z - 0.0155); this.group.add(g);
    }
    // 人
    const foot = shell.floor + 0.1;
    const fz = Math.min(shell.fire + 0.02, p.hip.z + Math.sqrt(Math.max(0.2, 0.79 ** 2 - (p.hip.y - 0.02 - foot) ** 2)));
    this.seat = {
      hip: p.hip.clone(), recline: -0.24, lean: 0, look: 0, knees: 0.35, elbows: 0.55, toe: [-0.55, -0.5],
      feet: [new Vector3(p.hip.x + 0.15, foot, fz - 0.06), new Vector3(p.hip.x - 0.1, foot, fz)], hands: [{ at: v3(), q: new Quaternion() }, { at: v3(), q: new Quaternion() }],
    };
    this.group.add(this.man.root);
    this.group.visible = false;
  }

  private readonly arms: Mesh[] = [];
  private asp = 2.3;
  private swing = 0;
  /** 两根雨刮臂，贴着玻璃外侧转 */
  private wipers(f: Surface) {
    const at = (u: number, v: number) => new Vector3(...f(lerp(-0.94, 0.94, u), lerp(0.03, 0.96, v)));
    const u = at(1, 0.4).sub(at(0, 0.4)); const v = at(0.5, 1).sub(at(0.5, 0));
    const h = v.length(); this.asp = u.length() / h;
    const ux = u.clone().normalize(); const vx = v.clone().normalize();
    const n = new Vector3().crossVectors(ux, vx).normalize(); if (n.z < 0) n.negate();
    const basis = new Matrix4().makeBasis(ux, vx, new Vector3().crossVectors(ux, vx));
    for (const w of WIPE) {
      const g = new BoxGeometry(w.r * h * 0.84, 0.012, 0.012).translate(w.r * h * 0.58, 0, 0);
      const arm = new Mesh(g, rubber);
      const root = new Group();
      root.quaternion.setFromRotationMatrix(basis);
      root.position.copy(at(0.5, 0)).addScaledVector(u, w.x - 0.5).addScaledVector(v, -0.05).addScaledVector(n, 0.022);
      root.add(arm); this.group.add(root); this.arms.push(arm);
    }
  }
  private rain(dt: number) {
    const k = AIR.k.y;
    aspect.value = this.asp;
    // 雨越大刮得越勤；雨停了扫完最后一下再归位
    if (k > 0.03 || this.swing > 0.01) this.swing += dt * (k > 0.75 ? 2.3 : 1.55);
    if (this.swing >= 2) this.swing = k > 0.03 ? this.swing - 2 : 0;
    const s = this.swing; const e = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * x);
    wipe.value = s < 1 ? e(s) : 1 + e(s - 1);
    const a = Math.PI * 0.94 * (wipe.value < 1 ? wipe.value : 2 - wipe.value) + 0.02;
    for (const m of this.arms) m.rotation.z = a;
  }
  update(car: VehiclePhysics, dt: number) {
    const { plan: p, seat: s } = this;
    this.rain(dt);
    // 方向盘最多转大半圈，手跟着转一段后在盘上滑
    this.turn = damp(this.turn, clamp(car.steer * 3.5, -2.2, 2.2), 16, dt);
    this.spin.rotation.z = -this.turn;
    for (const i of [0, 1] as const) {
      const base = i ? -1.28 : 1.28;
      const a = base + 1.15 * Math.tanh(this.turn / 1.15);
      const h = s.hands[i];
      const sn = Math.sin(a); const cs = Math.cos(a);
      h.at.set(sn * p.radius, cs * p.radius, 0).applyQuaternion(this.column).add(p.wheel);
      _f.set(0, 0.18, 1).applyQuaternion(this.column); _p.set(-sn, -cs, 0.25).applyQuaternion(this.column);
      // 手掌略微从驾驶员一侧包住盘圈
      palmFacing(i ? -1 : 1, _f, _p, h.q);
    }
    // 身体随加速、转弯晃动
    this.lean = damp(this.lean, clamp(car.steer * Math.min(1, Math.abs(car.speed) / 20) * 0.35, -0.12, 0.12), 5, dt);
    this.nod = damp(this.nod, clamp(-car.longAccel * 0.006, -0.05, 0.08), 6, dt);
    s.lean = this.lean * -0.4; s.curl = this.nod;
    // 右脚：油门或刹车
    const brake = car.braking > 0.05;
    s.toe[1] = damp(s.toe[1], brake ? -0.3 : -0.55 + clamp01(car.throttle) * 0.35, 12, dt);
    s.feet[1].x = damp(s.feet[1].x, p.hip.x - (brake ? 0.03 : 0.1), 10, dt);
    this.anim.sit(this.man, s);
    // 仪表每两帧、导航每六帧画一次
    this.tick++;
    if (this.tick % 2 === 0) this.dials.draw(car, this.turn);
    if (this.nav && this.tick % 6 === 1) this.drawNav(car);
  }
  private drawNav(car: VehiclePhysics) {
    const n = this.nav!; const { g } = n;
    n.map.draw(car.pos.x, car.pos.z, Math.atan2(car.fwd.x, car.fwd.z), Math.abs(car.speed), 0.1);
    g.drawImage(n.map.canvas, 0, 0, 512, 256);
    g.fillStyle = '#14181b'; g.fillRect(0, 256, 512, 48);
    g.fillStyle = '#f2f1ea'; g.font = '600 25px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif'; g.textBaseline = 'middle';
    g.textAlign = 'left'; g.fillText(dashInfo.place, 16, 281);
    g.textAlign = 'right'; g.font = '600 30px "Barlow Condensed","Arial Narrow",sans-serif';
    g.fillText(dashInfo.clock, 496, 281);
    n.tex.needsUpdate = true;
  }
  dispose() { this.dials.texture.dispose(); this.nav?.tex.dispose(); this.man.dispose(); }
}
const _f = v3(); const _p = v3();
/** 发光的屏幕 */
const lit = (map: Texture) => { map.minFilter = LinearFilter; map.generateMipmaps = false; return new MeshBasicMaterial({ map, color: new Color(1.15, 1.15, 1.15), fog: false }); };
