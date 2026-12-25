import {
  BufferGeometry, Color, DynamicDrawUsage, Group, IcosahedronGeometry, InstancedMesh, type Material, Matrix4, Mesh, Quaternion, Vector3,
} from 'three';
import { Batcher, type BoxCollider, type CylCollider, Geo, rgb, type RGB } from '../core/geo';
import { makeRng, noise2, pick, range, type Rng, smoothstep } from '../core/math';
import { INTERCHANGES, MOUNTAIN, riverDistance, riverHalf, riverX, WORLD_HALF } from './layout';
import { type RoadNetwork, rightOf } from './network';
import type { Terrain } from './terrain';
import type { Footprints } from './footprints';
import type { Field } from './fields';
import { isPark, PARK, PARK_LAKE } from './textures';

const t = (hex: number, k = 1): RGB => { const c = rgb(hex); return [c[0] * k, c[1] * k, c[2] * k]; };
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const UP = new Vector3(0, 1, 0);

// ───────────────────────── 可撞飞的道具 ─────────────────────────

export type PropType = 'lamp' | 'signal' | 'hydrant' | 'bin' | 'bench' | 'cone' | 'sign' | 'bale' | 'crate' | 'chevron';
export interface PropDef { hx: number; hy: number; hz: number; mass: number; soft: boolean }
/** 尺寸为碰撞盒半径；soft 表示撞上几乎不减速 */
export const PROP_DEFS: Record<PropType, PropDef> = {
  lamp: { hx: 0.14, hy: 3.9, hz: 0.14, mass: 90, soft: false },
  signal: { hx: 0.14, hy: 3.1, hz: 0.14, mass: 90, soft: false },
  hydrant: { hx: 0.2, hy: 0.4, hz: 0.2, mass: 45, soft: false },
  bin: { hx: 0.3, hy: 0.5, hz: 0.3, mass: 18, soft: true },
  bench: { hx: 0.9, hy: 0.42, hz: 0.3, mass: 30, soft: true },
  cone: { hx: 0.2, hy: 0.35, hz: 0.2, mass: 4, soft: true },
  sign: { hx: 0.1, hy: 1.3, hz: 0.1, mass: 14, soft: true },
  bale: { hx: 0.75, hy: 0.7, hz: 0.6, mass: 110, soft: false },
  crate: { hx: 0.45, hy: 0.45, hz: 0.45, mass: 20, soft: true },
  chevron: { hx: 0.5, hy: 0.7, hz: 0.08, mass: 12, soft: true },
};
export interface Prop { type: PropType; x: number; y: number; z: number; yaw: number; mesh?: InstancedMesh; index: number }

