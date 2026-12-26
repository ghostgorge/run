import { type Batcher, type BoxCollider, rgb, type RGB, yawQuat } from '../core/geo';
import { makeRng, range } from '../core/math';
import type { Footprints } from './footprints';
import { CITY_Y } from './layout';
import { rightOf, type RoadNetwork } from './network';
import { type Lamp, LAMP_TINT } from './nightmap';
import { RAINBOW, signUv } from './signs';
import { isPark } from './textures';

type V3 = [number, number, number];
/** 喷漆店：x、z 是店面中心，yaw 朝着街 */
export interface Shop { x: number; y: number; z: number; yaw: number; /** 店门到路边 */ apron: number }
/** 宽、深、墙高；门洞在哪、多宽、多高 */
export const SHOP = { w: 12.4, d: 11.6, h: 5.1, door: -2.9, half: 2.3, top: 3.5 };
/** 想在这些地方附近各开一家 */
const WANT: readonly [number, number][] = [[-625, -319], [-441, -57], [-239, -165], [-27, 285], [225, 176]];
const WALL = rgb(0xe8e2d4); const TRIM = rgb(0x23282c); const STEEL = rgb(0x8d9396); const FLOOR = rgb(0xa9a69e); const PAINTS: RGB[] = RAINBOW.map((c) => rgb(parseInt(c.slice(1), 16)));

/** 店里的坐标换成世界坐标：a 向右（从街上看），b 朝街 */
export const shopPoint = (s: Shop, a: number, b: number) => { const c = Math.cos(s.yaw); const n = Math.sin(s.yaw); return { x: s.x + a * c + b * n, z: s.z - a * n + b * c }; };

/** 所有房子都放好之后，再在想要的地方附近找空地 */
export function findShops(net: RoadNetwork, feet: Footprints): Shop[] {
  const out: Shop[] = [];
  const { w, d } = SHOP;
  const free = (x: number, z: number, yaw: number) => {
    if (feet.overlaps(x, z, w, d, yaw, 0.35)) return false;
    const c = Math.cos(yaw); const s = Math.sin(yaw);
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      const lx = (i / 4 - 0.5) * w; const lz = (j / 4 - 0.5) * d;
      const px = x + lx * c + lz * s; const pz = z - lx * s + lz * c;
      if (isPark(px, pz)) return false;
      for (const h of net.query(px, pz, 17)) if (h.dist < h.road.spec.width / 2 + h.road.spec.sidewalk + 0.2) return false;
    }
    return true;
  };
  for (const [wx, wz] of WANT) {
    let best: Shop | null = null; let near = 95;
    for (const road of net.roads) {
      if (!['street', 'avenue', 'country'].includes(road.kind) || road.id.includes(':under')) continue;
      const rural = road.kind === 'country';
      const base = road.spec.width / 2 + road.spec.sidewalk + (rural ? 4.2 : 0.4);
      for (let s = road.trimA + 14; s < road.length - road.trimB - 14; s += 2) {
        const p = net.sampleAt(road, s);
        if (p.bridge || Math.abs(p.x - wx) + Math.abs(p.z - wz) > 160) continue;
        const n = rightOf(p.tx, p.tz);
        for (const side of [1, -1]) {
          const off = (base + d / 2) * side;
          const x = p.x + n.x * off; const z = p.z + n.z * off;
          const far = Math.hypot(x - wx, z - wz);
          const yaw = Math.atan2(-n.x * side, -n.z * side);
          if (far >= near || !free(x, z, yaw)) continue;
          near = far;
          best = { x, z, yaw, y: rural ? p.y : CITY_Y + 0.15, apron: base - road.spec.width / 2 };
        }
      }
    }
    if (!best) continue;
    out.push(best);
    feet.add(best.x, best.z, w, d, best.yaw);
    const g = shopPoint(best, SHOP.door, d / 2 + best.apron / 2 + 1);
    feet.gates.push({ x: g.x, z: g.z, hw: SHOP.half + 0.5, hd: best.apron / 2 + 1.6, c: Math.cos(best.yaw), s: Math.sin(best.yaw) });
  }
  return out;
}

