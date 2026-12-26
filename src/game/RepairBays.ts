import { CanvasTexture, Group, Mesh, MeshStandardMaterial, SRGBColorSpace } from 'three';
import { Geo } from '../core/geo';
import type { Physics } from '../core/physics';
import type { RoadNetwork } from '../world/network';
import { rightOf } from '../world/network';
import type { ParkedSpot } from '../world/props';
import { AIR } from '../world/air';
import type { VehiclePhysics } from '../vehicle/VehiclePhysics';

export interface Bay { x: number; y: number; z: number; yaw: number; /** 四角地面高度：后左、后右、前右、前左 */ h?: number[] }
/** 想在这些地方附近各设一处 */
const WANT: readonly [number, number][] = [[-60, -210], [-330, -160], [-640, -420], [-300, 200], [-470, 430], [-40, 170]];
const VILLAGE: readonly [number, number] = [330, 20];
export const BAY_L = 6.6;
export const BAY_W = 2.7;
/** 修一次要停多久（秒） */
export const FIX_TIME = 2.2;

const wrench = (g: CanvasRenderingContext2D, x: number, y: number, s: number, color: string) => {
  g.save();
  g.translate(x, y); g.rotate(Math.PI / 4); g.scale(s, s);
  g.fillStyle = color;
  g.beginPath();
  // 扳手：一头开口，一头圆环
  g.moveTo(-0.11, -0.28); g.lineTo(-0.11, 0.3); g.arc(0, 0.4, 0.17, Math.PI * 1.22, Math.PI * 1.78, true); g.lineTo(0.11, -0.28);
  g.arc(0, -0.42, 0.22, Math.PI * 0.32, -Math.PI * 0.3, true); g.lineTo(0.09, -0.4); g.lineTo(-0.09, -0.4); g.arc(0, -0.42, 0.22, -Math.PI * 0.7, Math.PI * 0.68, true);
  g.closePath(); g.fill();
  g.globalCompositeOperation = 'destination-out';
  g.beginPath(); g.arc(0, 0.42, 0.075, 0, 7); g.fill();
  g.restore();
};
export function bayIcon(g: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const q = c.getContext('2d')!;
  wrench(q, 32, 32, 46, '#14181b');
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.drawImage(c, x - r * 0.86, y - r * 0.86, r * 1.72, r * 1.72);
}

/** 从停车位里挑出快修点（会占用那个车位）；乡下没有停车位，就设在路肩 */
export function pickBays(parked: ParkedSpot[], net: RoadNetwork, physics: Physics): Bay[] {
  const out: Bay[] = [];
  for (const [x, z] of WANT) {
    let best = -1; let near = 170;
    parked.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < near) { near = d; best = i; } });
    if (best < 0) continue;
    const [p] = parked.splice(best, 1);
    out.push({ x: p.x, y: p.y, z: p.z, yaw: p.yaw });
    // 前后两个车位也空出来，好开进去
    for (let i = parked.length - 1; i >= 0; i--) if (Math.hypot(parked[i].x - p.x, parked[i].z - p.z) < 10.5) parked.splice(i, 1);
  }
  const hit = net.nearest(VILLAGE[0], VILLAGE[1], 200);
  if (hit) {
    const { road } = hit;
    search: for (let k = 0; k < 70; k++) {
      const s = hit.s + (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 5;
      if (s < 14 || s > road.length - 14) continue;
      const p = net.sampleAt(road, s);
      const r = rightOf(p.tx, p.tz);
      for (const side of [1, -1]) {
        const o = (road.spec.width / 2 + BAY_W / 2 + 0.25) * side;
        const x = p.x + r.x * o; const z = p.z + r.z * o;
        // 车头朝行进方向：右手边路肩顺着路，左手边逆着路
        const ys = [[-BAY_L / 2, -BAY_W / 2], [-BAY_L / 2, BAY_W / 2], [BAY_L / 2, BAY_W / 2], [BAY_L / 2, -BAY_W / 2], [0, 0]].map(([a, b]) => physics.groundY(x + (p.tx * a + r.x * b) * side, p.y + 6, z + (p.tz * a + r.z * b) * side));
        if (ys.some((y) => y === null || Math.abs(y - p.y) > 0.6)) continue;
        out.push({ x, y: ys[4]!, z, yaw: Math.atan2(p.tx * side, p.tz * side), h: (ys as number[]).slice(0, 4) });
        break search;
      }
    }
  }
  return out;
}

/** 路边快修点：停进去片刻就把车修好（换颜色要去喷漆店） */
export class RepairBays {
  readonly group = new Group();
  /** 当前修理进度 0..1 */
  progress = 0;
  private done = false;
  private readonly sign: MeshStandardMaterial;

