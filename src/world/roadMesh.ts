import { WIRES } from './wires';
import { ShapeUtils, Vector2 } from 'three';
import { Batcher, type BoxCollider, dirQuat, type RGB, rgb, TriSoup } from '../core/geo';
import { dockGate, INTERCHANGES, riverDistance, riverHalf, WORLD_HALF } from './layout';
import { type Incident, type Node, type Pt, type Road, type RoadNetwork, rightOf, type Sample, STEP } from './network';
import type { Terrain } from './terrain';

type V3 = [number, number, number];
const CURB = 0.15;
const TEX_LEN = 16;
const CONCRETE = rgb(0xb9b4a8);
const CONCRETE_DARK = rgb(0x8f8a80);
const STEEL = rgb(0xc4cad0);
const POST = rgb(0x7c838a);

export interface RoadColliders { asphalt: TriSoup; dirt: TriSoup; boxes: BoxCollider[] }
type RailKind = 'none' | 'barrier' | 'steel' | 'railing';

interface Row { p: Sample; drop: [number, number]; rail: [RailKind, RailKind] }

export function buildRoadMeshes(net: RoadNetwork, terrain: Terrain, batch: Batcher): RoadColliders {
  const out: RoadColliders = { asphalt: new TriSoup(), dirt: new TriSoup(), boxes: [] };
  WIRES.length = 0;
  for (const road of net.roads) buildRoad(net, terrain, batch, out, road);
  for (const node of net.nodes) buildJunction(net, batch, out, node);
  for (const c of net.corners) buildCorner(net, batch, out, c);
  buildBlocks(net, batch, out);
  return out;
}

const at = (p: { x: number; y: number; z: number }, r: { x: number; z: number }, lat: number, dy = 0): V3 =>
  [p.x + r.x * lat, p.y + dy, p.z + r.z * lat];