export function propGeometry(type: PropType): BufferGeometry {
  const g = new Geo();
  const steel = t(0x5a6068);
  switch (type) {
    case 'lamp':
      g.cyl(0, 0, 0, 0.17, 0.16, 0.5, 8, t(0x3f444a));
      g.cyl(0, 0.5, 0, 0.09, 0.06, 7.1, 8, steel);
      g.beam([0, 7.5, 0], [0, 7.9, 1.9], 0.09, 0.09, steel);
      g.box(0, 7.82, 1.95, 0.3, 0.12, 0.8, 0, t(0x3f444a), { bottom: true });
      g.box(0, 7.79, 1.95, 0.24, 0.03, 0.68, 0, [2.4, 1.9, 1.2], { bottom: true });
      break;
    case 'signal':
      g.cyl(0, 0, 0, 0.13, 0.1, 6, 8, steel);
      g.beam([0, 5.8, 0], [0, 6, 5.2], 0.12, 0.12, steel);
      for (const z of [2.6, 5]) {
        g.box(0, 5.2, z, 0.42, 1.15, 0.3, Math.PI / 2, t(0x22252a), { bottom: true });
        g.box(-0.17, 5.98, z, 0.24, 0.24, 0.03, Math.PI / 2, [0.12, 0.02, 0.02]);
        g.box(-0.17, 5.65, z, 0.24, 0.24, 0.03, Math.PI / 2, [0.14, 0.09, 0.02]);
        g.box(-0.17, 5.32, z, 0.24, 0.24, 0.03, Math.PI / 2, [0.2, 3.2, 1.1]);
      }
      g.box(0, 2.4, 0.16, 0.3, 0.5, 0.2, 0, t(0x22252a));
      break;
    case 'hydrant':
      g.cyl(0, 0, 0, 0.17, 0.15, 0.6, 10, t(0xd8372a));
      g.cyl(0, 0.6, 0, 0.19, 0.06, 0.2, 10, t(0xe0463a));
      g.box(0, 0.36, 0, 0.5, 0.13, 0.13, 0, t(0xe9c23c));
      break;
    case 'bin':
      g.box(-0.16, 0, 0, 0.3, 0.92, 0.42, 0, t(0x2f7a4d));
      g.box(0.16, 0, 0, 0.3, 0.92, 0.42, 0, t(0x40464d));
      g.box(0, 0.92, 0, 0.68, 0.07, 0.48, 0, t(0x9aa0a4));
      break;
    case 'bench':
      for (const k of [0, 1, 2]) g.box(0, 0.42, -0.18 + k * 0.17, 1.8, 0.05, 0.14, 0, t(0x9a6238), { bottom: true });
      for (const k of [0, 1]) g.box(0, 0.6 + k * 0.17, -0.3, 1.8, 0.13, 0.05, 0, t(0x9a6238));
      for (const k of [-0.75, 0.75]) g.box(k, 0, -0.04, 0.08, 0.44, 0.5, 0, t(0x35393e));
      break;
    case 'cone':
      g.box(0, 0, 0, 0.42, 0.05, 0.42, 0, t(0x25272a));
      g.cyl(0, 0.05, 0, 0.16, 0.1, 0.26, 10, t(0xf0561d), false);
      g.cyl(0, 0.31, 0, 0.1, 0.075, 0.12, 10, t(0xffffff), false);
      g.cyl(0, 0.43, 0, 0.075, 0.03, 0.27, 10, t(0xf0561d));
      break;
    case 'sign':
      g.cyl(0, 0, 0, 0.04, 0.04, 2.6, 6, t(0xa9afb4));
      g.box(0, 1.9, 0.05, 0.72, 0.72, 0.03, 0, t(0xf3f1ea));
      g.box(0, 1.95, 0.07, 0.62, 0.62, 0.02, 0, t(0xc9271f));
      g.box(0, 2.02, 0.085, 0.48, 0.48, 0.02, 0, t(0xf6f4ee));
      g.box(-0.08, 2.12, 0.1, 0.07, 0.28, 0.02, 0, t(0x15171a));
      g.box(0.1, 2.12, 0.1, 0.12, 0.28, 0.02, 0, t(0x15171a));
      break;
    case 'bale':
      g.box(0, 0, 0, 1.5, 1.35, 1.2, 0, t(0xd9b055), { dark: 0.7 });
      for (const k of [-0.4, 0.4]) g.box(k, -0.005, 0, 0.06, 1.37, 1.22, 0, t(0xa8462c));
      break;
    case 'crate':
      g.box(0, 0, 0, 0.9, 0.9, 0.9, 0, t(0xb0824a), { dark: 0.7 });
      for (const k of [0, 0.78]) g.box(0, k, 0, 0.96, 0.12, 0.96, 0, t(0x8a6132));
      break;
    case 'chevron':
      for (const k of [-0.4, 0.4]) g.cyl(k, 0, 0, 0.035, 0.035, 0.8, 6, t(0xa9afb4));
      g.box(0, 0.65, 0.03, 1.1, 0.72, 0.03, 0, t(0xf6c51e));
      for (const k of [-0.32, 0.06]) {
        g.beam([k, 0.72, 0.07], [k + 0.26, 1.01, 0.07], 0.02, 0.13, t(0x17191c));
        g.beam([k, 1.3, 0.07], [k + 0.26, 1.01, 0.07], 0.02, 0.13, t(0x17191c));
      }
  }
  return g.geometry();
}

// ───────────────────────── 树 ─────────────────────────

