import { BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, IcosahedronGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { Geo, rgb, type RGB } from '../core/geo';
import { clamp, clamp01, lerp, makeRng, noise2, pick, range, type Rng, smoothstep } from '../core/math';
import { WORLD_HALF } from './layout';
import type { RoadNetwork } from './network';
import type { Footprints } from './footprints';
import { BASE_SUN as SUN_DIR } from './air';
import type { Terrain } from './terrain';
import { canvas, texture } from './textures';

/** 树、灌木和草：叶片用带透明边的小面片拼成，随风摆动 */

const t = (hex: number, k = 1): RGB => { const c = rgb(hex); return [c[0] * k, c[1] * k, c[2] * k]; };
export type TreeType = 'broad' | 'pine' | 'poplar' | 'bush';

/** 左半：阔叶丛；右半：松枝。只存明暗，颜色由顶点色给出；最右下角留一小块实心给树干 */
function leafTexture(): CanvasTexture {
  const S = 512;
  const [c, ctx] = canvas(S * 2, S);
  ctx.clearRect(0, 0, S * 2, S);
  const r = makeRng(17);
  const leaf = (x: number, y: number, a: number, l: number, v: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = `rgb(${v},${v},${v * 0.92})`;
    ctx.beginPath();
    ctx.moveTo(-l * 0.5, 0);
    ctx.quadraticCurveTo(0, -l * 0.42, l * 0.55, 0);
    ctx.quadraticCurveTo(0, l * 0.42, -l * 0.5, 0);
    ctx.fill();
    ctx.strokeStyle = `rgba(${v * 0.72},${v * 0.72},${v * 0.6},0.9)`;
    ctx.lineWidth = l * 0.05;
    ctx.beginPath(); ctx.moveTo(-l * 0.5, 0); ctx.lineTo(l * 0.5, 0); ctx.stroke();
    ctx.restore();
  };
  for (let i = 0; i < 230; i++) {
    const a = r() * 6.283;
    const d = Math.sqrt(r()) * S * 0.41;
    const k = i / 230;
    leaf(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, a + range(r, -0.9, 0.9), range(r, 46, 78), Math.round(lerp(110, 250, k * 0.7 + r() * 0.3)));
  }
  // 松枝：中间一根枝，两侧针叶
  for (let b = 0; b < 7; b++) {
    const x0 = S + S * 0.5;
    const y0 = S * 0.96 - b * 8;
    const an = (b - 3) * 0.24;
    const len = S * (0.86 - Math.abs(b - 3) * 0.09);
    for (let i = 0; i < 70; i++) {
      const k = i / 70;
      const x = x0 + Math.sin(an) * len * k;
      const y = y0 - Math.cos(an) * len * k;
      const v = Math.round(range(r, 120, 250));
      ctx.strokeStyle = `rgb(${v},${v},${v * 0.9})`;
      ctx.lineWidth = range(r, 3, 5.5);
      for (const s of [1, -1]) {
        const q = an + s * range(r, 0.5, 0.95);
        const l = range(r, 28, 54) * (1.05 - k * 0.55);
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.sin(q) * l, y - Math.cos(q) * l); ctx.stroke();
      }
    }
  }
  ctx.fillStyle = '#fff';
  ctx.fillRect(S * 2 - 26, S - 26, 26, 26);
  const x = texture(c, { repeat: false, aniso: 4 });
  return x;
}
const SOLID: [number, number] = [1 - 10 / 1024, 10 / 512];
const _a = new Vector3(); const _b = new Vector3(); const _n = new Vector3(); const _u = new Vector3(); const _w = new Vector3();