function buildRoad(net: RoadNetwork, terrain: Terrain, batch: Batcher, out: RoadColliders, road: Road) {
  const { spec, kind } = road;
  const half = spec.width / 2;
  const outer = half + spec.sidewalk;
  const soup = kind === 'dirt' ? out.dirt : out.asphalt;
  const s0 = road.trimA;
  const s1 = road.closed ? road.length : road.length - road.trimB;
  const marked = (node: number) => node >= 0 && spec.sidewalk > 0 && kind !== 'lane' && net.nodes[node].incidents.length > 2;
  const plainA = marked(road.a) ? s0 + 6 : s0;
  const plainB = marked(road.b) ? s1 - 6 : s1;

  // 行：沿路每 4 米一排断面，另外在斑马线分界处加一排
  const cuts = new Set<number>([s0, s1, plainA, plainB]);
  for (let s = Math.ceil(s0 / STEP) * STEP; s < s1; s += STEP) if (s - s0 > 0.6 && s1 - s > 0.6) cuts.add(s);
  const rows: Row[] = [...cuts].sort((a, b) => a - b).map((s) => {
    const p = net.sampleAt(road, s === road.length && road.closed ? 0 : s);
    if (road.closed) p.s = s;
    const r = rightOf(p.tx, p.tz);
    const drop: [number, number] = [0, 0];
    const rail: [RailKind, RailKind] = ['none', 'none'];
    [-1, 1].forEach((side, k) => {
      const ex = p.x + r.x * side * (outer + 1);
      const ez = p.z + r.z * side * (outer + 1);
      drop[k] = p.y - terrain.height(ex, ez);
      rail[k] = railFor(net, terrain, road, p, r, side, drop[k]);
    });
    return { p, drop, rail };
  });

  for (let i = 0; i < rows.length - 1; i++) {
    const A = rows[i];
    const B = rows[i + 1];
    const a = A.p;
    const b = B.p;
    const ra = rightOf(a.tx, a.tz);
    const rb = rightOf(b.tx, b.tz);
    const mx = (a.x + b.x) / 2;
    const mz = (a.z + b.z) / 2;
    const g = (m: string) => batch.get(m, mx, mz);

    // 车道
    const plain = b.s <= plainA + 0.01 || a.s >= plainB - 0.01;
    const aL = at(a, ra, a.clipL);
    const aR = at(a, ra, a.clipR);
    const bL = at(b, rb, b.clipL);
    const bR = at(b, rb, b.clipR);
    if (plain) g('asphalt').quad(aL, aR, bR, bL, worldUv([aL, aR, bR, bL], 8));
    else {
      const u = (c: number) => (c + half) / spec.width;
      g(`road_${kind}`).quad(aL, aR, bR, bL, [u(a.clipL), a.s / TEX_LEN, u(a.clipR), a.s / TEX_LEN, u(b.clipR), b.s / TEX_LEN, u(b.clipL), b.s / TEX_LEN]);
    }
    soup.quad(aL, aR, bR, bL);

    const bridge = a.bridge && b.bridge;
    [-1, 1].forEach((side, k) => {
      const q = (p1: V3, p2: V3, p3: V3, p4: V3, mat: string, uv: number[] | undefined, col: RGB, col2?: RGB) => {
        if (side > 0) g(mat).quad(p1, p2, p3, p4, uv, col, col2);
        else g(mat).quad(p2, p1, p4, p3, uv && [uv[2], uv[3], uv[0], uv[1], uv[6], uv[7], uv[4], uv[5]], col, col2);
      };
      const clipA = side > 0 ? a.clipR : -a.clipL;
      const clipB = side > 0 ? b.clipR : -b.clipL;
      const clipped = clipA < half - 0.02 || clipB < half - 0.02;
      const elevated = bridge || Math.max(A.drop[k], B.drop[k]) > 0.95;
      let e0 = clipA;
      let e1 = clipB;
      let lift = 0;
      if (spec.sidewalk > 0) {
        // 路缘石 + 人行道
        const c0 = at(a, ra, side * half);
        const c1 = at(b, rb, side * half);
        const t0 = at(a, ra, side * (half + 0.05), CURB);
        const t1 = at(b, rb, side * (half + 0.05), CURB);
        q(c0, t0, t1, c1, 'concrete', [0, 0, 0.1, 0, 0.1, 2, 0, 2], CONCRETE_DARK);
        const o0 = at(a, ra, side * outer, CURB);
        const o1 = at(b, rb, side * outer, CURB);
        q(t0, o0, o1, t1, 'sidewalk', [0, a.s / 3, spec.sidewalk / 3, a.s / 3, spec.sidewalk / 3, b.s / 3, 0, b.s / 3], [1, 1, 1]);
        if (side > 0) { soup.quad(c0, t0, t1, c1); soup.quad(t0, o0, o1, t1); } else { soup.quad(t0, c0, c1, t1); soup.quad(o0, t0, t1, o1); }
        e0 = outer; e1 = outer; lift = CURB;
      }
      if (elevated) {
        // 桥梁侧面 / 挡土墙
        const depth = (d: number) => (bridge ? 1.4 : Math.max(0.9, d + 0.9));
        const f0 = at(a, ra, side * e0, lift);
        const f1 = at(b, rb, side * e1, lift);
        const d0 = at(a, ra, side * e0, -depth(A.drop[k]));
        const d1 = at(b, rb, side * e1, -depth(B.drop[k]));
        // 匝道刚开始并入主线的那一段也要有墙，不然两面墙之间留一道缝
        if (!clipped || clipA >= half - 0.02 || clipB >= half - 0.02) {
          q(f0, d0, d1, f1, 'concrete', [a.s / 6, 0, a.s / 6, depth(A.drop[k]) / 6, b.s / 6, depth(B.drop[k]) / 6, b.s / 6, 0], CONCRETE, CONCRETE);
          // 挡土墙要挡得住车，不然能钻进空心的路基里
          if (!bridge) soup.quad(f0, d0, d1, f1);
        }
      } else if (spec.sidewalk > 0) {
        const f0 = at(a, ra, side * e0, lift);
        const f1 = at(b, rb, side * e1, lift);
        q(f0, at(a, ra, side * (e0 + 0.02), -0.8), at(b, rb, side * (e1 + 0.02), -0.8), f1, 'concrete', undefined, CONCRETE_DARK);
      } else if (!clipped) {
        // 土路肩：与地形共用一张地表贴图，接缝自然
        const s0a = at(a, ra, side * e0, -0.01);
        const s1a = at(b, rb, side * e1, -0.01);
        const m0 = at(a, ra, side * (e0 + 1.1), -0.09);
        const m1 = at(b, rb, side * (e1 + 1.1), -0.09);
        const o0 = at(a, ra, side * (e0 + 3.8), -0.75);
        const o1 = at(b, rb, side * (e1 + 3.8), -0.75);
        q(s0a, m0, m1, s1a, 'ground', groundUv([s0a, m0, m1, s1a]), [1, 1, 1]);
        q(m0, o0, o1, m1, 'ground', groundUv([m0, o0, o1, m1]), [1, 1, 1]);
        if (side > 0) { soup.quad(s0a, m0, m1, s1a); soup.quad(m0, o0, o1, m1); } else { soup.quad(m0, s0a, s1a, m1); soup.quad(o0, m0, m1, o1); }
      }
      const rail = A.rail[k] === B.rail[k] ? A.rail[k] : A.rail[k] === 'none' || B.rail[k] === 'none' ? 'none' : A.rail[k];
      if (rail !== 'none') {
        const inset = rail === 'railing' ? -0.25 : rail === 'barrier' ? -0.2 : 0.35;
        addRail(batch, out, rail, at(a, ra, side * (e0 + inset), lift), at(b, rb, side * (e1 + inset), lift), side, i);
      }
    });

    // 桥头：路基的断面用桥台封住
    for (const [row, r, flip] of [[A, ra, false], [B, rb, true]] as const) {
      const other = rows[flip ? i + 2 : i - 1];
      if (!bridge || !other || (row.p.bridge && other.p.bridge)) continue;
      const deep = Math.max(1.5, ...row.drop, ...[-0.7, -0.35, 0, 0.35, 0.7].map((k) => row.p.y - terrain.height(row.p.x + r.x * outer * k, row.p.z + r.z * outer * k))) + 0.9;
      const w0 = at(row.p, r, -outer, -0.03); const w1 = at(row.p, r, outer, -0.03);
      const w2 = at(row.p, r, outer, -deep); const w3 = at(row.p, r, -outer, -deep);
      const uv = [0, 0, outer / 3, 0, outer / 3, deep / 6, 0, deep / 6];
      if (flip) g('concrete').quad(w1, w0, w3, w2, uv, CONCRETE, CONCRETE_DARK); else g('concrete').quad(w0, w1, w2, w3, uv, CONCRETE, CONCRETE_DARK);
      soup.quad(w0, w1, w2, w3);
    }
    if (bridge) {
      const u = (p: Sample, r: { x: number; z: number }, l: number) => at(p, r, l, -1.4);
      const w = outer;
      g('concrete').quad(u(b, rb, -w), u(b, rb, w), u(a, ra, w), u(a, ra, -w), [0, b.s / 6, w / 3, b.s / 6, w / 3, a.s / 6, 0, a.s / 6], CONCRETE_DARK);
    }
    // 中央隔离墩
    if (kind === 'highway') addRail(batch, out, 'barrier', at(a, ra, 0), at(b, rb, 0), 0, i);
  }

  // 桥墩
  for (let s = 14; s < road.length; s += 26) {
    const p = net.sampleAt(road, s);
    if (!p.bridge || p.y - 1.4 < 2 || riverDistance(p.x, p.z) > riverHalf(p.z) + 10) continue;
    const yaw = Math.atan2(p.tx, p.tz);
    const r = rightOf(p.tx, p.tz);
    const g = batch.get('concrete', p.x, p.z);
    g.box(p.x, p.y - 2.3, p.z, outer * 1.75, 0.95, 2.2, yaw, CONCRETE);
    for (const k of outer > 11 ? [-0.55, 0, 0.55] : [-0.5, 0.5]) {
      const x = p.x + r.x * outer * k; const z = p.z + r.z * outer * k;
      g.cyl(x, -7, z, 1.15, 1.05, p.y + 4.8, 10, CONCRETE, false);
      // 船和游泳的人会碰到
      const h = (p.y - 2 + 7) / 2;
      out.boxes.push({ x, y: h - 7, z, hx: 0.98, hy: h, hz: 0.98, q: dirQuat(p.tx, 0, p.tz), kind: 'building' });
    }
  }
  // 高速跨过乡道的桥洞：路两边各一排桥墩
  if (kind === 'highway') for (const c of INTERCHANGES) {
    const hit = net.query(c.x, c.z, 60).filter((h) => h.road === road).sort((a, b) => a.dist - b.dist)[0];
    for (const d of hit ? [-11.5, 11.5] : []) {
      const p = net.sampleAt(road, (hit.s + d + road.length) % road.length);
      const r = rightOf(p.tx, p.tz);
      const yaw = Math.atan2(p.tx, p.tz);
      const g = batch.get('concrete', p.x, p.z);
      g.box(p.x, p.y - 1.85, p.z, outer * 1.8, 0.95, 1.5, yaw, CONCRETE, { bottom: true });
      for (const k of [-0.72, -0.24, 0.24, 0.72]) {
        const x = p.x + r.x * outer * k; const z = p.z + r.z * outer * k;
        const y = terrain.height(x, z) - 0.6;
        const h = p.y - 2.3 - y;
        g.cyl(x, y, z, 0.62, 0.58, h, 12, CONCRETE, false);
        out.boxes.push({ x, y: y + h / 2, z, hx: 0.55, hy: h / 2, hz: 0.55, q: dirQuat(p.tx, 0, p.tz), kind: 'building' });
      }
    }
  }
  if (road.bridgeStyle === 'cable') cableBridge(net, batch, out, road);
  if (road.bridgeStyle === 'truss') trussBridge(net, batch, out, road);
}