export function buildShops(shops: readonly Shop[], batch: Batcher, near = batch) {
  const boxes: BoxCollider[] = []; const lamps: Lamp[] = [];
  const { w, d, h, door, half, top } = SHOP;
  for (const s of shops) {
    const { yaw, y } = s; const q = yawQuat(yaw); const r = makeRng(Math.round(s.x * 7) ^ Math.round(s.z * 13));
    const at = (a: number, up: number, b: number): V3 => { const p = shopPoint(s, a, b); return [p.x, y + up, p.z]; };
    const g = batch.get('concrete', s.x, s.z); const m = near.get('painted', s.x, s.z); const sign = batch.get('sign', s.x, s.z);
    /** 一块实心的墙：a、b 为中心，la、lb 为长宽 */
    const wall = (a: number, b: number, up: number, la: number, lb: number, tall: number, col: RGB, solid = true) => {
      const p = at(a, up, b); g.box(p[0], p[1], p[2], la, tall, lb, yaw, col, { bottom: up > 0 });
      if (solid) boxes.push({ x: p[0], y: p[1] + tall / 2, z: p[2], hx: la / 2, hy: tall / 2, hz: lb / 2, q, kind: 'building' });
    };
    const face = (a: number, up: number, b: number, la: number, tall: number, id: Parameters<typeof signUv>[0]) => sign.quad(at(a - la / 2, up, b), at(a + la / 2, up, b), at(a + la / 2, up + tall, b), at(a - la / 2, up + tall, b), signUv(id));
    const t = 0.3; const hw = w / 2; const hd = d / 2;

    // ── 地面：店里的水泥地，一直铺到路边，跨过路沿 ──
    { const p = at(0, -1, 0); g.box(p[0], p[1], p[2], w, 1.015, d, yaw, FLOOR); boxes.push({ x: p[0], y: y - 0.485, z: p[2], hx: hw, hy: 0.5, hz: hd, q, kind: 'building' }); }
    { const p = at(door, -1, hd + s.apron / 2); g.box(p[0], p[1], p[2], half * 2 + 0.6, 1.02, s.apron, yaw, FLOOR); boxes.push({ x: p[0], y: y - 0.48, z: p[2], hx: half + 0.3, hy: 0.5, hz: s.apron / 2, q, kind: 'building' }); }
    const drop = y - CITY_Y;
    if (Math.abs(drop - 0.15) < 0.03) {
      const e = hd + s.apron; const l = 1.1; const a0 = door - half - 0.3; const a1 = door + half + 0.3;
      g.quad(at(a0, -0.142, e + l), at(a1, -0.142, e + l), at(a1, 0.02, e), at(a0, 0.02, e), undefined, FLOOR);
      const k = Math.atan2(0.162, l); const p = at(door, -0.061 - 0.05, e + l / 2);
      const sx = Math.sin(k / 2); const cx = Math.cos(k / 2); const cy = Math.cos(yaw / 2); const sy = Math.sin(yaw / 2);
      boxes.push({ x: p[0], y: p[1], z: p[2], hx: half + 0.3, hy: 0.05, hz: Math.hypot(l, 0.162) / 2, q: { x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx }, kind: 'building' });
    }

    // ── 四面墙、门洞、屋顶 ──
    wall(-hw + t / 2, 0, 0, t, d, h, WALL); wall(hw - t / 2, 0, 0, t, d, h, WALL); wall(0, -hd + t / 2, 0, w, t, h, WALL);
    const a0 = door - half; const a1 = door + half; const f = hd - t / 2;
    wall((-hw + a0) / 2, f, 0, a0 + hw, t, h, WALL); wall((a1 + hw) / 2, f, 0, hw - a1, t, h, WALL); wall(door, f, top, half * 2, t, h - top, WALL);
    wall(0, 0, h - 0.02, w + 0.3, d + 0.3, 0.3, rgb(0x6f7376)); wall(0, hd, h + 0.26, w + 0.3, 0.3, 0.5, TRIM, false); wall(0, -hd, h + 0.26, w + 0.3, 0.3, 0.5, TRIM, false);
    for (const k of [-1, 1]) wall(k * hw, 0, h + 0.26, 0.3, d, 0.5, TRIM, false);
    // 门框，黄黑相间；上面卷起来的门
    for (const k of [a0 - 0.09, a1 + 0.09]) for (let i = 0; i < 9; i++) { const p = at(k, i * (top / 9), hd + 0.03); m.box(p[0], p[1], p[2], 0.2, top / 9, 0.16, yaw, i % 2 ? TRIM : rgb(0xf3c81f)); }
    { const p = at(door, top - 0.14, f - 0.45); m.box(p[0], p[1], p[2], half * 2, 0.5, 0.52, yaw, STEEL, { bottom: true }); face(door, top - 0.3, f - 0.16, half * 2, 0.34, 'door'); }

    // ── 临街：店招、彩条、旁边关着的卷帘门 ──
    { const p = at(0, 3.98, hd + 0.13); m.box(p[0], p[1], p[2], 9.5, 2.36, 0.26, yaw, TRIM, { bottom: true }); face(0, 4.06, hd + 0.275, 9.2, 2.2, 'spray'); }
    face(0, 3.62, hd + 0.02, w - 0.04, 0.3, 'colors');
    face(3.1, 0.06, hd + 0.03, 4.4, 3.3, 'door'); face(3.1, 1.35, hd + 0.05, 3.5, 0.875, 'price');
    for (const k of [0.82, 5.38]) { const p = at(k, 0, hd + 0.05); m.box(p[0], p[1], p[2], 0.14, 3.46, 0.14, yaw, TRIM); }
    // 两侧墙上的大彩条
    for (const k of [1, -1]) { const e = k * (hw + 0.02); sign.quad(at(e, 1.1, k * 4.9), at(e, 1.1, -k * 4.9), at(e, 2.35, -k * 4.9), at(e, 2.35, k * 4.9), signUv('colors')); }

    // ── 店里：后墙的彩条、溅了漆的地、货架、漆桶、灯 ──
    face(0, 1.5, -hd + t + 0.02, w - 1.2, 1.4, 'colors');
    for (let i = 0; i < 26; i++) { const p = at(range(r, -hw + 0.8, hw - 1.4), 0.016 + i * 0.0004, range(r, -hd + 0.8, hd - 0.8)); m.cyl(p[0], p[1], p[2], range(r, 0.07, 0.42), 0.02, 0.004, 9, PAINTS[i % 6]); }
    const sx = hw - 0.62;
    for (const up of [0.5, 1.15, 1.8]) {
      const p = at(sx, up, -0.6); m.box(p[0], p[1], p[2], 0.5, 0.05, 6.4, yaw, STEEL, { bottom: true });
      for (let i = 0; i < 13; i++) { const c = at(sx + range(r, -0.08, 0.08), up + 0.05, -3.5 + i * 0.48); const tall = range(r, 0.2, 0.34); m.cyl(c[0], c[1], c[2], 0.12, 0.12, tall, 9, PAINTS[(i * 5 + Math.round(up * 3)) % 6]); m.cyl(c[0], c[1] + tall, c[2], 0.125, 0.1, 0.03, 9, STEEL); }
    }
    for (const b of [-3.78, 2.58]) { const p = at(sx, 0, b); m.box(p[0], p[1], p[2], 0.5, 2.2, 0.05, yaw, STEEL); }
    { const p = at(sx, 1.1, -0.6); boxes.push({ x: p[0], y: p[1], z: p[2], hx: 0.27, hy: 1.1, hz: 3.25, q, kind: 'building' }); }
    // 气泵
    { const p = at(3.6, 0, -hd + 1.1); m.cyl(p[0], p[1] + 0.12, p[2], 0.36, 0.36, 1.25, 14, PAINTS[0]); m.cyl(p[0], p[1] + 1.37, p[2], 0.36, 0.14, 0.18, 14, PAINTS[0]); m.box(p[0], p[1], p[2], 0.6, 0.12, 0.6, yaw, TRIM); boxes.push({ x: p[0], y: p[1] + 0.75, z: p[2], hx: 0.36, hy: 0.75, hz: 0.36, q, kind: 'building' }); }
    const tube = batch.get('lantern', s.x, s.z);
    for (const a of [door - 1.7, door + 1.7, 3.2]) { const p = at(a, h - 0.34, -0.4); m.box(p[0], p[1] + 0.06, p[2], 0.24, 0.1, 6.4, yaw, STEEL, { bottom: true }); tube.box(p[0], p[1], p[2], 0.13, 0.06, 6.2, yaw, undefined, { bottom: true }); }
    const p0 = at(door, 0, -0.6); const p1 = at(2.6, 0, -0.6); const p2 = at(0, 0, hd + 2);
    lamps.push({ x: p0[0], y, z: p0[2], h: 4.5, color: LAMP_TINT.shop, r: 9, glow: 0 }, { x: p1[0], y, z: p1[2], h: 4.5, color: LAMP_TINT.shop, r: 8, glow: 0 }, { x: p2[0], y, z: p2[2], h: 3.8, color: LAMP_TINT.shop, r: 12, glow: 0 });
  }
  return { boxes, lamps };
}