/** 一团叶子：面片铺在椭球面上，法线统一朝外，受光像一整团 */
function clump(g: Geo, r: Rng, x: number, y: number, z: number, rad: number, sy: number, n: number, size: number, lo: RGB, hi: RGB, y0: number, y1: number, pine = false) {
  for (let i = 0; i < n; i++) {
    // 斐波那契球面，均匀又不成行
    const h = 1 - (2 * (i + 0.5)) / n;
    const a = i * 2.39996 + r() * 0.5;
    const q = Math.sqrt(1 - h * h);
    _n.set(Math.cos(a) * q, h, Math.sin(a) * q);
    if (h < -0.72 && r() < 0.6) continue;
    const d = rad * range(r, 0.72, 0.98);
    const px = x + _n.x * d; const py = y + _n.y * d * sy; const pz = z + _n.z * d;
    // 面片大致朝外，再随机倾斜
    _w.copy(_n).add(_b.set(range(r, -0.7, 0.7), range(r, -0.4, 0.7), range(r, -0.7, 0.7))).normalize();
    _u.set(0, 1, 0).cross(_w).normalize();
    _b.crossVectors(_w, _u);
    const roll = r() * 6.28;
    const s = size * range(r, 0.8, 1.2) * 0.5;
    const cr = Math.cos(roll) * s; const sr = Math.sin(roll) * s;
    const k = clamp01((py - y0) / (y1 - y0)) * 0.75 + clamp01(_n.dot(SUN_DIR) * 0.5 + 0.5) * 0.25;
    const shade = lerp(0.62, 1.08, k) * range(r, 0.88, 1.12);
    const col: RGB = [lerp(lo[0], hi[0], k) * shade, lerp(lo[1], hi[1], k) * shade, lerp(lo[2], hi[2], k) * shade];
    const nl = Math.hypot(_n.x, _n.y + 0.35, _n.z);
    const u0 = pine ? 0.5 : 0;
    const i0 = g.count;
    for (const [e, f] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const ex = e * cr - f * sr; const ey = e * sr + f * cr;
      g.v(px + _u.x * ex + _b.x * ey, py + _u.y * ex + _b.y * ey, pz + _u.z * ex + _b.z * ey, _n.x / nl, (_n.y + 0.35) / nl, _n.z / nl, u0 + (e * 0.5 + 0.5) * 0.5, f * 0.5 + 0.5, col);
    }
    g.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
}
/** 树冠内部的深色实心，挡住透光的缝 */
function core(g: Geo, x: number, y: number, z: number, r: number, sy: number, col: RGB) {
  const ico = new IcosahedronGeometry(1, 0);
  const p = ico.getAttribute('position');
  const base = g.count;
  for (let i = 0; i < p.count; i++) g.v(x + p.getX(i) * r, y + p.getY(i) * r * sy, z + p.getZ(i) * r, p.getX(i), p.getY(i), p.getZ(i), SOLID[0], SOLID[1], col);
  for (let i = 0; i < p.count; i++) g.idx.push(base + i);
}
function trunk(g: Geo, from: [number, number, number], to: [number, number, number], r0: number, r1: number, seg: number, col: RGB) {
  _a.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  const l = _a.length();
  _a.divideScalar(l);
  _u.set(_a.y, -_a.x, 0.001).normalize();
  _b.crossVectors(_a, _u);
  const base = g.count;
  for (let i = 0; i <= seg; i++) {
    const q = (i / seg) * Math.PI * 2;
    const nx = _u.x * Math.cos(q) + _b.x * Math.sin(q); const ny = _u.y * Math.cos(q) + _b.y * Math.sin(q); const nz = _u.z * Math.cos(q) + _b.z * Math.sin(q);
    const v = 0.8 + 0.3 * ((i * 7) % 3) / 2;
    const c: RGB = [col[0] * v, col[1] * v, col[2] * v];
    g.v(from[0] + nx * r0, from[1] + ny * r0, from[2] + nz * r0, nx, ny, nz, SOLID[0], SOLID[1], c);
    g.v(to[0] + nx * r1, to[1] + ny * r1, to[2] + nz * r1, nx, ny, nz, SOLID[0], SOLID[1], c);
  }
  for (let i = 0; i < seg; i++) { const k = base + i * 2; g.idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
}

export function treeGeometry(type: TreeType, lod: number, variant = 0): BufferGeometry {
  const g = new Geo();
  const r = makeRng(type.length * 31 + variant * 77 + 5);
  const seg = lod ? 4 : 8;
  if (type === 'broad') {
    const bark = t(0x7a6450);
    // 底色是金黄，每棵树再各自染成绿、黄、锈红
    const lo = t(0x6a5a24); const hi = t(0xd9b552);
    trunk(g, [0, 0, 0], [0, 0.5, 0], 0.34, 0.2, seg, bark);
    trunk(g, [0, 0.5, 0], [0.06, 2.7, 0.03], 0.2, 0.14, seg, bark);
    const blobs: [number, number, number, number][] = [[0, 5.2, 0, 1.95]];
    const n = 5;
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + variant; blobs.push([Math.cos(a) * range(r, 1.15, 1.6), range(r, 3.7, 4.7), Math.sin(a) * range(r, 1.15, 1.6), range(r, 1.2, 1.55)]); }
    if (lod) { clump(g, r, 0, 4.6, 0, 2.55, 0.86, 26, 2.3, lo, hi, 2.6, 6.8); core(g, 0, 4.6, 0, 1.9, 0.8, t(0x7d6528, 0.85)); } else for (const [x, y, z, q] of blobs) {
      if (x || z) trunk(g, [0.05, 2.5, 0.02], [x * 0.8, y - 0.1, z * 0.8], 0.1, 0.035, 5, bark);
      clump(g, r, x, y, z, q, 0.86, Math.round(15 * q), 1.28, lo, hi, 2.6, 7);
      core(g, x, y, z, q * 0.62, 0.8, t(0x7d6528, 0.85));
    }
  } else if (type === 'poplar') {
    const lo = t(0x7a6a2c); const hi = t(0xe2c25a);
    trunk(g, [0, 0, 0], [0, 3.4, 0], 0.2, 0.1, seg, t(0x9a8b74));
    if (lod) { clump(g, r, 0, 5.4, 0, 1.15, 3.1, 22, 1.9, lo, hi, 2, 9); core(g, 0, 5.4, 0, 0.8, 3.2, t(0x7f682c, 0.85)); } else {
      for (let k = 0; k < 5; k++) { const y = 2.8 + k * 1.35; const q = [0.95, 1.2, 1.15, 0.9, 0.55][k]; clump(g, r, range(r, -0.12, 0.12), y, range(r, -0.12, 0.12), q, 1.15, 15, 1.05, lo, hi, 2, 9); }
      core(g, 0, 5.2, 0, 0.6, 4.2, t(0x7f682c, 0.85));
    }
  } else if (type === 'pine') {
    const bark = t(0x5f4836);
    const lo = t(0x31582d); const hi = t(0x8bb060);
    trunk(g, [0, 0, 0], [0, lod ? 3 : 8.2, 0], 0.24, 0.05, lod ? 4 : 7, bark);
    // 枝条一层层错开，先平伸再下垂；越往上越短越翘
    const tiers = lod ? 7 : 15;
    for (let k = 0; k < tiers; k++) {
      const f = k / (tiers - 1);
      const y = lerp(1.45, 8.05, f ** 0.94);
      const rad = lerp(2.3, 0.42, f ** 0.8) * (k % 2 ? 0.88 : 1);
      const n = Math.max(4, Math.round(lerp(lod ? 6 : 10, lod ? 4 : 5, f)));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283 + k * 0.83 + r() * 0.4;
        const ca = Math.cos(a); const sa = Math.sin(a);
        const l = rad * range(r, 0.82, 1.14);
        const w = l * (lod ? 0.72 : 0.46) + 0.14;
        const dy = range(r, -0.12, 0.12);
        const lift = lerp(0.1, 0.5, f) * l;
        const droop = l * lerp(0.44, 0.1, f);
        const kk = clamp01(f * 0.5 + 0.22 + 0.32 * (ca * SUN_DIR.x + sa * SUN_DIR.z) + range(r, -0.08, 0.08));
        const c0: RGB = [lo[0] * 0.62, lo[1] * 0.62, lo[2] * 0.62];
        const c1: RGB = [lerp(lo[0], hi[0], kk), lerp(lo[1], hi[1], kk), lerp(lo[2], hi[2], kk)];
        const cm: RGB = [(c0[0] + c1[0]) / 2, (c0[1] + c1[1]) / 2, (c0[2] + c1[2]) / 2];
        const i0 = g.count;
        const put = (d: number, s: number, h: number, u: number, v: number, c: RGB) => g.v(ca * d - sa * s, y + dy + h, sa * d + ca * s, ca * 0.62, 0.72, sa * 0.62, u, v, c);
        put(0.02, -w * 0.42, 0.16, 0.52, 0.02, c0); put(0.02, w * 0.42, 0.16, 0.98, 0.02, c0);
        put(l * 0.55, w * 0.8, 0.1 + lift * 0.5, 0.98, 0.52, cm); put(l * 0.55, -w * 0.8, 0.1 + lift * 0.5, 0.52, 0.52, cm);
        put(l, w, lift - droop, 0.98, 0.98, c1); put(l, -w, lift - droop, 0.52, 0.98, c1);
        g.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3, i0 + 3, i0 + 2, i0 + 4, i0 + 3, i0 + 4, i0 + 5);
      }
    }
    // 靠近树干的枝叶影子，只有细细一柱，不会露在外面
    trunk(g, [0, 1.7, 0], [0, 7.6, 0], lod ? 0.6 : 0.42, 0.06, lod ? 5 : 7, t(0x1f3a1c, 0.85));
  } else {
    const lo = t(0x466c2d); const hi = t(0xa6c457);
    clump(g, r, 0, 0.55, 0, 0.86, 0.78, lod ? 12 : 26, lod ? 1.05 : 0.72, lo, hi, 0, 1.3);
    core(g, 0, 0.45, 0, 0.6, 0.8, t(0x2f4a1d, 0.8));
    if (!lod) { clump(g, r, 0.62, 0.42, 0.28, 0.56, 0.8, 14, 0.6, lo, hi, 0, 1.2); core(g, 0.62, 0.36, 0.28, 0.38, 0.8, t(0x2f4a1d, 0.8)); }
  }
  return g.geometry();
}
/** 花坛里的一丛 */
export function tuftOf(g: Geo, r: Rng, x: number, y: number, z: number, size: number) {
  clump(g, r, x, y, z, size, 0.62, 11, size * 0.95, t(0x3d5f28), t(0x9dbb52), y - size * 0.5, y + size * 0.6);
  core(g, x, y - 0.04, z, size * 0.7, 0.55, t(0x34511f, 0.8));
  if (r() < 0.7) {
    const c = pick(r, [t(0xe2574c), t(0xf2c14e), t(0xf6efe4), t(0xc9649a)]);
    for (let i = 0; i < 6; i++) {
      const a = r() * 6.28; const d = size * range(r, 0.2, 0.85); const s = 0.035;
      const px = x + Math.cos(a) * d; const pz = z + Math.sin(a) * d; const py = y + size * 0.6 * Math.sqrt(Math.max(0, 1 - (d / size) ** 2)) + 0.04;
      const i0 = g.count;
      for (const [e, f] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) g.v(px + e * s, py + 0.02 * (e + f), pz - f * s, 0, 1, 0, SOLID[0], SOLID[1], c);
      g.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    }
  }
}