function railFor(net: RoadNetwork, terrain: Terrain, road: Road, p: Sample, r: { x: number; z: number }, side: number, drop: number): RailKind {
  const { kind, spec } = road;
  const outer = spec.width / 2 + spec.sidewalk;
  if ((side > 0 ? p.clipR : -p.clipL) < spec.width / 2 - 0.02) return 'none';
  const ex = p.x + r.x * side * (outer + 0.5);
  const ez = p.z + r.z * side * (outer + 0.5);
  for (const h of net.query(ex, ez, 15)) {
    if (h.road === road) continue;
    if (Math.abs(h.lateral) < h.road.spec.width / 2 + h.road.spec.sidewalk + 0.6 && Math.abs(h.y - p.y) < 2.6) return 'none';
  }
  const below = p.y - terrain.height(p.x + r.x * side * (outer + 11), p.z + r.z * side * (outer + 11));
  if (p.bridge) return spec.sidewalk > 0 ? 'railing' : 'barrier';
  if (spec.sidewalk > 0 && dockGate(ex, ez, 0.6)) return 'none';
  if (spec.sidewalk > 0) return riverDistance(ex + r.x * side * 14, ez + r.z * side * 14) < riverHalf(ez) + 26 ? 'railing' : 'none';
  if (kind === 'highway') return drop > 1.3 ? 'barrier' : 'steel';
  if (kind === 'ramp') return drop > 1.1 ? 'barrier' : below > 1.6 ? 'steel' : 'none';
  if (kind === 'mountain') return below > 1.5 ? 'steel' : 'none';
  return below > 2.6 ? 'steel' : 'none';
}