type TreeType = 'broad' | 'pine' | 'poplar' | 'bush';
function blob(g: Geo, x: number, y: number, z: number, r: number, sy: number, detail: number, lo: RGB, hi: RGB, rng: Rng) {
  const ico = new IcosahedronGeometry(1, detail);
  const p = ico.getAttribute('position');
  const base = g.count;
  const jitter = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const a = p.getX(i); const b = p.getY(i); const c = p.getZ(i);
    const key = `${a.toFixed(3)},${b.toFixed(3)},${c.toFixed(3)}`;
    let j = jitter.get(key);
    if (j === undefined) jitter.set(key, (j = range(rng, 0.84, 1.12)));
    const k = smoothstep(-0.9, 0.9, b);
    const col: RGB = [lo[0] + (hi[0] - lo[0]) * k, lo[1] + (hi[1] - lo[1]) * k, lo[2] + (hi[2] - lo[2]) * k];
    const l = Math.hypot(a, b / sy, c);
    g.v(x + a * r * j, y + b * r * sy * j, z + c * r * j, a / l, b / sy / l, c / l, 0, 0, col);
  }
  for (let i = 0; i < p.count; i++) g.idx.push(base + i);
}
function treeGeometry(type: TreeType, lod: number): BufferGeometry {
  const g = new Geo();
  const r = makeRng(type.length * 31 + lod);
  const bark = t(0x6d5138);
  const det = lod ? 0 : 1;
  if (type === 'broad') {
    g.cyl(0, 0, 0, 0.26, 0.16, 3, lod ? 4 : 7, bark, false);
    const lo = t(0x3b5a24); const hi = t(0x8fae45);
    if (lod) blob(g, 0, 4.7, 0, 2.7, 0.95, 1, lo, hi, r);
    else {
      blob(g, 0, 5.1, 0, 2.2, 0.95, det, lo, hi, r);
      blob(g, 1.25, 4.1, 0.6, 1.6, 0.9, det, lo, hi, r);
      blob(g, -1.2, 4.3, 0.5, 1.6, 0.9, det, lo, hi, r);
      blob(g, 0.1, 4, -1.3, 1.6, 0.9, det, lo, hi, r);
    }
  } else if (type === 'poplar') {
    g.cyl(0, 0, 0, 0.2, 0.12, 2.4, lod ? 4 : 6, t(0x8a7a62), false);
    blob(g, 0, 5.6, 0, 1.25, 3.2, 1, t(0x4a6a2a), t(0x9cb850), r);
  } else if (type === 'pine') {
    g.cyl(0, 0, 0, 0.22, 0.12, 2, lod ? 4 : 6, t(0x5b4330), false);
    const lo = t(0x26421f); const hi = t(0x5a7a38);
    for (const [y, rad, h] of lod ? [[1.4, 2, 7]] : [[1.3, 2.1, 3.2], [3, 1.65, 2.9], [4.7, 1.15, 2.6], [6.1, 0.65, 2]]) {
      const n = lod ? 6 : 9;
      const base = g.count;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const k = i % 2 && !lod ? 0.86 : 1;
        g.v(Math.cos(a) * rad * k, y, Math.sin(a) * rad * k, Math.cos(a) * 0.8, 0.45, Math.sin(a) * 0.8, 0, 0, lo);
        g.v(0, y + h, 0, Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5, 0, 0, hi);
      }
      for (let i = 0; i < n; i++) g.idx.push(base + i * 2, base + i * 2 + 1, base + i * 2 + 2);
      const c = g.v(0, y + 0.2, 0, 0, -1, 0, 0, 0, t(0x1c3016));
      for (let i = 0; i < n; i++) g.idx.push(c, base + i * 2, base + i * 2 + 2);
    }
  } else {
    blob(g, 0, 0.5, 0, 0.9, 0.75, det, t(0x3f5f28), t(0x86a544), r);
    if (!lod) blob(g, 0.7, 0.4, 0.3, 0.6, 0.75, det, t(0x3f5f28), t(0x86a544), r);
  }
  return g.geometry();
}

export interface ParkedSpot { x: number; y: number; z: number; yaw: number }
export interface PropsOut {
  group: Group;
  props: Prop[];
  trees: CylCollider[];
  /** 能蹲进去藏身的灌木 */
  bushes: { x: number; z: number; r: number }[];
  boxes: BoxCollider[];
  parked: ParkedSpot[];
  update(camera: Vector3, time: number, dt: number): void;
}
interface TreeChunk { x: number; z: number; r: number; near: InstancedMesh; far: InstancedMesh }

