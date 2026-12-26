import { Batcher, type BoxCollider, type CylCollider, type Geo, type RGB, rgb, yawQuat } from '../core/geo';
import { makeRng, pick, range, type Rng, smoothstep } from '../core/math';
import { CITY_Y, riverX } from './layout';
import { type Road, type RoadNetwork, rightOf } from './network';
import type { Terrain } from './terrain';
import { Footprints } from './footprints';
import { type Lamp, LAMP_TINT } from './nightmap';
import { isPark } from './textures';

type V3 = [number, number, number];
const BAY = 3.2;
const FLOOR = 3.3;
const SHOP_H = 4;

export interface BuildingOut { boxes: BoxCollider[]; cyls: CylCollider[]; feet: Footprints; stadium: { x: number; z: number }; tower: { x: number; z: number }; /** 店里漏到街上的光 */ lamps: Lamp[] }

const tint = (hex: number, k = 1): RGB => { const c = rgb(hex); return [c[0] * k, c[1] * k, c[2] * k]; };
const ROOF = [0x8f8b84, 0xa39c90, 0x7d7a76, 0x9a8f80, 0x7a8288].map((c) => tint(c));

class Builder {
  /** near：近处才画的小构件 */
  constructor(readonly batch: Batcher, readonly near: Batcher, readonly out: BuildingOut, readonly r: Rng) {}

  collide(x: number, y: number, z: number, w: number, h: number, d: number, yaw: number) {
    this.out.boxes.push({ x, y: y + h / 2 - 1, z, hx: w / 2, hy: h / 2 + 1, hz: d / 2, q: yawQuat(yaw), kind: 'building' });
  }