function addRail(batch: Batcher, out: RoadColliders, kind: RailKind, a: V3, b: V3, side: number, i: number) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.05) return;
  const rx = -dz / Math.hypot(dx, dz);
  const rz = dx / Math.hypot(dx, dz);
  const mx = (a[0] + b[0]) / 2;
  const mz = (a[2] + b[2]) / 2;
  const o = (p: V3, lat: number, h: number): V3 => [p[0] + rx * lat, p[1] + h, p[2] + rz * lat];
  const g = batch.get('concrete', mx, mz);
  const metal = batch.get('metal', mx, mz);
  let h = 0.92;
  if (kind === 'barrier') {
    // 新泽西护栏断面
    const prof: [number, number][] = [[0.32, 0], [0.2, 0.3], [0.1, h], [-0.1, h], [-0.2, 0.3], [-0.32, 0]];
    for (let k = 0; k < prof.length - 1; k++) {
      const [l0, h0] = prof[k];
      const [l1, h1] = prof[k + 1];
      g.quad(o(b, l0, h0), o(b, l1, h1), o(a, l1, h1), o(a, l0, h0), [len / 4, h0 / 3, len / 4, h1 / 3, 0, h1 / 3, 0, h0 / 3], CONCRETE);
    }
  } else if (kind === 'steel') {
    h = 0.8;
    const prof: [number, number][] = [[0, 0.42], [0.06, 0.52], [0, 0.6], [0.06, 0.68], [0, 0.78]];
    for (let k = 0; k < prof.length - 1; k++) {
      for (const f of [1, -1]) {
        const [l0, h0] = prof[k];
        const [l1, h1] = prof[k + 1];
        const A = o(a, l0 * -side + f * 0.012, h0); const B = o(a, l1 * -side + f * 0.012, h1);
        const C = o(b, l1 * -side + f * 0.012, h1); const D = o(b, l0 * -side + f * 0.012, h0);
        if (f > 0) metal.quad(D, C, B, A, undefined, STEEL); else metal.quad(A, B, C, D, undefined, STEEL);
      }
    }
    metal.box(a[0] + rx * side * 0.09, a[1] - 0.4, a[2] + rz * side * 0.09, 0.1, 1.18, 0.14, Math.atan2(dx, dz), POST);
  } else {
    h = 1.05;
    metal.beam(o(a, 0, h), o(b, 0, h), 0.12, 0.09, POST);
    for (const k of [0.25, 0.52, 0.78]) metal.beam(o(a, 0, k), o(b, 0, k), 0.05, 0.05, POST);
    metal.box(a[0], a[1], a[2], 0.13, h, 0.13, Math.atan2(dx, dz), i % 4 === 0 ? CONCRETE : POST);
  }
  const hh = kind === 'railing' ? 0.75 : 0.62;
  out.boxes.push({ x: mx, y: (a[1] + b[1]) / 2 + hh - 0.1, z: mz, hx: kind === 'barrier' ? 0.2 : 0.1, hy: hh, hz: len / 2 + 0.06, q: dirQuat(dx, dy, dz), kind: 'rail' });
}