  constructor(readonly bays: Bay[]) {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const g = c.getContext('2d')!;
    // 左半是地面标线，右半是立牌
    g.strokeStyle = '#f2f1ec'; g.lineWidth = 11;
    g.strokeRect(8, 8, 112, 240);
    wrench(g, 64, 84, 78, '#f2f1ec');
    g.fillStyle = '#f2f1ec'; g.font = '700 78px "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('FIX', 64, 190, 96);
    g.fillStyle = '#1f6b4f'; g.fillRect(256, 0, 256, 256);
    g.strokeStyle = '#f2f1ec'; g.lineWidth = 8; g.strokeRect(268, 12, 232, 232);
    g.save(); g.beginPath(); g.rect(256, 0, 256, 256); g.clip();
    const w = document.createElement('canvas'); w.width = w.height = 160; wrench(w.getContext('2d')!, 80, 80, 128, '#f2f1ec'); g.drawImage(w, 304, 18);
    g.fillStyle = '#f2f1ec'; g.font = '700 70px "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif'; g.fillText('REPAIR', 384, 208, 216);
    g.restore();
    const map = new CanvasTexture(c);
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    const paint = new Geo(); const board = new Geo(); const post = new Geo();
    for (const b of bays) {
      const f = { x: Math.sin(b.yaw), z: Math.cos(b.yaw) }; const l = { x: f.z, z: -f.x };
      const at = (a: number, s: number, h: number): [number, number, number] => [b.x + f.x * a + l.x * s, b.y + h, b.z + f.z * a + l.z * s];
      const hl = BAY_L / 2; const hw = BAY_W / 2;
      const up = (i: number) => (b.h ? b.h[i] - b.y + 0.06 : 0.035);
      paint.quad(at(-hl, hw, up(0)), at(-hl, -hw, up(1)), at(hl, -hw, up(2)), at(hl, hw, up(3)), [0, 0, 0.25, 0, 0.25, 1, 0, 1]);
      // 牌子立在车头前方靠人行道一侧（右侧）
      const p = at(hl + 0.5, -hw - 0.55, 0); const e = 0.55;
      // 正反两面各贴一张，都是正字
      const q = (s: number, h: number, k = 0): [number, number, number] => [p[0] + l.x * s + f.x * k, p[1] + h, p[2] + l.z * s + f.z * k];
      board.quad(q(e, 1.75), q(-e, 1.75), q(-e, 2.85), q(e, 2.85), [0.5, 0, 1, 0, 1, 1, 0.5, 1]);
      board.quad(q(-e, 1.75, 0.03), q(e, 1.75, 0.03), q(e, 2.85, 0.03), q(-e, 2.85, 0.03), [0.5, 0, 1, 0, 1, 1, 0.5, 1]);
      post.box(p[0], p[1] + 0.9, p[2], 0.07, 1.8, 0.07, b.yaw, [0.32, 0.33, 0.34], { bottom: true });
    }
    const flat = new MeshStandardMaterial({ map, transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false });
    this.sign = new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.1, roughness: 0.6 });
    for (const [q, m, s] of [[paint, flat, false], [board, this.sign, true], [post, new MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }), true]] as const) {
      if (!q.idx.length) continue;
      const o = new Mesh(q.geometry(), m);
      o.castShadow = s; o.receiveShadow = true;
      this.group.add(o);
    }
  }
  light() { this.sign.emissiveIntensity = 0.08 + AIR.t.z * 0.85; }

  /** 车停在哪个快修点里 */
  inside(car: VehiclePhysics): Bay | null {
    for (const b of this.bays) {
      const dx = car.pos.x - b.x; const dz = car.pos.z - b.z;
      if (Math.abs(dx) + Math.abs(dz) > 9 || Math.abs(car.pos.y - b.y) > 1.5) continue;
      const s = Math.sin(b.yaw); const c = Math.cos(b.yaw);
      if (Math.abs(dx * s + dz * c) < BAY_L / 2 - 0.4 && Math.abs(dx * c - dz * s) < BAY_W / 2 + 0.15) return b;
    }
    return null;
  }
  /** 每步推进；修好的那一步返回 'done'，有人盯着返回 'seen' */
  step(car: VehiclePhysics, dt: number, watched: boolean, worth: boolean): 'idle' | 'fixing' | 'seen' | 'done' {
    const b = this.inside(car);
    if (!b) { this.progress = 0; this.done = false; return 'idle'; }
    if (this.done || !worth || car.vel.length() > 1.6) { this.progress = Math.max(0, this.progress - dt); return 'idle'; }
    if (watched) { this.progress = 0; return 'seen'; }
    this.progress += dt / FIX_TIME;
    if (this.progress < 1) return 'fixing';
    this.progress = 0;
    this.done = true;
    return 'done';
  }
}