  /** 四面楼体，贴图按开间和楼层对齐 */
  walls(mat: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, col: RGB, floors = Math.max(1, Math.round(h / FLOOR))) {
    const g = this.batch.get(mat, x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const a = w / 2;
    const b = d / 2;
    const u0 = Math.floor(this.r() * 8) / 8;
    const v0 = Math.floor(this.r() * 8) / 8;
    const uw = Math.max(1, Math.round(w / BAY)) / 8;
    const ud = Math.max(1, Math.round(d / BAY)) / 8;
    const v1 = v0 + floors / 8;
    const lo: RGB = [col[0] * 0.72, col[1] * 0.72, col[2] * 0.74];
    const f = (q0: V3, q1: V3, q2: V3, q3: V3, u: number) => g.quad(q0, q1, q2, q3, [u0, v0, u0 + u, v0, u0 + u, v1, u0, v1], lo, col);
    f(p(-a, 0, b), p(a, 0, b), p(a, h, b), p(-a, h, b), uw);
    f(p(a, 0, -b), p(-a, 0, -b), p(-a, h, -b), p(a, h, -b), uw);
    f(p(a, 0, b), p(a, 0, -b), p(a, h, -b), p(a, h, b), ud);
    f(p(-a, 0, -b), p(-a, 0, b), p(-a, h, b), p(-a, h, -b), ud);
    return u0 * 8;
  }
  /** 立面上真正凸出来的东西：阳台、空调外机、落水管、檐口 */
  dress(mat: string, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, col: RGB, floors: number, u0: number) {
    const r = makeRng(Math.round(x * 13.7) ^ Math.round(z * 91.3));
    const g = this.near.get('concrete', x, z);
    const m = this.near.get('painted', x, z);
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    const fh = h / floors;
    const trim: RGB = [Math.min(1, col[0] * 1.12), Math.min(1, col[1] * 1.1), Math.min(1, col[2] * 1.05)];
    const glass = r() < 0.4;
    for (const [fw, fd, turn] of [[w, d, 0], [w, d, Math.PI], [d, w, Math.PI / 2], [d, w, -Math.PI / 2]] as const) {
      const cc = Math.cos(yaw + turn); const ss = Math.sin(yaw + turn);
      // 面内坐标：右、上、外
      const at = (lx: number, out: number): [number, number] => [x + lx * cc + (fd / 2 + out) * ss, z - lx * ss + (fd / 2 + out) * cc];
      const bays = Math.max(1, Math.round(fw / BAY));
      const bw = fw / bays;
      if (mat === 'facade_resid') for (let i = 0; i < bays; i++) for (let j = 0; j < floors; j++) {
        const lx = -fw / 2 + (i + 0.5) * bw;
        const fy = y + j * fh;
        if ((u0 + i) % 2 === 0) {
          if (Math.abs(turn) === Math.PI / 2 && r() < 0.5) continue;
          const [bx, bz] = at(lx + 0.05, 0.5);
          g.box(bx, fy + 0.1, bz, bw - 0.25, 0.16, 1.05, yaw + turn, trim, { bottom: true });
          const [px, pz] = at(lx + 0.05, 0.99);
          m.box(px, fy + 0.26, pz, bw - 0.25, glass ? 0.86 : 0.78, 0.05, yaw + turn, glass ? [0.12, 0.17, 0.19] : trim);
          m.box(px, fy + 1.12, pz, bw - 0.2, 0.06, 0.1, yaw + turn, tint(0x55585c), { bottom: true });
          for (const e of [-1, 1]) { const [ex, ez] = at(lx + 0.05 + e * (bw / 2 - 0.16), 0.5); m.box(ex, fy + 0.26, ez, 0.05, 0.86, 0.95, yaw + turn, glass ? [0.12, 0.17, 0.19] : trim); }
          if (r() < 0.3) { const [qx, qz] = at(lx + (r() - 0.5) * 1.3, 0.7); m.box(qx, fy + 0.26, qz, 0.5, 0.9 + r() * 0.35, 0.3, yaw + turn, tint(pick(r, [0x4e7a38, 0x5d8b3f, 0xb8562f]))); }
          else if (r() < 0.35) { const [qx, qz] = at(lx, 1.08); m.box(qx, fy + 0.92, qz, bw * 0.55, 0.18, 0.2, yaw + turn, tint(0x7a4a34)); m.box(qx, fy + 1.1, qz, bw * 0.5, 0.2, 0.24, yaw + turn, tint(pick(r, [0x5d8b3f, 0xb8443f, 0xd8a03a, 0x8a5a9c]))); }
        } else if (r() < 0.42) {
          const [qx, qz] = at(lx + bw * 0.3, 0.2);
          m.box(qx, fy + 0.22, qz, 0.82, 0.56, 0.34, yaw + turn, tint(0xdeddd6), { bottom: true });
          const [ox, oz] = at(lx + bw * 0.3 - 0.12, 0.385);
          m.box(ox, fy + 0.29, oz, 0.42, 0.42, 0.02, yaw + turn, tint(0x3a3d40));
        }
      }
      if (mat === 'facade_office') for (let i = 0; i <= bays; i++) { const [px, pz] = at(-fw / 2 + i * bw, 0.1); g.box(px, y, pz, 0.34, h, 0.26, yaw + turn, trim, { top: false }); }
      if (mat === 'facade_glass') for (let i = 0; i <= bays; i += 2) { const [px, pz] = at(-fw / 2 + Math.min(i, bays) * bw, 0.14); m.box(px, y, pz, 0.12, h, 0.3, yaw + turn, tint(0xc9d2d8), { top: false }); }
      if (mat === 'facade_plaster' || mat === 'facade_brick') { const [px, pz] = at(fw / 2 - 0.22, 0.09); m.box(px, y, pz, 0.12, h, 0.12, yaw + turn, tint(0x6a5a4c), { top: false }); }
    }
    if (mat !== 'facade_glass' && mat !== 'facade_plaster') { g.box(x, y + h - 0.34, z, w + 0.55, 0.34, d + 0.55, yaw, trim, { bottom: true }); g.box(x, y + h - 0.52, z, w + 0.28, 0.2, d + 0.28, yaw, [trim[0] * 0.8, trim[1] * 0.8, trim[2] * 0.8], { bottom: true }); }
    void c; void s;
  }
  /** 临街一面的遮阳棚与竖招牌 */
  street(x: number, y: number, z: number, w: number, d: number, yaw: number, tall: number) {
    const r = makeRng(Math.round(x * 7.1) ^ Math.round(z * 53.9));
    const m = this.near.get('painted', x, z);
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + (d / 2 + lz) * s, y + ly, z - lx * s + (d / 2 + lz) * c];
    const n = Math.max(1, Math.round(w / 4));
    const sw = w / n;
    for (let i = 0; i < n; i++) {
      const l = -w / 2 + i * sw + 0.12;
      if (r() < 0.5) {
        const [a, b] = pick(r, [[0xc23b2c, 0xf3eee2], [0x2f6b57, 0xf0ead8], [0x27466b, 0xf1ece0], [0xd98f2b, 0xf6efdf], [0x7b2f3c, 0x7b2f3c]]).map((q) => tint(q));
        const k = 9; const cw = (sw - 0.24) / k; const o = range(r, 0.95, 1.3);
        for (let q = 0; q < k; q++) {
          const col = q % 2 ? a : b; const x0 = l + q * cw; const x1 = x0 + cw;
          m.quad(p(x0, 2.34, o), p(x1, 2.34, o), p(x1, 2.78, 0.04), p(x0, 2.78, 0.04), undefined, col);
          m.quad(p(x1, 2.32, o), p(x0, 2.32, o), p(x0, 2.76, 0.04), p(x1, 2.76, 0.04), undefined, [col[0] * 0.5, col[1] * 0.5, col[2] * 0.5]);
          m.quad(p(x0, 2.14, o), p(x1, 2.14, o), p(x1, 2.34, o), p(x0, 2.34, o), undefined, col);
        }
        for (const q of [l + 0.03, l + sw - 0.27]) m.beam(p(q, 2.3, o - 0.03), p(q, 2.3, 0), 0.03, 0.03, tint(0x3a3d40));
      }
      if (tall > 4 && r() < 0.3) {
        const k = Math.floor(r() * 8); const px = -w / 2 + i * sw; const h = Math.min(3.6, tall - 0.5); const y0 = 4.5;
        const b = this.near.get('blade', x, z);
        const u = k / 8; const uv = [u, 0, u + 0.125, 0, u + 0.125, 1, u, 1];
        b.quad(p(px + 0.09, y0, 1.1), p(px + 0.09, y0, 0.2), p(px + 0.09, y0 + h, 0.2), p(px + 0.09, y0 + h, 1.1), uv);
        b.quad(p(px - 0.09, y0, 0.2), p(px - 0.09, y0, 1.1), p(px - 0.09, y0 + h, 1.1), p(px - 0.09, y0 + h, 0.2), uv);
        const e = p(px, y0 - 0.05, 0.65);
        m.box(e[0], e[1], e[2], 0.16, h + 0.1, 0.98, yaw, tint(0x2c2e31), { bottom: true });
        for (const q of [0.4, h - 0.4]) m.beam(p(px, y0 + q, 0.2), p(px, y0 + q, 0), 0.05, 0.05, tint(0x3a3d40));
      }
    }
  }
  shops(x: number, y: number, z: number, w: number, d: number, yaw: number) {
    const g = this.batch.get('shop', x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const a = w / 2;
    const b = d / 2;
    const f = (q0: V3, q1: V3, q2: V3, q3: V3, len: number) => {
      const n = Math.max(1, Math.round(len / 4));
      const u = Math.floor(this.r() * 8) / 8;
      const v = this.r() < 0.5 ? 0 : 0.5;
      g.quad(q0, q1, q2, q3, [u, v + 0.004, u + n / 8, v + 0.004, u + n / 8, v + 0.496, u, v + 0.496]);
    };
    const h = SHOP_H;
    for (let i = 0, n = Math.max(1, Math.round(w / 9)); i < n; i++) { const q = p(-a + ((i + 0.5) * w) / n, 0, b + 1.3); this.out.lamps.push({ x: q[0], y: q[1], z: q[2], h: 2.1, color: LAMP_TINT.shop, r: 8.5, glow: 0 }); }
    f(p(-a, 0, b), p(a, 0, b), p(a, h, b), p(-a, h, b), w);
    f(p(a, 0, -b), p(-a, 0, -b), p(-a, h, -b), p(a, h, -b), w);
    f(p(a, 0, b), p(a, 0, -b), p(a, h, -b), p(a, h, b), d);
    f(p(-a, 0, -b), p(-a, 0, b), p(-a, h, b), p(-a, h, -b), d);
  }
  roof(x: number, y: number, z: number, w: number, d: number, yaw: number, col: RGB, clutter = true) {
    const { r } = this;
    const g = this.batch.get('concrete', x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (lx: number, lz: number): [number, number] => [x + lx * c + lz * s, z - lx * s + lz * c];
    g.box(x, y - 0.02, z, w, 0.05, d, yaw, col, { uvScale: 1 / 6 });
    const pw = 0.35;
    for (const [lx, lz, bw, bd] of [[0, d / 2 - pw / 2, w, pw], [0, -d / 2 + pw / 2, w, pw], [w / 2 - pw / 2, 0, pw, d - pw * 2], [-w / 2 + pw / 2, 0, pw, d - pw * 2]]) {
      const [px, pz] = at(lx, lz);
      g.box(px, y, pz, bw, 0.9, bd, yaw, [col[0] * 1.15, col[1] * 1.15, col[2] * 1.15]);
    }
    if (!clutter) return;
    const m = this.batch.get('metal', x, z);
    const n = Math.floor(range(r, 1, 4));
    for (let i = 0; i < n; i++) {
      const [px, pz] = at(range(r, -w / 2 + 2.5, w / 2 - 2.5), range(r, -d / 2 + 2.5, d / 2 - 2.5));
      if (r() < 0.6) m.box(px, y, pz, range(r, 1.4, 3), range(r, 0.9, 1.6), range(r, 1.2, 2.2), yaw, tint(0xaeb4b8));
      else { m.cyl(px, y + 0.7, pz, 1.05, 1.05, 2, 10, tint(pick(r, [0x9fb7c4, 0xc9c2b4]))); m.box(px, y, pz, 1.5, 0.7, 1.5, yaw, tint(0x6c6f72)); }
    }
    if (w > 12 && d > 10) {
      const [px, pz] = at(range(r, -w / 5, w / 5), -d / 5);
      g.box(px, y, pz, 4.4, 2.8, 4, yaw, tint(0xd6cfc2));
    }
  }
  /** 双坡屋顶 */
  gable(x: number, y: number, z: number, w: number, d: number, rise: number, yaw: number, col: RGB, wall: RGB, over = 0.6) {
    const g = this.batch.get('tile', x, z);
    const pl = this.batch.get('concrete', x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const a = w / 2 + over;
    const b = d / 2 + over;
    const e = -(over / (d / 2)) * rise;
    const l = Math.hypot(b, rise - e) / 4;
    const t = 0.16;
    const uv = [0, 0, (a * 2) / 4, 0, (a * 2) / 4, l, 0, l];
    g.quad(p(-a, e + t, b), p(a, e + t, b), p(a, rise + t, 0), p(-a, rise + t, 0), uv, col);
    g.quad(p(a, e + t, -b), p(-a, e + t, -b), p(-a, rise + t, 0), p(a, rise + t, 0), uv, col);
    const dark: RGB = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
    g.quad(p(a, e, b), p(-a, e, b), p(-a, rise, 0), p(a, rise, 0), undefined, dark);
    g.quad(p(-a, e, -b), p(a, e, -b), p(a, rise, 0), p(-a, rise, 0), undefined, dark);
    g.quad(p(-a, e, b), p(a, e, b), p(a, e + t, b), p(-a, e + t, b), undefined, dark);
    g.quad(p(a, e, -b), p(-a, e, -b), p(-a, e + t, -b), p(a, e + t, -b), undefined, dark);
    g.beam(p(-a, rise + t + 0.04, 0), p(a, rise + t + 0.04, 0), 0.34, 0.26, dark);
    for (const k of [1, -1]) {
      const q0 = p((w / 2) * k, 0, (d / 2) * k);
      const q1 = p((w / 2) * k, 0, (-d / 2) * k);
      const q2 = p((w / 2) * k, rise, 0);
      pl.quad(q0, q1, q2, q2, [0, 0, d / 6, 0, d / 12, rise / 6, d / 12, rise / 6], wall);
      // 山墙封檐
      g.beam(p(a * k, e + 0.06, b), p(a * k, rise + 0.06, 0), 0.12, 0.26, dark);
      g.beam(p(a * k, e + 0.06, -b), p(a * k, rise + 0.06, 0), 0.12, 0.26, dark);
    }
  }
  billboard(x: number, y: number, z: number, w: number, yaw: number, legs: number) {
    const h = w / 2;
    const g = this.batch.get('billboard', x, z);
    const m = this.batch.get('metal', x, z);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
    const k = Math.floor(this.r() * 4);
    const u = (k % 2) / 2;
    const v = k < 2 ? 0.5 : 0;
    m.box(x, y + legs - 0.15, z, w + 0.4, h + 0.3, 0.4, yaw, tint(0x4a4d52), { bottom: true });
    g.quad(p(-w / 2, legs, 0.22), p(w / 2, legs, 0.22), p(w / 2, legs + h, 0.22), p(-w / 2, legs + h, 0.22), [u, v, u + 0.5, v, u + 0.5, v + 0.5, u, v + 0.5]);
    for (const l of [-w * 0.35, w * 0.35]) { const q = p(l, 0, 0); m.box(q[0], q[1], q[2], 0.35, legs, 0.35, yaw, tint(0x4a4d52)); }
  }
}

export function buildBuildings(net: RoadNetwork, terrain: Terrain, batch: Batcher, near = batch): BuildingOut {
  const out: BuildingOut = { boxes: [], cyls: [], feet: new Footprints(), stadium: { x: -84, z: 226 }, tower: { x: -96, z: 78 }, lamps: [] };
  const r = makeRng(7);
  const b = new Builder(batch, near, out, r);
  const y0 = CITY_Y + 0.15;

  // 先放地标，占住位置
  out.feet.add(out.stadium.x, out.stadium.z, 138, 104, 0);
  stadium(b, out.stadium.x, y0, out.stadium.z);
  out.feet.add(out.tower.x, out.tower.z, 46, 46, 0);
  tvTower(b, out.tower.x, y0, out.tower.z);

  const clear = (x: number, z: number, w: number, d: number, yaw: number, gap: number) => {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const nx = Math.ceil(w / 5);
    const nz = Math.ceil(d / 5);
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      if (i > 0 && i < nx && j > 0 && j < nz) continue;
      const lx = -w / 2 + (i * w) / nx;
      const lz = -d / 2 + (j * d) / nz;
      const px = x + lx * c + lz * s;
      const pz = z - lx * s + lz * c;
      for (const h of net.query(px, pz, 17)) if (h.dist < h.road.spec.width / 2 + h.road.spec.sidewalk + gap) return false;
    }
    return true;
  };

  /** 沿道路两侧依次放置 */
  const frontage = (road: Road, place: (x: number, z: number, side: number, len: number) => { w: number; d: number; setback: number; gap: number; build: (cx: number, cz: number, yaw: number) => void } | null) => {
    const base = road.spec.width / 2 + road.spec.sidewalk;
    for (const side of [1, -1]) {
      let s = road.trimA + 3;
      const end = road.length - road.trimB - 3;
      while (s < end - 7) {
        const q = net.sampleAt(road, s + 5);
        const rr = rightOf(q.tx, q.tz);
        const lot = place(q.x + rr.x * side * (base + 8), q.z + rr.z * side * (base + 8), side, end - s);
        if (!lot || lot.w > end - s) { s += 5; continue; }
        const p = net.sampleAt(road, s + lot.w / 2);
        const n = rightOf(p.tx, p.tz);
        const yaw = Math.atan2(-n.x * side, -n.z * side);
        let done = false;
        // 弯道外侧的矩形会压到路面，逐步后退直到放得下
        for (const extra of [0, 0.7, 1.6, 2.8, 4.2]) {
          const off = (base + lot.setback + extra + lot.d / 2) * side;
          const cx = p.x + n.x * off;
          const cz = p.z + n.z * off;
          if (out.feet.overlaps(cx, cz, lot.w, lot.d, yaw, 0.3) || !clear(cx, cz, lot.w, lot.d, yaw, 0.25)) continue;
          out.feet.add(cx, cz, lot.w, lot.d, yaw);
          lot.build(cx, cz, yaw);
          done = true;
          break;
        }
        s += done ? lot.w + lot.gap : 3;
      }
    }
  };

  // ───────── 城区与老城 ─────────
  const city = net.roads.filter((q) => q.spec.sidewalk > 0 && !q.samples.some((p) => p.bridge));
  // 大道优先选地
  city.sort((p, q) => q.spec.width - p.spec.width);
  for (const road of city) {
    frontage(road, (x, z, _side, len) => {
      if (isPark(x, z) || x > riverX(z) - 74) return null;
      if (z > 318 && road.kind !== 'avenue') return oldTown(b, y0, len);
      const core = 1 - smoothstep(70, 250, Math.hypot(x + 400, z + 45));
      if (z < -308 || (z < -240 && x < -470)) return industrial(b, y0);
      return cityLot(b, y0, core, road.kind === 'avenue', x > -240);
    });
  }

  // 街区内部的第二排房子
  for (const block of net.blocks) {
    if (isPark(block.cx, block.cz)) continue;
    const old = block.cz > 318;
    for (let k = 0; k < block.area / (old ? 90 : 240); k++) {
      const e = pick(r, block.polygon);
      const t = range(r, 0.05, 0.85);
      const x = block.cx + (e.x - block.cx) * t;
      const z = block.cz + (e.z - block.cz) * t;
      const near = net.nearest(x, z, 90);
      if (!near) continue;
      const p = near.road.samples[near.index];
      const yaw = Math.atan2(p.tz, -p.tx) + (r() < 0.5 ? 0 : Math.PI);
      const ind = z < -308 || (z < -240 && x < -470);
      const lot = old ? oldTown(b, y0, 30) : ind ? industrial(b, y0) : cityLot(b, y0, 0, false, x > -240);
      if (out.feet.overlaps(x, z, lot.w, lot.d, yaw, old ? 1.4 : 4) || !clear(x, z, lot.w, lot.d, yaw, 3)) continue;
      out.feet.add(x, z, lot.w, lot.d, yaw);
      lot.build(x, z, yaw);
    }
  }

  // ───────── 绿野镇与散户 ─────────
  for (const road of net.roads) {
    if (road.kind !== 'village' && road.kind !== 'country') continue;
    if (road.id.includes(':under')) continue;
    const inVillage = road.kind === 'village' || road.id === 'v2-v5' || road.id === 'e1-v1';
    frontage(road, (x, z) => {
      if (terrain.slope(x, z) > 0.13) return null;
      if (!inVillage && r() > 0.05) return null;
      if (r() < 0.18) return null;
      return cottage(b, terrain);
    });
  }
  // 粮仓与筒仓
  for (const [x, z] of [[590, 330], [360, 520], [560, 690], [255, 540]] as const) {
    const y = terrain.height(x, z);
    const yaw = r() * 3;
    if (out.feet.overlaps(x, z, 26, 16, yaw, 2) || !clear(x, z, 26, 16, yaw, 3)) continue;
    out.feet.add(x, z, 26, 16, yaw);
    b.walls('facade_metal', x, y - 0.6, z, 20, 7, 12, yaw, tint(0xc4513a), 2);
    b.gable(x, y + 6.4, z, 20, 12, 3.4, yaw, tint(0x7d8890), tint(0xb7452f));
    b.collide(x, y, z, 20, 9, 12, yaw);
    const sx = x + Math.cos(yaw) * 14;
    const sz = z - Math.sin(yaw) * 14;
    const m = batch.get('metal', sx, sz);
    m.cyl(sx, y - 1, sz, 2.8, 2.8, 12, 16, tint(0xd5dade), false);
    m.cyl(sx, y + 11, sz, 2.9, 0.4, 2, 16, tint(0xb8bfc4));
    out.cyls.push({ x: sx, y: y + 5, z: sz, r: 2.8, hh: 6 });
  }
  // 高速沿线立柱广告牌
  for (const t of [0.045, 0.16, 0.3, 0.41, 0.56, 0.665, 0.8, 0.915]) {
    const p = net.sampleAt(net.highway, net.highway.length * t);
    const n = rightOf(p.tx, p.tz);
    const x = p.x + n.x * 30;
    const z = p.z + n.z * 30;
    if (net.query(x, z, 12).length) continue;
    b.billboard(x, terrain.height(x, z) - 0.5, z, 15, Math.atan2(-p.tx - n.x * 0.35, -p.tz - n.z * 0.35), 9);
    out.cyls.push({ x, y: terrain.height(x, z) + 4, z, r: 0.5, hh: 5 });
  }
  return out;
}

type Lot = { w: number; d: number; setback: number; gap: number; build: (x: number, z: number, yaw: number) => void };

function cityLot(b: Builder, y: number, core: number, avenue: boolean, river: boolean): Lot {
  const { r } = b;
  if (r() < core * (avenue ? 0.85 : 0.6)) {
    // 塔楼：裙楼 + 主体 + 退台
    const w = Math.round(range(r, 8, 11)) * BAY;
    const d = Math.round(range(r, 8, 10)) * BAY;
    const h = range(r, 45, 80) + core * range(r, 10, 70);
    const style = pick(r, ['facade_glass', 'facade_glass', 'facade_office']);
    const col = style === 'facade_glass' ? tint(pick(r, [0xffffff, 0xcfe4ee, 0xf0d9bd, 0xbcd6cf])) : tint(pick(r, [0xffffff, 0xf0dcc0, 0xd9c6b8]));
    return {
      w, d, setback: 1.2, gap: range(r, 2, 6),
      build: (x, z, yaw) => {
        const pod = SHOP_H + FLOOR * 2;
        b.shops(x, y, z, w, d, yaw);
        b.walls('facade_office', x, y + SHOP_H, z, w, FLOOR * 2, d, yaw, tint(0xe9dfd0), 2);
        b.dress('facade_office', x, y + SHOP_H, z, w, FLOOR * 2, d, yaw, tint(0xe9dfd0), 2, 0);
        b.street(x, y, z, w, d, yaw, 5);
        b.roof(x, y + pod, z, w, d, yaw, pick(r, ROOF), false);
        const tw = w - 6.4;
        const td = d - 6.4;
        const f1 = Math.round((h * range(r, 0.6, 0.8)) / FLOOR);
        const f2 = Math.max(2, Math.round(h / FLOOR) - f1);
        b.dress(style, x, y + pod, z, tw, f1 * FLOOR, td, yaw, col, f1, b.walls(style, x, y + pod, z, tw, f1 * FLOOR, td, yaw, col, f1));
        b.roof(x, y + pod + f1 * FLOOR, z, tw, td, yaw, pick(r, ROOF), false);
        const top = y + pod + (f1 + f2) * FLOOR;
        b.dress(style, x, y + pod + f1 * FLOOR, z, tw - 6.4, f2 * FLOOR, td - 6.4, yaw, col, f2, b.walls(style, x, y + pod + f1 * FLOOR, z, tw - 6.4, f2 * FLOOR, td - 6.4, yaw, col, f2));
        b.roof(x, top, z, tw - 6.4, td - 6.4, yaw, pick(r, ROOF));
        if (r() < 0.45) { const m = b.batch.get('metal', x, z); const mast = range(r, 10, 22); m.cyl(x, top, z, 0.35, 0.08, mast, 6, tint(0xd94a3a)); b.out.cyls.push({ x, y: top + mast / 2, z, r: 0.4, hh: mast / 2 }); }
        else if (r() < 0.5) b.billboard(x + Math.sin(yaw) * (td / 2 - 5), top + 0.4, z + Math.cos(yaw) * (td / 2 - 5), Math.min(tw - 8, 14), yaw, 1.6);
        b.collide(x, y, z, w, pod, d, yaw);
        b.collide(x, y + pod, z, tw, (f1 + f2) * FLOOR, td, yaw);
      },
    };
  }
  const w = Math.round(range(r, 4, river ? 9 : 8)) * BAY;
  const d = Math.round(range(r, 4, 6)) * BAY;
  const floors = Math.round(river && avenue ? range(r, 7, 15) : range(r, 2, 7) + core * 3);
  const mat = pick(r, floors > 8 ? ['facade_resid', 'facade_glass', 'facade_office'] : ['facade_resid', 'facade_resid', 'facade_brick', 'facade_office']);
  const col = mat === 'facade_brick' ? tint(pick(r, [0xffffff, 0xeed8c8, 0xd8c2c2])) : tint(pick(r, [0xffffff, 0xf6d9b0, 0xf3c3a8, 0xcfe0d2, 0xe7d3e0, 0xd6e2ea, 0xf4e3b4]));
  return {
    w, d, setback: avenue ? 0.7 : 0.5, gap: r() < 0.3 ? range(r, 3, 9) : 0.4,
    build: (x, z, yaw) => {
      const h = floors * FLOOR;
      b.shops(x, y, z, w, d, yaw);
      b.dress(mat, x, y + SHOP_H, z, w, h, d, yaw, col, floors, b.walls(mat, x, y + SHOP_H, z, w, h, d, yaw, col, floors));
      b.street(x, y, z, w, d, yaw, h);
      // 腰线
      b.batch.get('concrete', x, z).box(x, y + SHOP_H - 0.12, z, w + 0.5, 0.3, d + 0.5, yaw, tint(0xe6ddcc), { bottom: true });
      b.roof(x, y + SHOP_H + h, z, w, d, yaw, pick(r, ROOF));
      if (r() < 0.16) b.billboard(x + Math.sin(yaw) * (d / 2 - 1), y + SHOP_H + h + 0.4, z + Math.cos(yaw) * (d / 2 - 1), Math.min(w - 2, 13), yaw, 1.4);
      b.collide(x, y, z, w, SHOP_H + h, d, yaw);
    },
  };
}

function industrial(b: Builder, y: number): Lot {
  const { r } = b;
  const w = Math.round(range(r, 8, 13)) * BAY;
  const d = Math.round(range(r, 7, 10)) * BAY;
  const col = tint(pick(r, [0x9fb4bd, 0xc7b79c, 0x7f9a8c, 0xb56b4e, 0xd2d2cc]));
  return {
    w, d, setback: 3, gap: range(r, 4, 10),
    build: (x, z, yaw) => {
      const h = range(r, 7, 10);
      if (r() < 0.25) {
        // 储罐区
        const g = b.batch.get('metal', x, z);
        const rad = Math.min(w, d) * 0.32;
        for (const k of [-1, 1]) {
          const px = x + Math.cos(yaw) * k * (w / 4);
          const pz = z - Math.sin(yaw) * k * (w / 4);
          const rr = Math.min(rad, w / 4 - 0.6);
          g.cyl(px, y, pz, rr, rr, 9, 22, tint(0xdcdcd6), false);
          g.cyl(px, y + 9, pz, rr + 0.1, rr * 0.2, 1.3, 22, tint(0xc4c4bc));
          b.out.cyls.push({ x: px, y: y + 4.5, z: pz, r: rr, hh: 5 });
        }
        return;
      }
      b.walls('facade_metal', x, y, z, w, h, d, yaw, col, 3);
      if (r() < 0.5) b.gable(x, y + h, z, w, d, 3, yaw, tint(0x8e979c), col, 0.4);
      else {
        // 锯齿形采光屋顶
        b.roof(x, y + h, z, w, d, yaw, tint(0x9a9c9c), false);
        const g = b.batch.get('facade_metal', x, z);
        const c = Math.cos(yaw); const s = Math.sin(yaw);
        const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + h + ly, z - lx * s + lz * c];
        const n = 4;
        const sw = (w - 1) / n;
        for (let i = 0; i < n; i++) {
          const l = -w / 2 + 0.5 + i * sw;
          const e = d / 2 - 0.5;
          g.quad(p(l, 0, e), p(l + sw, 2.6, e), p(l + sw, 2.6, -e), p(l, 0, -e), [0, 0, 1, 0, 1, 1, 0, 1], col);
          g.quad(p(l + sw, 0, e), p(l + sw, 0, -e), p(l + sw, 2.6, -e), p(l + sw, 2.6, e), undefined, tint(0x6d8ea0));
          g.quad(p(l, 0, e), p(l + sw, 0, e), p(l + sw, 2.6, e), p(l + sw, 2.6, e), undefined, col);
          g.quad(p(l + sw, 0, -e), p(l, 0, -e), p(l + sw, 2.6, -e), p(l + sw, 2.6, -e), undefined, col);
        }
      }
      // 卷帘门
      const m = b.batch.get('painted', x, z);
      for (const k of w > 30 ? [-0.3, 0, 0.3] : [-0.22, 0.22]) {
        const f = d / 2 + 0.05;
        m.box(x + Math.cos(yaw) * k * w + Math.sin(yaw) * f, y, z - Math.sin(yaw) * k * w + Math.cos(yaw) * f, 4.6, 4.4, 0.16, yaw, tint(pick(r, [0x3e6f8e, 0xc9b23c, 0x8a3b2c, 0x59636a])));
      }
      if (r() < 0.4) {
        const cx = x + Math.cos(yaw) * w * 0.3;
        const cz = z - Math.sin(yaw) * w * 0.3;
        const g = b.batch.get('concrete', cx, cz);
        g.cyl(cx, y + h, cz, 1.3, 0.95, 17, 12, tint(0xc98d74), false);
        g.cyl(cx, y + h + 13.5, cz, 1.08, 1.02, 1.6, 12, tint(0xd9d4ca), false);
        b.out.cyls.push({ x: cx, y: y + h + 8.5, z: cz, r: 1.25, hh: 8.5 });
      }
      b.collide(x, y, z, w, h + 1, d, yaw);
    },
  };
}

function oldTown(b: Builder, y: number, len: number): Lot {
  const { r } = b;
  const w = Math.min(Math.round(range(r, 3, 5.4)) * BAY, Math.max(9.6, len));
  const d = Math.round(range(r, 2.6, 4)) * BAY;
  const floors = r() < 0.45 ? 1 : 2;
  const wall = tint(pick(r, [0xffffff, 0xfaf0dc, 0xf1dcc0, 0xe9d2b4]));
  const roof = tint(pick(r, [0xb4583c, 0xa24c38, 0x8d4a3a, 0x6a6e72]));
  return {
    w, d, setback: 0.35, gap: r() < 0.25 ? range(r, 1.5, 4) : 0.3,
    build: (x, z, yaw) => {
      const h = SHOP_H + floors * FLOOR;
      if (r() < 0.62) {
        b.shops(x, y, z, w, d, yaw);
        b.walls('facade_plaster', x, y + SHOP_H, z, w, floors * FLOOR, d, yaw, wall, floors);
        b.street(x, y, z, w, d, yaw, floors * FLOOR);
      } else b.walls('facade_plaster', x, y, z, w, h, d, yaw, wall, floors + 1);
      b.gable(x, y + h, z, w, d, d * 0.3, yaw, roof, wall, 0.75);
      // 底层披檐与马车灯
      const g = b.batch.get('tile', x, z);
      const c = Math.cos(yaw); const s = Math.sin(yaw);
      const p = (lx: number, ly: number, lz: number): V3 => [x + lx * c + lz * s, y + ly, z - lx * s + lz * c];
      g.quad(p(-w / 2, SHOP_H - 0.2, d / 2 + 1.1), p(w / 2, SHOP_H - 0.2, d / 2 + 1.1), p(w / 2, SHOP_H + 0.35, d / 2), p(-w / 2, SHOP_H + 0.35, d / 2), [0, 0, w / 4, 0, w / 4, 0.3, 0, 0.3], roof);
      g.quad(p(w / 2, SHOP_H - 0.24, d / 2 + 1.1), p(-w / 2, SHOP_H - 0.24, d / 2 + 1.1), p(-w / 2, SHOP_H + 0.31, d / 2), p(w / 2, SHOP_H + 0.31, d / 2), undefined, [0.03, 0.025, 0.02]);
      if (r() < 0.5) {
        const lamp = b.batch.get('lantern', x, z);
        for (const k of [-0.36, 0.36]) { sconceAt(lamp, b.batch.get('prop', x, z), p(w * k, SHOP_H - 0.95, d / 2 + 0.75), p(w * k, SHOP_H - 0.35, d / 2)); }
      }
      b.collide(x, y, z, w, h + d * 0.15, d, yaw);
    },
  };
}

/** 一盏铁艺马车灯：四方玻璃罩、尖顶盖，从墙上的弯臂挂下来 */
function sconceAt(lamp: Geo, trim: Geo, [x, y, z]: V3, wall: V3) {
  const iron: V3 = [0.06, 0.065, 0.07];
  lamp.cyl(x, y, z, 0.1, 0.15, 0.3, 4, [1, 1, 1]);
  trim.cyl(x, y - 0.06, z, 0.05, 0.12, 0.06, 4, iron);
  trim.cyl(x, y + 0.3, z, 0.2, 0.04, 0.13, 4, iron);
  trim.cyl(x, y + 0.43, z, 0.014, 0.014, 0.17, 4, iron);
  trim.beam([x, y + 0.6, z], wall, 0.035, 0.035, iron);
}

function cottage(b: Builder, terrain: Terrain): Lot {
  const { r } = b;
  const w = Math.round(range(r, 3, 4.4)) * BAY;
  const d = Math.round(range(r, 2.2, 3)) * BAY;
  const floors = r() < 0.55 ? 1 : 2;
  const wall = tint(pick(r, [0xffffff, 0xf5e6c8, 0xe8c9a6, 0xdfe6df, 0xf0d4c0]));
  const roof = tint(pick(r, [0xb4553a, 0xa34a34, 0x5d6166, 0x8a4a3a, 0x7a5c48]));
  return {
    w: w + 3, d: d + 2, setback: range(r, 4.5, 8), gap: range(r, 3, 11),
    build: (x, z, yaw) => {
      const y = terrain.height(x, z);
      const h = floors * FLOOR + 0.5;
      b.batch.get('concrete', x, z).box(x, y - 1.6, z, w + 0.6, 1.9, d + 0.6, yaw, tint(0xa89f90), { uvScale: 1 / 6 });
      b.walls('facade_plaster', x, y + 0.3, z, w, h, d, yaw, wall, floors);
      b.gable(x, y + 0.3 + h, z, w, d, d * 0.34, yaw, roof, wall, 0.7);
      const m = b.batch.get('painted', x, z);
      const f = d / 2 + 0.04;
      m.box(x + Math.sin(yaw) * f, y + 0.3, z + Math.cos(yaw) * f, 1.5, 2.3, 0.12, yaw, tint(pick(r, [0x7a3b22, 0x3d5f58, 0x8c2f22])));
      if (r() < 0.6) b.batch.get('concrete', x, z).box(x + Math.cos(yaw) * w * 0.3, y + h, z - Math.sin(yaw) * w * 0.3, 0.8, d * 0.34 + 1.4, 0.8, yaw, tint(0xb0644a));
      b.collide(x, y, z, w, h + 1.5, d, yaw);
    },
  };
}

function stadium(b: Builder, x: number, y: number, z: number) {
  const g = b.batch.get('concrete', x, z);
  const p = b.batch.get('painted', x, z);
  const n = 40;
  const ring = (rx: number, rz: number, h: number) => Array.from({ length: n + 1 }, (_, i): V3 => {
    const a = (i / n) * Math.PI * 2;
    return [x + Math.cos(a) * rx, y + h, z + Math.sin(a) * rz];
  });
  const out0 = ring(64, 48, 0); const out1 = ring(68, 52, 17);
  const in1 = ring(60, 44, 15.5); const in0 = ring(41, 27, 1.2); const ing = ring(41, 27, 0);
  const W = tint(0xf1ede4); const SEAT = [tint(0xc8402e), tint(0xf0e6d4)];
  for (let i = 0; i < n; i++) {
    g.quad(out0[i + 1], out0[i], out1[i], out1[i + 1], undefined, W);
    p.quad(out1[i + 1], out1[i], in1[i], in1[i + 1], undefined, tint(0xffffff));
    g.quad(in1[i + 1], in1[i], in0[i], in0[i + 1], undefined, SEAT[Math.floor(i / 2) % 2]);
    g.quad(in0[i + 1], in0[i], ing[i], ing[i + 1], undefined, W);
    if (i % 2 === 0) p.beam(out0[i], out1[i], 0.9, 1.3, tint(0xffffff));
    const a = ((i + 0.5) / n) * Math.PI * 2;
    b.out.boxes.push({ x: x + Math.cos(a) * 62, y: y + 7, z: z + Math.sin(a) * 46, hx: 2.6, hy: 8, hz: 5.4, q: yawQuat(-Math.atan2(Math.sin(a) * 62, Math.cos(a) * 46)), kind: 'building' });
  }
  const f = b.batch.get('painted', x, z);
  const G = [tint(0x4f9440), tint(0x5da44b)];
  for (let i = 0; i < 8; i++) f.box(x - 28 + i * 8, y + 0.02, z, 8, 0.05, 38, 0, G[i % 2]);
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const px = x + sx * 53;
    const pz = z + sz * 42;
    p.box(px, y, pz, 1, 32, 1, 0, tint(0xd8d8d4));
    p.box(px, y + 31, pz, 7, 4, 0.8, Math.atan2(-sx * 53, -sz * 42), tint(0xfaf6e6), { bottom: true });
  }
}