// ───────────────────────── 路口 ─────────────────────────

function buildJunction(net: RoadNetwork, batch: Batcher, out: RoadColliders, node: Node) {
  const inc = node.incidents;
  if (!inc.length) return;
  const ring: V3[] = [];
  inc.forEach((it) => {
    const h = it.road.spec.width / 2;
    const l = net.edgePoint(it, -1, h);
    const r = net.edgePoint(it, 1, h);
    ring.push([l.x, l.y, l.z], [r.x, r.y, r.z]);
    const c = net.corners.find((k) => k.node === node && k.from === it)!;
    for (let k = 1; k < c.inner.length - 1; k++) ring.push([c.inner[k].x, c.inner[k].y, c.inner[k].z]);
  });
  const dirt = inc.every((i) => i.road.kind === 'dirt');
  const g = batch.get(dirt ? 'dirtPlain' : 'asphalt', node.x, node.z);
  const soup = dirt ? out.dirt : out.asphalt;
  const c: V3 = [node.x, node.y, node.z];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    // 俯视顺时针（z 向下）→ 朝上的面需要反向
    const p = [c, b, a];
    const ids = p.map((v) => g.v(v[0], v[1], v[2], 0, 1, 0, v[0] / 8, v[2] / 8));
    g.tri(ids[0], ids[1], ids[2]);
    soup.tri(p[0], p[1], p[2]);
  }
  for (const it of inc) markings(net, batch, node, it);
}