export function buildProps(
  net: RoadNetwork, terrain: Terrain, feet: Footprints, fields: Field[], batch: Batcher, mats: Record<string, Material>,
): PropsOut {
  const r = makeRng(1234);
  const group = new Group();
  const props: Prop[] = [];
  const trees: CylCollider[] = [];
  const boxes: BoxCollider[] = [];
  const treeList: { type: TreeType; x: number; y: number; z: number; s: number; yaw: number; c: Color }[] = [];

  const onRoad = (x: number, z: number, gap: number) => net.query(x, z, 26).some((h) => h.dist < h.road.spec.width / 2 + h.road.spec.sidewalk + gap);
  const inField = (x: number, z: number, m = 1.5) => fields.some((f) => {
    const dx = x - f.x; const dz = z - f.z;
    if (Math.abs(dx) > 50 || Math.abs(dz) > 50) return false;
    const c = Math.cos(f.yaw); const s = Math.sin(f.yaw);
    return Math.abs(dx * c - dz * s) < f.w / 2 + m && Math.abs(dx * s + dz * c) < f.d / 2 + m;
  });
  const TINTS: Record<TreeType, number[]> = {
    broad: [0xffffff, 0xf4e6b4, 0xd8f0c0, 0xffe0a8, 0xcfe0c8], pine: [0xffffff, 0xdce8d8, 0xf0ecd0], poplar: [0xffffff, 0xfff0b0, 0xe4f0c0], bush: [0xffffff, 0xf0e8b8, 0xd0e4c4],
  };
  const plant = (type: TreeType, x: number, z: number, y: number, s: number, solid = true) => {
    treeList.push({ type, x, y: y - 0.12, z, s, yaw: r() * 6.28, c: new Color(pick(r, TINTS[type])).multiplyScalar(range(r, 0.85, 1.12)) });
    if (solid && type !== 'bush') trees.push({ x, y: y + 2, z, r: 0.28 * s, hh: 2.6 });
  };
  const prop = (type: PropType, x: number, y: number, z: number, yaw: number) => props.push({ type, x, y, z, yaw, index: -1 });

  // ───────── 沿街：路灯、行道树、街具、停车 ─────────
  const parked: ParkedSpot[] = [];
  for (const road of net.roads) {
    const { spec, kind } = road;
    const half = spec.width / 2;
    if (spec.sidewalk > 0) {
      for (const side of [1, -1]) {
        const along = (step: number, start: number, fn: (x: number, y: number, z: number, faceRoad: number, s: number, tx: number, tz: number) => void, off: number) => {
          for (let s = road.trimA + start; s < road.length - road.trimB - 3; s += step) {
            const p = net.sampleAt(road, s);
            const q = rightOf(p.tx, p.tz);
            fn(p.x + q.x * side * off, p.y + 0.15, p.z + q.z * side * off, Math.atan2(-q.x * side, -q.z * side), s, p.tx * side, p.tz * side);
          }
        };
        const bridgeAt = (s: number) => net.sampleAt(road, s).bridge;
        along(30, 5 + (side > 0 ? 0 : 15), (x, y, z, face) => prop('lamp', x, y, z, face), half + 0.5);
        if (kind !== 'lane') {
          along(kind === 'avenue' ? 13 : 18, 12, (x, y, z, _f, s) => {
            if (!bridgeAt(s) && r() < 0.86) plant('broad', x, z, y, range(r, 0.72, 0.95));
          }, half + 1.1);
        }
        along(47, 19, (x, y, z, face, s) => {
          if (bridgeAt(s)) return;
          prop(pick(r, ['bin', 'hydrant', 'bench', 'bin', 'crate'] as const), x, y, z, face);
        }, half + 1);
        // 靠边停放的车辆
        if (kind !== 'avenue') {
          for (let s = road.trimA + 14; s < road.length - road.trimB - 14; s += range(r, 8, 34)) {
            if (parked.length > 90 || r() < 0.55 || bridgeAt(s)) continue;
            const p = net.sampleAt(road, s);
            const q = rightOf(p.tx, p.tz);
            const o = (half - 0.75) * side;
            parked.push({ x: p.x + q.x * o, y: p.y, z: p.z + q.z * o, yaw: Math.atan2(p.tx * side, p.tz * side) });
          }
        }
      }
    }
    if (kind === 'highway') {
      // 中央双臂灯
      for (let s = 10; s < road.length; s += 48) {
        const p = net.sampleAt(road, s);
        const q = rightOf(p.tx, p.tz);
        const g = batch.get('metal', p.x, p.z);
        g.cyl(p.x, p.y, p.z, 0.16, 0.09, 11, 8, t(0x6c7278));
        for (const k of [1, -1]) {
          g.beam([p.x, p.y + 10.8, p.z], [p.x + q.x * 3 * k, p.y + 11.4, p.z + q.z * 3 * k], 0.1, 0.1, t(0x6c7278));
          g.box(p.x + q.x * 3.2 * k, p.y + 11.35, p.z + q.z * 3.2 * k, 0.36, 0.14, 1, Math.atan2(q.x, q.z), t(0x44494f), { bottom: true });
        }
      }
    }
    if (kind === 'country' || kind === 'mountain' || kind === 'dirt') {
      const rows = kind === 'country' && r() < 0.75;
      for (const side of [1, -1]) {
        for (let s = 24; s < road.length - 20; s += rows ? 15 : 34) {
          const p = net.sampleAt(road, s + range(r, -2, 2));
          const q = rightOf(p.tx, p.tz);
          const o = half + range(r, 4.6, 6);
          const x = p.x + q.x * side * o;
          const z = p.z + q.z * side * o;
          if (p.bridge || onRoad(x, z, 3) || feet.contains(x, z, 1.5) || terrain.slope(x, z) > 0.6 || r() < 0.18) continue;
          plant(kind === 'mountain' ? 'pine' : rows ? 'poplar' : 'broad', x, z, terrain.height(x, z), range(r, 0.8, 1.25));
        }
        // 限速牌
        const sp = net.sampleAt(road, side > 0 ? 32 : road.length - 32);
        const sq = rightOf(sp.tx, sp.tz);
        if (road.length > 120 && kind !== 'dirt') {
          const x = sp.x + sq.x * side * (half + 1.3);
          const z = sp.z + sq.z * side * (half + 1.3);
          if (!sp.bridge && !onRoad(x, z, 0.5)) prop('sign', x, sp.y - 0.15, z, Math.atan2(-sp.tx * side, -sp.tz * side));
        }
      }
      if (kind === 'mountain') {
        // 急弯诱导标
        for (let s = 20; s < road.length - 20; s += 7) {
          const a = net.sampleAt(road, s - 6);
          const b = net.sampleAt(road, s + 6);
          const turn = Math.asin(Math.max(-1, Math.min(1, a.tx * b.tz - a.tz * b.tx)));
          if (Math.abs(turn) < 0.36) continue;
          const p = net.sampleAt(road, s);
          const q = rightOf(p.tx, p.tz);
          const side = turn > 0 ? -1 : 1;
          prop('chevron', p.x + q.x * side * (half + 1.7), p.y - 0.3, p.z + q.z * side * (half + 1.7), Math.atan2(-q.x * side, -q.z * side));
        }
      }
    }
  }

  // 信号灯
  for (const node of net.nodes) {
    const inc = node.incidents.filter((i) => i.road.spec.sidewalk > 0 && i.road.kind !== 'lane');
    if (inc.length < 3 || !inc.some((i) => i.road.kind === 'avenue')) continue;
    for (const it of inc) {
      const p = net.edgePoint(it, -1, it.road.spec.width / 2 + 0.7);
      const q = rightOf(p.dx, p.dz);
      prop('signal', p.x + p.dx * 0.4, p.y + 0.15, p.z + p.dz * 0.4, Math.atan2(q.x, q.z));
    }
  }

  // 高速龙门架指路牌
  INTERCHANGES.forEach((ic, k) => {
    const hw = net.highway;
    const c = hw.samples.reduce((a, b) => ((b.x - ic.x) ** 2 + (b.z - ic.z) ** 2 < (a.x - ic.x) ** 2 + (a.z - ic.z) ** 2 ? b : a));
    for (const dir of [1, -1]) {
      const p = net.sampleAt(hw, c.s - dir * 330);
      const n = rightOf(p.tx * dir, p.tz * dir);
      const g = batch.get('metal', p.x, p.z);
      const at = (l: number, h: number): [number, number, number] => [p.x + n.x * l, p.y + h, p.z + n.z * l];
      const e = hw.spec.width / 2 + 0.9;
      const base = at(e, -1.5);
      g.box(base[0], base[1], base[2], 0.5, 9.4, 0.5, 0, t(0x7d848a));
      g.beam(at(e, 7.4), at(1, 7.4), 0.35, 0.35, t(0x7d848a));
      g.beam(at(e, 8.3), at(1, 8.3), 0.25, 0.25, t(0x7d848a));
      boxes.push({ x: base[0], y: p.y + 1, z: base[2], hx: 0.3, hy: 2, hz: 0.3, q: { x: 0, y: 0, z: 0, w: 1 }, kind: 'prop' });
      const s = batch.get('roadsign', p.x, p.z);
      const fx = -p.tx * dir * 0.25; const fz = -p.tz * dir * 0.25;
      const l = at(3.2, 6.4); const rr = at(12, 6.4);
      const row = 1 - (k + 1) / 5;
      const col = dir > 0 ? 0 : 0.5;
      const quad = (h0: number, h1: number, a: number[], b: number[]) => s.quad(
        [a[0] + fx, a[1] + h0, a[2] + fz], [b[0] + fx, b[1] + h0, b[2] + fz], [b[0] + fx, b[1] + h1, b[2] + fz], [a[0] + fx, a[1] + h1, a[2] + fz],
        [col, row, col + 0.5, row, col + 0.5, row + 0.2, col, row + 0.2]);
      quad(0, 3.5, l, rr);
      const back = batch.get('metal', p.x, p.z);
      back.quad([rr[0] + fx * 0.8, rr[1], rr[2] + fz * 0.8], [l[0] + fx * 0.8, l[1], l[2] + fz * 0.8], [l[0] + fx * 0.8, l[1] + 3.5, l[2] + fz * 0.8], [rr[0] + fx * 0.8, rr[1] + 3.5, rr[2] + fz * 0.8], undefined, t(0x8b9298));
    }
  });

  // ───────── 公园与江边 ─────────
  for (let i = 0; i < 190; i++) {
    const x = range(r, PARK.x0 + 12, PARK.x1 - 12);
    const z = range(r, PARK.z0 + 14, PARK.z1 - 12);
    if (!isPark(x, z) || onRoad(x, z, 1.5)) continue;
    if (((x - PARK_LAKE.x) / (PARK_LAKE.rx + 3)) ** 2 + ((z - PARK_LAKE.z) / (PARK_LAKE.rz + 3)) ** 2 < 1) continue;
    if (Math.hypot(x + 522, z - 224) < 17 || treeList.some((q) => Math.hypot(q.x - x, q.z - z) < 4.6)) continue;
    plant(pick(r, ['broad', 'broad', 'poplar', 'bush'] as const), x, z, 9.15, range(r, 0.9, 1.4));
  }
  {
    // 凉亭
    const g = batch.get('painted', -522, 224);
    for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.283; g.cyl(-522 + Math.cos(a) * 4, 9.15, 224 + Math.sin(a) * 4, 0.17, 0.17, 3.4, 8, t(0xb03524), false); trees.push({ x: -522 + Math.cos(a) * 4, y: 10.5, z: 224 + Math.sin(a) * 4, r: 0.2, hh: 1.6 }); }
    batch.get('tile', -522, 224).cyl(-522, 12.5, 224, 5.6, 0.1, 2.6, 6, t(0x4c5a52), false);
    g.cyl(-522, 15, 224, 0.3, 0.02, 1, 8, t(0xe0b13a));
  }
  for (let z = -425; z < 580; z += 11) {
    const x = riverX(z) - 60;
    if (net.query(x, z, 14).length) continue;
    plant('broad', x, z, terrain.height(x, z), range(r, 0.8, 1.05));
    if (r() < 0.35) prop('bench', x + 3.4, terrain.height(x + 3.4, z + 4), z + 4, Math.PI / 2);
  }

  // ───────── 山林与乡野 ─────────
  const scatter = (n: number, x0: number, x1: number, z0: number, z1: number, test: (x: number, z: number) => number, types: TreeType[], s0: number, s1: number) => {
    for (let i = 0; i < n; i++) {
      const x = range(r, x0, x1);
      const z = range(r, z0, z1);
      if (r() > test(x, z) || onRoad(x, z, 4.5) || riverDistance(x, z) < riverHalf(z) + 18 || feet.contains(x, z, 2) || inField(x, z)) continue;
      plant(pick(r, types), x, z, terrain.height(x, z), range(r, s0, s1));
    }
  };
  const { x: mx, z: mz, r: mr } = MOUNTAIN;
  scatter(3000, mx - mr, mx + mr, mz - mr, mz + mr, (x, z) => {
    const d = Math.hypot(x - mx, z - mz) / mr;
    return d > 1 ? 0 : smoothstep(0.3, 0.55, noise2(x / 42, z / 42)) * (0.4 + 0.6 * d);
  }, ['pine', 'pine', 'broad'], 0.8, 1.5);
  const H = WORLD_HALF;
  scatter(5200, -H, H, -H, H, (x, z) => {
    const e = Math.max(Math.abs(x), Math.abs(z));
    return e < 945 ? 0 : e < 1000 ? 0.25 : 0.75 * smoothstep(0.25, 0.5, noise2(x / 50, z / 50));
  }, ['pine', 'broad', 'broad'], 0.9, 1.7);
  const cityBox = (x: number, z: number) => x > -735 && x < riverX(z) - 60 && z > -452 && z < 612;
  scatter(5200, -900, 900, -830, 830, (x, z) => (cityBox(x, z) ? 0 : 0.95 * smoothstep(0.62, 0.8, noise2(x / 55 + 3, z / 55)) + 0.02), ['broad', 'broad', 'poplar', 'bush', 'bush'], 0.75, 1.35);

  // 街区内部的零星树木
  for (const b of net.blocks) {
    if (isPark(b.cx, b.cz)) continue;
    for (let i = 0; i < b.area / 420; i++) {
      const p = pick(r, b.polygon);
      const k = range(r, 0.1, 0.92);
      const x = b.cx + (p.x - b.cx) * k;
      const z = b.cz + (p.z - b.cz) * k;
      if (feet.contains(x, z, 2) || onRoad(x, z, 2)) continue;
      plant(pick(r, ['broad', 'bush', 'broad'] as const), x, z, 9.15, range(r, 0.7, 1.1));
    }
  }
  // 能躲人的地方：楼间空地和江边的成片灌木（单独的随机序列，不影响上面的布置）
  const r2 = makeRng(4021);
  const thicket = (x: number, z: number, y: (x: number, z: number) => number) => {
    const n = 3 + Math.floor(r2() * 2);
    const a0 = r2() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.28 + range(r2, -0.3, 0.3);
      const d = i ? range(r2, 0.9, 1.4) : 0.2;
      const bx = x + Math.cos(a) * d;
      const bz = z + Math.sin(a) * d;
      treeList.push({ type: 'bush', x: bx, y: y(bx, bz) - 0.12, z: bz, s: range(r2, 1.05, 1.4), yaw: r2() * 6.28, c: new Color(pick(r2, TINTS.bush)).multiplyScalar(range(r2, 0.85, 1.05)) });
    }
  };
  const clear = (x: number, z: number, d: number) => !treeList.some((q) => q.type !== 'bush' && Math.abs(q.x - x) < d && Math.abs(q.z - z) < d);
  for (const b of net.blocks) {
    if (isPark(b.cx, b.cz)) continue;
    let left = Math.max(2, Math.round(b.area / 1100));
    for (let i = 0; i < left * 8 && left > 0; i++) {
      const p = pick(r2, b.polygon);
      const q = pick(r2, b.polygon);
      const k = range(r2, 0.25, 0.94);
      const m = r2();
      const x = b.cx + (p.x + (q.x - p.x) * m - b.cx) * k;
      const z = b.cz + (p.z + (q.z - p.z) * m - b.cz) * k;
      if (feet.contains(x, z, 1.4) || onRoad(x, z, 1.2) || !clear(x, z, 1.8)) continue;
      thicket(x, z, () => 9.15);
      left--;
    }
  }
  for (let z = -418; z < 575; z += 27) {
    const x = riverX(z) - 57 + range(r2, -1.5, 1.5);
    if (!net.query(x, z, 14).length && clear(x, z, 1.8)) thicket(x, z, (a, b) => terrain.height(a, b));
  }
  // 人行道上的花坛：齐腰高，能蹲在后面
  for (const road of net.roads) {
    if (road.spec.sidewalk < 2 || road.kind === 'lane') continue;
    for (const side of [1, -1]) {
      for (let s = road.trimA + 18.5; s < road.length - road.trimB - 9; s += 26) {
        const p = net.sampleAt(road, s);
        if (p.bridge || r2() < 0.5) continue;
        const q = rightOf(p.tx, p.tz);
        const o = (road.spec.width / 2 + 1.15) * side;
        const x = p.x + q.x * o;
        const z = p.z + q.z * o;
        if (!clear(x, z, 2.1) || props.some((k) => Math.abs(k.x - x) < 2 && Math.abs(k.z - z) < 2)) continue;
        const yaw = Math.atan2(p.tx, p.tz) + Math.PI / 2;
        const y = p.y + 0.15;
        batch.get('concrete', x, z).box(x, y - 0.1, z, 2.8, 1, 0.8, yaw, t(0xd9d2c4));
        batch.get('painted', x, z).box(x, y + 0.88, z, 2.94, 0.1, 0.94, yaw, t(0xa9a295), { bottom: true });
        const g = batch.get('painted', x, z);
        for (const k of [-0.95, -0.32, 0.32, 0.95]) blob(g, x + p.tx * k, y + 0.98, z + p.tz * k, range(r2, 0.36, 0.46), 0.5, 0, t(0x4a6d2c), t(0x93b14c), r2);
        boxes.push({ x, y: y + 0.44, z, hx: 1.4, hy: 0.52, hz: 0.42, q: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, kind: 'prop' });
      }
    }
  }
  // 麦垛
  for (const f of fields) {
    if (f.type !== 'wheat') continue;
    for (let i = 0; i < 3; i++) {
      const lx = range(r, -f.w / 2 + 4, f.w / 2 - 4);
      const lz = range(r, -f.d / 2 + 4, f.d / 2 - 4);
      const x = f.x + lx * Math.cos(f.yaw) + lz * Math.sin(f.yaw);
      const z = f.z - lx * Math.sin(f.yaw) + lz * Math.cos(f.yaw);
      prop('bale', x, terrain.height(x, z), z, r() * 3);
    }
  }
  // 锥桶
  for (const [id, at] of [['r1-e2', 0.18], ['c33-c43', 0.5], ['e3-f1', 0.5]] as const) {
    const road = net.road(id);
    for (let i = 0; i < 6; i++) {
      const p = net.sampleAt(road, road.length * at + i * 3.2);
      const q = rightOf(p.tx, p.tz);
      const o = road.spec.width / 2 - 0.6 - i * 0.22;
      prop('cone', p.x + q.x * o, p.y, p.z + q.z * o, 0);
    }
  }

  // ───────── 实例化 ─────────
  const CH = 260;
  const chunks = new Map<string, { type: string; items: number[] }>();
  treeList.forEach((q, i) => {
    const k = `${q.type}|${Math.floor(q.x / CH)}|${Math.floor(q.z / CH)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = { type: q.type, items: [] }));
    c.items.push(i);
  });
  const geoms = {} as Record<TreeType, [BufferGeometry, BufferGeometry]>;
  for (const ty of ['broad', 'pine', 'poplar', 'bush'] as TreeType[]) geoms[ty] = [treeGeometry(ty, 0), treeGeometry(ty, 1)];
  const treeChunks: TreeChunk[] = [];
  for (const { type, items } of chunks.values()) {
    const [gn, gf] = geoms[type as TreeType];
    const near = new InstancedMesh(gn, mats.foliage, items.length);
    const far = new InstancedMesh(gf, mats.foliage, items.length);
    let cx = 0; let cz = 0;
    items.forEach((ti, i) => {
      const q = treeList[ti];
      _m.compose(_p.set(q.x, q.y, q.z), _q.setFromAxisAngle(UP, q.yaw), _s.setScalar(q.s));
      near.setMatrixAt(i, _m);
      near.setColorAt(i, q.c);
      cx += q.x; cz += q.z;
    });
    far.instanceMatrix = near.instanceMatrix;
    far.instanceColor = near.instanceColor;
    near.computeBoundingSphere();
    far.boundingSphere = near.boundingSphere;
    near.castShadow = true;
    far.castShadow = true;
    near.receiveShadow = far.receiveShadow = true;
    group.add(near, far);
    treeChunks.push({ x: cx / items.length, z: cz / items.length, r: near.boundingSphere!.radius, near, far });
  }

  const pch = new Map<string, Prop[]>();
  for (const p of props) {
    const k = `${p.type}|${Math.floor(p.x / 320)}|${Math.floor(p.z / 320)}`;
    let c = pch.get(k);
    if (!c) pch.set(k, (c = []));
    c.push(p);
  }
  const pgeo = new Map<PropType, BufferGeometry>();
  const small: { mesh: InstancedMesh; x: number; z: number; r: number; max: number }[] = [];
  for (const list of pch.values()) {
    const { type } = list[0];
    let g = pgeo.get(type);
    if (!g) pgeo.set(type, (g = propGeometry(type)));
    const mesh = new InstancedMesh(g, mats.prop, list.length);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    list.forEach((p, i) => {
      p.mesh = mesh;
      p.index = i;
      mesh.setMatrixAt(i, _m.compose(_p.set(p.x, p.y, p.z), _q.setFromAxisAngle(UP, p.yaw), _s.setScalar(1)));
    });
    mesh.computeBoundingSphere();
    mesh.boundingSphere!.radius += 40;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    const bs = mesh.boundingSphere!;
    small.push({ mesh, x: bs.center.x, z: bs.center.z, r: bs.radius, max: type === 'lamp' || type === 'signal' ? 600 : 260 });
  }

  // ───────── 风车与船 ─────────
  const blades: Mesh[] = [];
  {
    const g = new Geo();
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2;
      const u = [-Math.sin(a), Math.cos(a)];
      const w = [Math.cos(a), Math.sin(a)];
      const P = (l: number, s: number, z: number): [number, number, number] => [u[0] * l + w[0] * s, u[1] * l + w[1] * s, z];
      const c = t(0xf4f4f0);
      g.quad(P(1, -0.5, 0.1), P(1, 0.7, 0), P(22, 0.12, 0), P(22, -0.12, 0.05), undefined, c);
      g.quad(P(1, 0.7, 0), P(1, -0.5, 0.1), P(22, -0.12, 0.05), P(22, 0.12, 0), undefined, c);
    }
    g.cyl(0, 0, 0, 0.01, 0.01, 0.01, 3);
    const geo = g.geometry();
    for (const [x, z] of [[1000, -420], [1012, -250], [1004, -90], [1016, 420], [1002, 590], [-1010, 330], [-1004, 500]]) {
      const y = terrain.height(x, z);
      batch.get('painted', x, z).cyl(x, y - 1, z, 1.7, 0.85, 45, 12, t(0xf4f4f0), false);
      batch.get('painted', x, z).box(x, y + 43, z, 2.2, 2.2, 5, x > 0 ? -1.2 : 1.2, t(0xeceae4), { bottom: true });
      const m = new Mesh(geo, mats.painted);
      m.position.set(x + (x > 0 ? -2.6 : 2.6), y + 44.2, z + 1);
      m.rotation.y = x > 0 ? -1.2 : 1.2;
      m.rotation.order = 'YXZ';
      m.castShadow = true;
      m.userData.phase = r() * 6;
      blades.push(m);
      group.add(m);
    }
  }
  const boats: { mesh: Mesh; z: number; v: number; off: number }[] = [];
  for (const [z, v, off, col] of [[-520, 1.6, 10, 0xc4462f], [120, -1.2, -12, 0x2f6f8f], [430, 1.9, 6, 0xd8a13a]] as const) {
    const g = new Geo();
    const hull = t(col);
    const sec: [number, number][] = [[-11, 2.6], [-8, 3], [5, 3], [9, 1.7], [12, 0.1]];
    for (let i = 0; i < sec.length - 1; i++) {
      const [a, wa] = sec[i]; const [b, wb] = sec[i + 1];
      for (const k of [1, -1]) {
        const p: [number, number, number][] = [[wa * 0.7 * k, -0.8, a], [wb * 0.7 * k, -0.8, b], [wb * k, 1.5, b], [wa * k, 1.5, a]];
        if (k > 0) g.quad(p[1], p[0], p[3], p[2], undefined, hull); else g.quad(p[0], p[1], p[2], p[3], undefined, hull);
      }
      g.quad([-wa, 1.2, a], [-wb, 1.2, b], [wb, 1.2, b], [wa, 1.2, a], undefined, t(0xb89a6c));
    }
    g.quad([2.6, -0.8, -11], [-2.6, -0.8, -11], [-2.6, 1.5, -11], [2.6, 1.5, -11], undefined, hull);
    g.box(0, 1.2, -6, 4, 2.6, 5, 0, t(0xf2efe6));
    g.box(0, 3.8, -6, 4.5, 0.25, 5.5, 0, t(0x4b5257), { bottom: true });
    g.box(0, 1.2, 2, 4, 1.2, 6, 0, t(0x8c6a42));
    const m = new Mesh(g.geometry(), mats.painted);
    m.castShadow = true;
    boats.push({ mesh: m, z, v, off });
    group.add(m);
  }

  return {
    group, props, trees, boxes, parked, bushes: treeList.filter((q) => q.type === 'bush').map((q) => ({ x: q.x, z: q.z, r: 1.15 * q.s })),
    update(cam, time, dt) {
      for (const c of treeChunks) {
        const d = Math.hypot(cam.x - c.x, cam.z - c.z) - c.r;
        c.near.visible = d < 150;
        c.far.visible = !c.near.visible;
        c.far.castShadow = d < 320;
      }
      for (const s of small) s.mesh.visible = Math.hypot(cam.x - s.x, cam.z - s.z) - s.r < s.max;
      for (const b of blades) b.rotation.z = b.userData.phase + time * 0.9;
      for (const b of boats) {
        b.z += b.v * dt;
        if (b.z > 760) b.v = -Math.abs(b.v);
        if (b.z < -760) b.v = Math.abs(b.v);
        const d = Math.sign(b.v);
        const x = riverX(b.z) + b.off;
        b.mesh.position.set(x, 0.35 + Math.sin(time + b.off) * 0.08, b.z);
        b.mesh.rotation.y = Math.atan2((riverX(b.z + d * 4) - riverX(b.z)) / 4, d);
        b.mesh.rotation.z = Math.sin(time * 0.8 + b.off) * 0.02;
      }
    },
  };
}