export const wind = { value: 0 };
export function foliageMaterial() {
  const m = new MeshStandardMaterial({ map: leafTexture(), vertexColors: true, roughness: 0.88, side: DoubleSide, alphaTest: 0.42, envMapIntensity: 0.6 });
  m.alphaToCoverage = true;
  m.onBeforeCompile = (s) => {
    s.uniforms.uWind = wind;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
      #ifdef USE_INSTANCING_COLOR
        // 树干和枝条不跟着叶子染色
        if (uv.x > 0.985 && position.y < 3.2) vColor.rgb = color.rgb * mix(vec3(1.0), vec3(dot(instanceColor.rgb, vec3(0.333))), 0.5);
      #endif`).replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec2 wp = instanceMatrix[3].xz;
      #else
        vec2 wp = position.xz;
      #endif
      float wh = smoothstep(0.4, 6.0, position.y) * step(vMapUv.x, 0.985) * (1.0 + airK.y * 1.7);
      transformed.xz += vec2(sin(uWind * 0.9 + wp.x * 0.07 + wp.y * 0.05), cos(uWind * 0.7 + wp.y * 0.08)) * 0.13 * wh;
      transformed += normal * sin(uWind * 3.1 + position.x * 2.3 + position.z * 1.7 + wp.x) * 0.035 * step(vMapUv.x, 0.985);`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <map_fragment>', /* glsl */ `
        vec4 leaf = texture2D(map, vMapUv);
        // 远处缩小后透明边会变薄，按缩小级别补回来
        vec2 tx = vMapUv * vec2(1024.0, 512.0);
        float mip = max(0.0, 0.5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx)))));
        leaf.a = clamp(leaf.a * (1.0 + mip * 0.28), 0.0, 1.0);
        diffuseColor *= vec4(leaf.rgb, leaf.a);`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      // 叶子法线统一朝外，背光时背对镜头，掠射反光会把整片叶子刷白
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.specularColor *= 0.12;
        material.specularColorBlended *= 0.12;
        material.specularF90 *= 0.12;`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `#include <emissivemap_fragment>
        // 逆光时叶子透亮
        vec3 sv = (viewMatrix * vec4(airSun, 0.0)).xyz;
        float through = pow(max(dot(normalize(vViewPosition), -sv), 0.0), 3.0);
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.25, 1.1, 0.45) * (through * 0.85 * airBeam + 0.07 * airSky) * step(vMapUv.x, 0.985);`);
  };
  return m;
}