/** 斑马线与停止线 */
function markings(net: RoadNetwork, batch: Batcher, node: Node, it: Incident) {
  const { road } = it;
  if (road.spec.sidewalk === 0 || road.kind === 'lane' || node.incidents.length < 3) return;
  const half = road.spec.width / 2;
  const g = batch.get('marking', node.x, node.z);
  const along = (d: number) => {
    const s = it.atStart ? road.trimA + d : road.length - road.trimB - d;
    const p = net.sampleAt(road, s);
    const k = it.atStart ? 1 : -1;
    return { p, r: rightOf(p.tx * k, p.tz * k) };
  };
  const strip = (d0: number, d1: number, l0: number, l1: number) => {
    const A = along(d0);
    const B = along(d1);
    g.quad(at(A.p, A.r, l0, 0.012), at(A.p, A.r, l1, 0.012), at(B.p, B.r, l1, 0.012), at(B.p, B.r, l0, 0.012));
  };
  for (let l = -half + 0.5; l < half - 0.5; l += 0.95) strip(0.7, 3.9, l, l + 0.48);
  strip(4.9, 5.35, -half + 0.3, -0.12);
}

function buildCorner(net: RoadNetwork, batch: Batcher, out: RoadColliders, c: RoadNetwork['corners'][number]) {
  const { inner, outer, node } = c;
  const soup = out.asphalt;
  if (node.incidents.length < 2) return;
  const v = (p: Pt, dy = 0): V3 => [p.x, p.y + dy, p.z];
  if (c.sidewalk) {
    const side = batch.get('sidewalk', node.x, node.z);
    const conc = batch.get('concrete', node.x, node.z);
    for (let i = 0; i < inner.length - 1; i++) {
      const a = v(inner[i]); const b = v(inner[i + 1]);
      const at0 = v(inner[i], CURB); const bt = v(inner[i + 1], CURB);
      const ao = v(outer[i], CURB); const bo = v(outer[i + 1], CURB);
      conc.quad(a, b, bt, at0, undefined, CONCRETE_DARK);
      side.quad(at0, bt, bo, ao, worldUv([at0, bt, bo, ao], 3));
      conc.quad(ao, bo, v(outer[i + 1], -0.8), v(outer[i], -0.8), undefined, CONCRETE_DARK);
      soup.quad(a, b, bt, at0);
      soup.quad(at0, bt, bo, ao);
    }
  } else {
    // 乡道路口的土路肩
    const g = batch.get('ground', node.x, node.z);
    const hf = c.from.road.spec.width / 2 + 3.8;
    const ht = c.to.road.spec.width / 2 + 3.8;
    const p = net.edgePoint(c.from, 1, hf);
    const q = net.edgePoint(c.to, -1, ht);
    const n = inner.length - 1;
    const far: V3[] = inner.map((e, i) => {
      // 从内圈沿“远离路口中心”的方向外推
      const t = i / n;
      const lx = p.x + (q.x - p.x) * t;
      const lz = p.z + (q.z - p.z) * t;
      let dx = e.x - node.x;
      let dz = e.z - node.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      const w = Math.sin(t * Math.PI);
      return [lx * (1 - w) + (e.x + dx * 3.8) * w, e.y - 0.75, lz * (1 - w) + (e.z + dz * 3.8) * w];
    });
    for (let i = 0; i < n; i++) {
      const a = v(inner[i], -0.01); const b = v(inner[i + 1], -0.01);
      g.quad(a, b, far[i + 1], far[i], groundUv([a, b, far[i + 1], far[i]]));
      soup.quad(a, b, far[i + 1], far[i]);
    }
  }
}