function tvTower(b: Builder, x: number, y: number, z: number) {
  const g = b.batch.get('painted', x, z);
  const W = tint(0xf2ede2);
  const R = tint(0xd5412c);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2 + 0.4;
    g.beam([x + Math.cos(a) * 17, y - 0.5, z + Math.sin(a) * 17], [x + Math.cos(a) * 3, y + 50, z + Math.sin(a) * 3], 2.4, 2.4, W);
    b.out.cyls.push({ x: x + Math.cos(a) * 16, y: y + 3, z: z + Math.sin(a) * 16, r: 1.6, hh: 5 });
  }
  g.cyl(x, y, z, 4.4, 3, 92, 18, W, false);
  b.out.cyls.push({ x, y: y + 30, z, r: 4.2, hh: 32 }, { x, y: y + 53, z, r: 9.2, hh: 5 }, { x, y: y + 93, z, r: 14.6, hh: 9 }, { x, y: y + 126, z, r: 1.6, hh: 27 });
  const gl = b.batch.get('facade_glass', x, z);
  const disc = (h: number, rad: number, t: number) => {
    g.cyl(x, y + h - t * 0.7, z, 3, rad, t * 0.7, 28, W, false);
    gl.cyl(x, y + h, z, rad, rad * 1.04, t * 0.55, 28, [1, 1, 1], false);
    g.cyl(x, y + h + t * 0.55, z, rad * 1.1, rad * 0.55, t * 0.5, 28, R);
  };
  disc(52, 8.5, 5);
  disc(90, 13.5, 8);
  g.cyl(x, y + 98, z, 2.4, 1.4, 22, 12, W);
  g.cyl(x, y + 120, z, 1.1, 0.7, 14, 10, R);
  g.cyl(x, y + 134, z, 0.6, 0.12, 20, 8, W);
}
