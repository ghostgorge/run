import { clamp, damp, lerp } from '../core/math';
import { INTERCHANGES, riverHalf, riverX, type RoadKind, WORLD_HALF } from '../world/layout';
import type { Road } from '../world/network';
import { PARK, PARK_LAKE } from '../world/textures';
import type { World } from '../world/World';

const SIZE = 2048;
const K = SIZE / (WORLD_HALF * 2);
export const toMap = (v: number) => (v + WORLD_HALF) * K;

const ROAD_STYLE: Record<RoadKind, { w: number; c: string }> = {
  dirt: { w: 5, c: '#8b7c61' }, village: { w: 8, c: '#9aa2a6' }, lane: { w: 9, c: '#9aa2a6' }, mountain: { w: 11, c: '#c3c9cb' }, country: { w: 11, c: '#b4bbbe' },
  street: { w: 13, c: '#b4bbbe' }, ramp: { w: 9, c: '#dcdfdd' }, avenue: { w: 19, c: '#e3e5e2' }, highway: { w: 25, c: '#ffffff' },
};
const ORDER: RoadKind[] = ['dirt', 'village', 'lane', 'mountain', 'country', 'street', 'avenue', 'ramp', 'highway'];

const LABELS: [string, number, number, number][] = [
  ['中央区', -460, -120, 30], ['北站工业区', -470, -370, 26], ['河东', 330, 270, 26], ['麦田', 560, 480, 28], ['澜江', 62, -560, 24],
];