function buildBlocks(net: RoadNetwork, batch: Batcher, out: RoadColliders) {
  for (const b of net.blocks) {
    const g = batch.get('ground', b.cx, b.cz);
    const pts = b.polygon.map((p) => new Vector2(p.x, p.z));
    const tris = ShapeUtils.triangulateShape(pts, []);
    const ids = b.polygon.map((p) => {
      const uv = groundUv([[p.x, 0, p.z]]);
      return g.v(p.x, p.y + CURB, p.z, 0, 1, 0, uv[0], uv[1]);
    });
    for (const [i, j, k] of tris) {
      const p = b.polygon[i]; const q = b.polygon[j]; const r = b.polygon[k];
      const up = (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x) < 0;
      const o = up ? [i, j, k] : [i, k, j];
      g.tri(ids[o[0]], ids[o[1]], ids[o[2]]);
      const w = o.map((n): V3 => [b.polygon[n].x, b.polygon[n].y + CURB, b.polygon[n].z]);
      out.asphalt.tri(w[0], w[1], w[2]);
    }
  }
}

// ───────────────────────── 特色桥梁 ─────────────────────────

function cableBridge(net: RoadNetwork, batch: Batcher, out: RoadColliders, road: Road) {
  const WHITE = rgb(0xeeeae0);
  const RED = rgb(0xd8402b);
  const lat = road.spec.width / 2 + road.spec.sidewalk + 0.9;
  // 拉索只锚在桥身上，离两头路口都留出一段
  const from = road.trimA + 9;
  const to = road.length - road.trimB - 9;
  const mid = (from + to) / 2;
  const reach = (to - from) / 2;
  const tower = reach * 0.42;
  for (const sgn of [-1, 1]) {
    const s = mid + sgn * tower;
    const p = net.sampleAt(road, s);
    const r = rightOf(p.tx, p.tz);
    const yaw = Math.atan2(p.tx, p.tz);
    const g = batch.get('painted', p.x, p.z);
    const top = p.y + 46;
    WIRES.push({ x: p.x, z: p.z, tx: p.tx, tz: p.tz, span: Math.max(reach - tower, tower), half: lat + 7, top: top + 2, deck: p.y });
    for (const k of [-1, 1]) {
      // 向内收拢的 A 形塔柱
      const foot: V3 = [p.x + r.x * lat * k, -7, p.z + r.z * lat * k];
      const deck: V3 = [p.x + r.x * lat * k, p.y + 8, p.z + r.z * lat * k];
      const head: V3 = [p.x + r.x * lat * 0.34 * k, top, p.z + r.z * lat * 0.34 * k];
      g.beam(foot, deck, 2.6, 2.2, WHITE);
      g.beam(deck, head, 2.2, 1.8, WHITE);
      out.boxes.push({ x: foot[0], y: p.y + 1, z: foot[2], hx: 1.1, hy: 8, hz: 1.3, q: dirQuat(p.tx, 0, p.tz), kind: 'building' });
      { const h = (p.y - 7 + 7) / 2; out.boxes.push({ x: foot[0], y: h - 7, z: foot[2], hx: 1.1, hy: h, hz: 1.3, q: dirQuat(p.tx, 0, p.tz), kind: 'building' }); }
      for (let c = 1; c <= 9; c++) {
        for (const d of [-1, 1]) {
          const t = s + d * (d === sgn ? (reach - tower) * (0.16 + 0.84 * (c / 9)) : (tower - 1.5) * (0.24 + 0.76 * (c / 9)));
          const e = net.sampleAt(road, t);
          const er = rightOf(e.tx, e.tz);
          const h = 0.42 + 0.56 * (c / 9);
          const from: V3 = [deck[0] + (head[0] - deck[0]) * h, deck[1] + (head[1] - deck[1]) * h, deck[2] + (head[2] - deck[2]) * h];
          g.beam(from, [e.x + er.x * (lat - 1) * k, e.y + 0.4, e.z + er.z * (lat - 1) * k], 0.12, 0.12, WHITE);
        }
      }
    }
    g.box(p.x, p.y + 11, p.z, lat * 2 - 3, 1.6, 1.7, yaw, WHITE, { bottom: true });
    g.box(p.x, top - 1.5, p.z, lat * 0.68 + 2, 3.4, 2.4, yaw, RED, { bottom: true });
    g.box(p.x, p.y - 3.2, p.z, lat * 2 + 2, 1.7, 2.4, yaw, WHITE, { bottom: true });
  }
}