// ───────────────────────── 近处的草 ─────────────────────────

const CELL = 7;
/** 镜头附近的草丛：格子随镜头移动，进出范围时重新铺 */
export class Grass {
  readonly mesh: InstancedMesh;
  private readonly slots: { cx: number; cz: number }[] = [];
  private readonly per: number;
  private readonly side: number;
  private readonly mask: Uint8Array;
  private readonly tone: Uint8Array;
  private readonly n: number;
  private readonly reach = { value: 40 };

  constructor(ground: HTMLCanvasElement, net: RoadNetwork, private readonly terrain: Terrain, feet: Footprints, cells: number, per: number) {
    this.per = per;
    this.side = cells;
    this.reach.value = (cells / 2 - 0.6) * CELL;
    // 哪里长草：取地表总图的颜色，再把道路和房子涂掉
    const n = (this.n = 1536);
    const ctx = canvas(n, n)[1];
    ctx.drawImage(ground, 0, 0, n, n);
    const px = ctx.getImageData(0, 0, n, n).data;
    this.mask = new Uint8Array(n * n);
    this.tone = new Uint8Array(n * n * 3);
    for (let i = 0; i < n * n; i++) {
      const r = px[i * 4]; const g = px[i * 4 + 1]; const b = px[i * 4 + 2];
      this.tone[i * 3] = r; this.tone[i * 3 + 1] = g; this.tone[i * 3 + 2] = b;
      this.mask[i] = g > r * 1.04 && g > b * 1.28 ? 1 : r > b * 1.7 && r > 170 && g > 140 ? 2 : g > b * 1.45 && g > r * 0.9 ? 1 : 0;
    }
    const k = n / (WORLD_HALF * 2);
    ctx.setTransform(k, 0, 0, k, n / 2, n / 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000'; ctx.strokeStyle = '#000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.fillRect(-WORLD_HALF, -WORLD_HALF, WORLD_HALF * 2, WORLD_HALF * 2);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    for (const road of net.roads) {
      if (road.samples.every((p) => p.bridge)) continue;
      ctx.lineWidth = road.spec.width + road.spec.sidewalk * 2 + (road.spec.sidewalk ? 1.2 : 3.4);
      ctx.beginPath();
      road.samples.forEach((p, i) => (i ? ctx.lineTo(p.x, p.z) : ctx.moveTo(p.x, p.z)));
      if (road.closed) ctx.closePath();
      ctx.stroke();
    }
    for (const f of feet.all) { ctx.save(); ctx.translate(f.x, f.z); ctx.rotate(-Math.atan2(f.s, f.c)); ctx.fillRect(-f.hw - 0.4, -f.hd - 0.4, f.hw * 2 + 0.8, f.hd * 2 + 0.8); ctx.restore(); }
    const cut = ctx.getImageData(0, 0, n, n).data;
    for (let i = 0; i < n * n; i++) if (cut[i * 4] > 30) this.mask[i] = 0;

    const mat = new MeshStandardMaterial({ map: grassTexture(), roughness: 0.9, side: DoubleSide, envMapIntensity: 0.5, alphaTest: 0.35 });
    mat.alphaToCoverage = true;
    mat.onBeforeCompile = (s) => {
      s.uniforms.uWind = wind;
      s.uniforms.uReach = this.reach;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind, uReach;').replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vec2 wp = instanceMatrix[3].xz;
        float fade = 1.0 - smoothstep(uReach * 0.55, uReach, distance(wp, cameraPosition.xz));
        transformed.y *= fade;
        float gust = sin(uWind * 1.6 + wp.x * 0.35 + wp.y * 0.22) + 0.5 * sin(uWind * 3.7 + wp.x * 1.3);
        transformed.xz += vec2(0.09, 0.05) * gust * uv.y * uv.y * fade;`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
        .replace('#include <map_fragment>', `
          vec4 blade = texture2D(map, vMapUv);
          vec2 tx = vMapUv * vec2(512.0, 256.0);
          blade.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx))))) * 0.35;
          diffuseColor *= vec4(sqrt(blade.rgb) * mix(1.25, 2.1, vMapUv.y), clamp(blade.a, 0.0, 1.0));`);
    };
    this.mesh = new InstancedMesh(tuft(), mat, cells * cells * per);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.setColorAt(0, new Color());
    for (let i = 0; i < cells * cells; i++) this.slots.push({ cx: 1e9, cz: 1e9 });
    this.mesh.count = cells * cells * per;
  }

  update(cam: Vector3) {
    const { side } = this;
    const c0 = Math.floor(cam.x / CELL) - (side >> 1);
    const r0 = Math.floor(cam.z / CELL) - (side >> 1);
    let from = Infinity;
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
      const cx = c0 + i; const cz = r0 + j;
      const k = (((cx % side) + side) % side) + (((cz % side) + side) % side) * side;
      const s = this.slots[k];
      if (s.cx === cx && s.cz === cz) continue;
      s.cx = cx; s.cz = cz;
      this.fill(k, cx, cz);
      from = Math.min(from, k);
    }
    if (from === Infinity) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
  private fill(slot: number, cx: number, cz: number) {
    const r = makeRng((cx * 73856093) ^ (cz * 19349663));
    const { n, per, mask, tone } = this;
    for (let i = 0; i < per; i++) {
      const id = slot * per + i;
      const x = (cx + r()) * CELL;
      const z = (cz + r()) * CELL;
      const u = clamp(Math.floor(((x + WORLD_HALF) / (WORLD_HALF * 2)) * n), 0, n - 1);
      const v = clamp(Math.floor(((z + WORLD_HALF) / (WORLD_HALF * 2)) * n), 0, n - 1);
      const m = mask[v * n + u];
      const y = m ? this.terrain.height(x, z) : 0;
      const dense = noise2(x / 6, z / 6);
      if (!m || y < 1.2 || (m === 1 && r() > smoothstep(0.1, 0.45, dense) + 0.3)) { _m.makeScale(0, 0, 0); this.mesh.setMatrixAt(id, _m); continue; }
      const h = m === 2 ? range(r, 1.7, 2.4) : range(r, 0.5, 0.95) * (0.55 + dense * 0.85);
      const w = range(r, 0.8, 1.3);
      _m.compose(_a.set(x, y - 0.03, z), _q.setFromAxisAngle(_u.set(0, 1, 0), r() * 6.28), _b.set(w, h, w));
      this.mesh.setMatrixAt(id, _m);
      const p = (v * n + u) * 3;
      const j = range(r, 0.84, 1.12);
      const w0 = range(r, -0.06, 0.04);
      _c.setRGB((tone[p] / 255) * (j + w0), (tone[p + 1] / 255) * j, (tone[p + 2] / 255) * (j - 0.1), 'srgb');
      this.mesh.setColorAt(id, _c);
    }
  }
}
const _m = new Matrix4();
const _q = new Quaternion();
const _c = new Color();
/** 草簇贴图：一排长短不一的叶片，根部暗、尖端亮 */
function grassTexture() {
  const [c, ctx] = canvas(512, 256);
  const r = makeRng(23);
  for (let i = 0; i < 96; i++) {
    const x = range(r, 40, 472);
    const l = range(r, 90, 236) * (1 - Math.abs(x - 256) / 620);
    const b = range(r, -52, 52);
    const w = range(r, 5, 10);
    const v = Math.round(range(r, 150, 255));
    const g = ctx.createLinearGradient(0, 256, 0, 256 - l);
    g.addColorStop(0, `rgb(${v * 0.42},${v * 0.42},${v * 0.38})`);
    g.addColorStop(1, `rgb(${v},${v},${v * 0.86})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, 258);
    ctx.quadraticCurveTo(x - w * 0.4 + b * 0.25, 256 - l * 0.6, x + b, 256 - l);
    ctx.quadraticCurveTo(x + w * 0.5 + b * 0.3, 256 - l * 0.55, x + w / 2, 258);
    ctx.fill();
  }
  return texture(c, { repeat: false, aniso: 4 });
}
/** 三片交叉的草簇 */
function tuft() {
  const pos: number[] = []; const nor: number[] = []; const uv: number[] = []; const idx: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI + 0.3;
    const x = Math.cos(a) * 0.42; const z = Math.sin(a) * 0.42;
    const k = pos.length / 3;
    const l = 0.1;
    pos.push(-x, 0, -z, x, 0, z, x - z * l, 0.42, z + x * l, -x - z * l, 0.42, -z + x * l);
    for (let q = 0; q < 4; q++) nor.push(0, 1, 0);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  return g;
}