/** 整张底图只画一次，小地图和大地图共用 */
export function drawBaseMap(world: World) {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3a4140';
  g.fillRect(0, 0, SIZE, SIZE);
  // 叠一层地表图，保留农田和山体的纹理
  g.globalAlpha = 0.3;
  g.drawImage(world.groundCanvas, 0, 0, SIZE, SIZE);
  g.globalAlpha = 1;
  g.fillStyle = 'rgba(28,33,36,.42)';
  g.fillRect(0, 0, SIZE, SIZE);
  g.fillStyle = '#3f474b';
  for (const b of world.net.blocks) {
    if (b.area > 60000 || b.cx > riverX(b.cz)) continue;
    g.beginPath();
    b.polygon.forEach((p, i) => (i ? g.lineTo(toMap(p.x), toMap(p.z)) : g.moveTo(toMap(p.x), toMap(p.z))));
    g.fill();
  }
  g.fillStyle = '#41543d';
  g.fillRect(toMap(PARK.x0 + 9), toMap(PARK.z0 + 9), (PARK.x1 - PARK.x0 - 18) * K, (PARK.z1 - PARK.z0 - 18) * K);
  // 河
  g.fillStyle = '#3f7189';
  g.beginPath();
  for (let z = -WORLD_HALF; z <= WORLD_HALF; z += 12) g.lineTo(toMap(riverX(z) - riverHalf(z)), toMap(z));
  for (let z = WORLD_HALF; z >= -WORLD_HALF; z -= 12) g.lineTo(toMap(riverX(z) + riverHalf(z)), toMap(z));
  g.fill();
  g.beginPath();
  g.ellipse(toMap(PARK_LAKE.x), toMap(PARK_LAKE.z), PARK_LAKE.rx * K, PARK_LAKE.rz * K, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#5b656a';
  for (const f of world.feet.all) {
    g.save();
    g.translate(toMap(f.x), toMap(f.z));
    g.rotate(-Math.atan2(f.s, f.c));
    g.fillRect(-f.hw * K, -f.hd * K, f.hw * 2 * K, f.hd * 2 * K);
    g.restore();
  }
  g.lineJoin = 'round';
  g.lineCap = 'round';
  const path = (r: Road) => {
    g.beginPath();
    r.samples.forEach((p, i) => (i ? g.lineTo(toMap(p.x), toMap(p.z)) : g.moveTo(toMap(p.x), toMap(p.z))));
    if (r.closed) g.closePath();
  };
  for (const pass of [0, 1]) for (const k of ORDER) for (const r of world.net.roads) {
    if (r.kind !== k) continue;
    const s = ROAD_STYLE[k];
    path(r);
    g.lineWidth = s.w * K + (pass ? 0 : 5);
    g.strokeStyle = pass ? s.c : '#20262a';
    g.stroke();
  }
  return c;
}

function arrow(g: CanvasRenderingContext2D, r: number) {
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(0, -r);
  g.lineTo(r * 0.72, r * 0.82);
  g.lineTo(0, r * 0.42);
  g.lineTo(-r * 0.72, r * 0.82);
  g.closePath();
  g.lineWidth = r * 0.72;
  g.strokeStyle = '#14181b';
  g.stroke();
  g.lineWidth = r * 0.4;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.fillStyle = '#e2281c';
  g.fill();
}

export class MiniMap {
  readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private zoom = 0.62;
  constructor(private readonly base: HTMLCanvasElement, readonly w = 248, readonly h = 166) {
    const d = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = w * d;
    this.canvas.height = h * d;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', '小地图');
  }
  draw(x: number, z: number, yaw: number, speed: number, dt: number) {
    const { g } = this;
    const d = this.canvas.width / this.w;
    this.zoom = damp(this.zoom, lerp(0.66, 0.34, clamp(speed / 60, 0, 1)), 1.6, dt);
    const k = this.zoom / K;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = '#2c3335';
    g.fillRect(0, 0, this.w, this.h);
    const cx = this.w / 2;
    const cy = this.h * 0.64;
    g.translate(cx, cy);
    g.rotate(yaw + Math.PI);
    g.scale(k, k);
    g.imageSmoothingQuality = 'high';
    g.drawImage(this.base, -toMap(x), -toMap(z));
    g.setTransform(d, 0, 0, d, 0, 0);
    // 北
    const nx = -Math.sin(yaw + Math.PI) * -1;
    const ny = -Math.cos(yaw + Math.PI);
    const t = Math.min((this.w / 2 - 13) / Math.max(1e-3, Math.abs(nx)), (ny < 0 ? cy - 13 : this.h - cy - 13) / Math.max(1e-3, Math.abs(ny)));
    g.fillStyle = '#14181b';
    g.beginPath();
    g.arc(cx + nx * t, cy + ny * t, 9.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = '600 11px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('北', cx + nx * t, cy + ny * t + 0.5);
    g.translate(cx, cy);
    arrow(g, 10);
  }
}

/** 全图：底图 + 地名 + 自己的位置 */
export function drawBigMap(canvas: HTMLCanvasElement, base: HTMLCanvasElement, me: { x: number; z: number; yaw: number } | null, labels = true) {
  const g = canvas.getContext('2d')!;
  const n = canvas.width;
  const k = n / SIZE;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.imageSmoothingQuality = 'high';
  g.drawImage(base, 0, 0, n, n);
  const css = n / (canvas.clientWidth || n);
  if (labels) {
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    const write = (s: string, x: number, z: number, px: number, color: string) => {
      g.font = `600 ${px * css}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
      g.lineWidth = 4 * css;
      g.strokeStyle = 'rgba(20,24,27,.85)';
      g.strokeText(s, toMap(x) * k, toMap(z) * k);
      g.fillStyle = color;
      g.fillText(s, toMap(x) * k, toMap(z) * k);
    };
    for (const [s, x, z, px] of LABELS) write(s, x, z, clamp(px * 0.6, 14, 20), '#ffffff');
    for (const i of INTERCHANGES) write(i.name, i.x * 0.93, i.z * 0.93, 12.5, '#c8d0d3');
  }
  if (me) {
    g.translate(toMap(me.x) * k, toMap(me.z) * k);
    g.rotate(Math.PI - me.yaw);
    g.scale(css, css);
    arrow(g, 13);
  }
}