function trussBridge(net: RoadNetwork, batch: Batcher, out: RoadColliders, road: Road) {
  const C = rgb(0x4f6b5c);
  const D = rgb(0x42594d);
  const lat = road.spec.width / 2 + road.spec.sidewalk + 0.45;
  const n = 14;
  const s0 = road.length / 2 - 54;
  const pts = Array.from({ length: n + 1 }, (_, i) => {
    const p = net.sampleAt(road, s0 + (i * 108) / n);
    return { p, r: rightOf(p.tx, p.tz) };
  });
  const h = (i: number) => 5.6 + 3.4 * Math.sin((i / n) * Math.PI);
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const g = batch.get('painted', a.p.x, a.p.z);
    for (const k of [-1, 1]) {
      const A0 = at(a.p, a.r, lat * k, -0.2); const B0 = at(b.p, b.r, lat * k, -0.2);
      const A1 = at(a.p, a.r, lat * k, i === 0 ? 0.6 : h(i)); const B1 = at(b.p, b.r, lat * k, i === n - 1 ? 0.6 : h(i + 1));
      g.beam(A0, B0, 0.4, 0.7, C);
      g.beam(A1, B1, 0.42, 0.45, C);
      if (i > 0) g.beam(A0, A1, 0.3, 0.3, C);
      if (i > 0 && i < n - 1) { if (i < n / 2) g.beam(A1, B0, 0.2, 0.22, D); else g.beam(A0, B1, 0.2, 0.22, D); }
      if (i > 0 && i % 2 === 0) out.boxes.push({ x: A0[0], y: a.p.y + 2, z: A0[2], hx: 0.2, hy: 2.4, hz: 0.2, q: dirQuat(a.p.tx, 0, a.p.tz), kind: 'building' });
    }
    if (i > 0) g.beam(at(a.p, a.r, -lat, h(i)), at(a.p, a.r, lat, h(i)), 0.3, 0.4, C);
    if (i > 0 && i < n - 1) g.beam(at(a.p, a.r, -lat, h(i)), at(b.p, b.r, lat, h(i + 1)), 0.14, 0.14, D);
  }
}

// ───────────────────────── 贴图坐标 ─────────────────────────

export function groundUv(pts: readonly (readonly number[])[]) {
  const o: number[] = [];
  for (const p of pts) o.push((p[0] + WORLD_HALF) / (WORLD_HALF * 2), 1 - (p[2] + WORLD_HALF) / (WORLD_HALF * 2));
  return o;
}
function worldUv(pts: readonly (readonly number[])[], size: number) {
  const o: number[] = [];
  for (const p of pts) o.push(p[0] / size, p[2] / size);
  return o;
}
