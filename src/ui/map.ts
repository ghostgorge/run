import { t } from '../core/lang';
import { clamp, damp, lerp } from '../core/math';
import { INTERCHANGES, riverHalf, riverX, type RoadKind, WORLD_HALF } from '../world/layout';
import type { Road } from '../world/network';
import { PARK, PARK_LAKE } from '../world/textures';
import type { World } from '../world/World';

export const SIZE = 2048;
const K = SIZE / (WORLD_HALF * 2);
export const toMap = (v: number) => (v + WORLD_HALF) * K;

const ROAD_STYLE: Record<RoadKind, { w: number; c: string }> = {
  dirt: { w: 5, c: '#8b7c61' }, village: { w: 8, c: '#9aa2a6' }, lane: { w: 9, c: '#9aa2a6' }, mountain: { w: 11, c: '#c3c9cb' }, country: { w: 11, c: '#b4bbbe' },
  street: { w: 13, c: '#b4bbbe' }, ramp: { w: 9, c: '#dcdfdd' }, avenue: { w: 19, c: '#e3e5e2' }, highway: { w: 25, c: '#ffffff' },
};
const ORDER: RoadKind[] = ['dirt', 'village', 'lane', 'mountain', 'country', 'street', 'avenue', 'ramp', 'highway'];

export const LABELS: [string, number, number, number][] = [
  ['中央区', -460, -120, 30], ['北站工业区', -470, -370, 26], ['河东', 330, 270, 26], ['麦田', 560, 480, 28], ['银水河', 62, -560, 24],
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

/** 地图上的警情 */
export interface Intel {
  units: { x: number; z: number; yaw: number; alert: boolean }[];
  /** 下车的警察 */
  feet?: { x: number; z: number; yaw: number; alert: boolean }[];
  blocks: { x: number; z: number; yaw: number; half: number; spikes: boolean }[];
  /** 搜索圈 */
  search: { x: number; z: number; r: number } | null;
  /** 警用直升机与它的探照灯、新闻直升机 */
  air?: { x: number; z: number; yaw: number; alert: boolean; spot: { x: number; z: number; r: number } | null } | null;
  press?: { x: number; z: number } | null;
  /** 0..1 之间循环，用于闪烁 */
  beat: number;
  /** 赛车：路线与对手 */
  route?: Route | null;
  /** 委托：带路的线、搜索圈、目标、委托人 */
  jobs?: { path: { x: ArrayLike<number>; z: ArrayLike<number> } | null; zone: { x: number; z: number; r: number } | null; goals: { x: number; z: number }[]; offers: { x: number; z: number; letter: string; on: boolean }[] } | null;
  /** 没有警察也不在做事，可以在地图上传送 */
  free?: boolean;
  rivals?: { x: number; z: number; place: number }[];
}
const RED = '#ff3b2e';
const BLUE = '#3f8cff';

/** 在已经平移、旋转、缩放到“米”的坐标系之外绘制：to 把世界坐标变成屏幕坐标 */
function drawIntel(g: CanvasRenderingContext2D, i: Intel, to: (x: number, z: number) => [number, number], turn: number, scale: number, size: number, edge = (p: [number, number]) => p) {
  if (i.jobs?.path) strokeRoute(g, { ...i.jobs.path, closed: false }, to, Math.max(size * 0.42, 4.5 * scale));
  if (i.jobs?.zone) {
    const [x, y] = to(i.jobs.zone.x, i.jobs.zone.z);
    g.beginPath(); g.arc(x, y, i.jobs.zone.r * scale, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,178,30,.24)'; g.fill();
    g.lineWidth = size * 0.3; g.strokeStyle = ROUTE; g.stroke();
  }
  for (const o of i.jobs?.offers ?? []) flag(g, ...to(o.x, o.z), size * (o.on ? 1.25 : 1.05), o.letter, ROUTE);
  (i.jobs?.goals ?? []).forEach((q, k) => {
    const [x, y] = k ? to(q.x, q.z) : edge(to(q.x, q.z));
    g.beginPath(); g.arc(x, y, size * (k ? 0.6 : 0.95), 0, Math.PI * 2);
    g.fillStyle = ROUTE; g.fill();
    g.lineWidth = size * 0.34; g.strokeStyle = '#14181b'; g.stroke();
    g.beginPath(); g.arc(x, y, size * (k ? 0.2 : 0.34), 0, Math.PI * 2); g.fillStyle = '#14181b'; g.fill();
  });
  if (i.route) { strokeRoute(g, i.route, to, Math.max(size * 0.55, 7 * scale)); if (i.route.finish) flag(g, ...to(...i.route.finish), size, 'F'); }
  for (const r of i.rivals ?? []) {
    const [x, y] = to(r.x, r.z);
    g.beginPath(); g.arc(x, y, size * 0.78, 0, Math.PI * 2);
    g.fillStyle = ROUTE; g.fill();
    g.lineWidth = size * 0.26; g.strokeStyle = '#14181b'; g.stroke();
    g.fillStyle = '#14181b'; g.font = `700 ${size * 1.3}px "Barlow Condensed",Arial,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(r.place ? String(r.place) : '◆', x, y + size * 0.06);
  }
  if (i.search) {
    const [x, y] = to(i.search.x, i.search.z);
    g.beginPath();
    g.arc(x, y, i.search.r * scale, 0, Math.PI * 2);
    g.fillStyle = 'rgba(226,40,28,.2)';
    g.fill();
    g.lineWidth = size * 0.3;
    g.strokeStyle = 'rgba(255,59,46,.85)';
    g.stroke();
    // 搜索时显示警车的视野，方便绕开
    for (const u of i.units) {
      const [a, b] = to(u.x, u.z);
      const dir = turn - u.yaw + Math.PI / 2;
      g.beginPath();
      g.moveTo(a, b);
      g.arc(a, b, 62 * scale + size, dir - 1.1, dir + 1.1);
      g.closePath();
      g.fillStyle = 'rgba(120,175,255,.3)';
      g.fill();
    }
  }
  for (const b of i.blocks) {
    const [x, y] = to(b.x, b.z);
    g.save();
    g.translate(x, y);
    g.rotate(turn - b.yaw);
    const w = Math.max(size * 1.5, b.half * scale);
    const h = size * 0.62;
    g.fillStyle = '#14181b';
    g.fillRect(-w - 1.5, -h / 2 - 1.5, w * 2 + 3, h + 3);
    g.fillStyle = b.spikes ? '#f5f4ef' : RED;
    g.fillRect(-w, -h / 2, w * 2, h);
    if (b.spikes) { g.fillStyle = '#14181b'; for (let k = -w + 1; k < w - 1; k += h * 1.1) { g.beginPath(); g.moveTo(k, h / 2); g.lineTo(k + h * 0.5, -h / 2); g.lineTo(k + h, h / 2); g.fill(); } }
    g.restore();
  }
  for (const u of i.feet ?? []) {
    const [x, y] = to(u.x, u.z);
    if (i.search) {
      // 步行的警察看得近一些
      const dir = turn - u.yaw + Math.PI / 2;
      g.beginPath();
      g.moveTo(x, y);
      g.arc(x, y, 34 * scale + size * 0.5, dir - 1.1, dir + 1.1);
      g.closePath();
      g.fillStyle = 'rgba(120,175,255,.34)';
      g.fill();
    }
    g.beginPath();
    g.arc(x, y, size * 0.36, 0, Math.PI * 2);
    g.fillStyle = u.alert ? RED : BLUE;
    g.fill();
    g.lineWidth = size * 0.17;
    g.strokeStyle = '#fff';
    g.stroke();
  }
  i.units.forEach((u, k) => {
    const [x, y] = to(u.x, u.z);
    g.beginPath();
    g.arc(x, y, size * 0.62, 0, Math.PI * 2);
    g.fillStyle = u.alert ? ((i.beat + (k % 2) * 0.5) % 1 < 0.5 ? RED : BLUE) : BLUE;
    g.fill();
    g.lineWidth = size * 0.24;
    g.strokeStyle = '#fff';
    g.stroke();
  });
  if (i.air?.spot) {
    const [x, y] = to(i.air.spot.x, i.air.spot.z);
    g.beginPath();
    g.arc(x, y, Math.max(size * 0.8, i.air.spot.r * scale), 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,246,214,.75)';
    g.fill();
  }
  if (i.press) { const [x, y] = to(i.press.x, i.press.z); drawChopper(g, x, y, 0, size * 0.72, '#f5f4ef', i.beat); }
  if (i.air) { const [x, y] = to(i.air.x, i.air.z); drawChopper(g, x, y, turn - i.air.yaw + Math.PI, size * 0.95, i.air.alert ? (i.beat < 0.5 ? RED : BLUE) : BLUE, i.beat); }
}

/** 直升机：机身加两片桨叶，桨叶随 beat 转 */
function drawChopper(g: CanvasRenderingContext2D, x: number, y: number, turn: number, size: number, color: string, beat: number) {
  g.save();
  g.translate(x, y);
  g.rotate(turn);
  const s = size;
  for (const [w, c] of [[s * 0.62, '#14181b'], [s * 0.34, color]] as const) {
    g.lineWidth = w;
    g.lineCap = 'round';
    g.strokeStyle = c;
    g.beginPath(); g.moveTo(0, s * 1.15); g.lineTo(0, -s * 0.2); g.moveTo(-s * 0.32, s * 1.15); g.lineTo(s * 0.32, s * 1.15); g.stroke();
    g.beginPath(); g.ellipse(0, -s * 0.3, s * 0.3, s * 0.52, 0, 0, Math.PI * 2); g.stroke(); g.fillStyle = color; g.fill();
  }
  g.rotate(beat * Math.PI);
  g.lineWidth = s * 0.2;
  g.strokeStyle = '#ffffff';
  g.beginPath(); g.moveTo(-s, -s); g.lineTo(s, s); g.moveTo(s, -s); g.lineTo(-s, s); g.stroke();
  g.restore();
}

export class MiniMap {
  readonly canvas = document.createElement('canvas');
  private readonly g = this.canvas.getContext('2d')!;
  private zoom = 0.62;
  /** mark：图上记号的大小 */
  constructor(private readonly base: HTMLCanvasElement, readonly w = 248, readonly h = 166, private readonly mark = 1) {
    const d = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = w * d;
    this.canvas.height = h * d;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', t('小地图'));
  }
  draw(x: number, z: number, yaw: number, speed: number, dt: number, intel: Intel | null = null, walking = false) {
    const { g } = this;
    const d = this.canvas.width / this.w;
    this.zoom = damp(this.zoom, walking ? 1.05 : lerp(0.66, 0.34, clamp(speed / 60, 0, 1)), 1.6, dt);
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
    if (intel) {
      const turn = yaw + Math.PI;
      const c = Math.cos(turn) * this.zoom;
      const s = Math.sin(turn) * this.zoom;
      drawIntel(g, intel, (px, pz) => [cx + (px - x) * c - (pz - z) * s, cy + (px - x) * s + (pz - z) * c], turn, this.zoom, 8 * this.mark, ([px, py]) => {
        // 目标在小地图外面时，贴在边上指方向
        const dx = px - cx; const dy = py - cy; const m = 12 * this.mark;
        const k = Math.min(1, (this.w / 2 - m) / Math.max(1e-3, Math.abs(dx)), (dy < 0 ? cy - m : this.h - cy - m) / Math.max(1e-3, Math.abs(dy)));
        return [cx + dx * k, cy + dy * k];
      });
    }
    // 北
    const nx = -Math.sin(yaw + Math.PI) * -1;
    const ny = -Math.cos(yaw + Math.PI);
    const t = Math.min((this.w / 2 - 13) / Math.max(1e-3, Math.abs(nx)), (ny < 0 ? cy - 13 : this.h - cy - 13) / Math.max(1e-3, Math.abs(ny)));
    g.fillStyle = '#14181b';
    g.beginPath();
    g.arc(cx + nx * t, cy + ny * t, 9.5 * this.mark, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = `600 ${11 * this.mark}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', cx + nx * t, cy + ny * t + 0.5);
    g.translate(cx, cy);
    arrow(g, 10 * this.mark);
  }
}

/** 赛道在地图上的样子 */
export interface Route { x: ArrayLike<number>; z: ArrayLike<number>; closed: boolean; length: number; /** 起点、终点的坐标 */ start?: [number, number]; finish?: [number, number] }
const ROUTE = '#ffb21e';
function strokeRoute(g: CanvasRenderingContext2D, r: Pick<Route, 'x' | 'z' | 'closed'>, to: (x: number, z: number) => [number, number], w: number) {
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.beginPath();
  for (let i = 0; i < r.x.length; i++) { const [x, y] = to(r.x[i], r.z[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
  if (r.closed) g.closePath();
  for (const [c, k] of [['#14181b', 1.9], [ROUTE, 1]] as const) { g.lineWidth = w * k; g.strokeStyle = c; g.stroke(); }
}
function flag(g: CanvasRenderingContext2D, x: number, y: number, s: number, text: string, color = '#f5f4ef') {
  g.beginPath(); g.arc(x, y, s, 0, Math.PI * 2);
  g.fillStyle = color; g.fill();
  g.lineWidth = s * 0.3; g.strokeStyle = '#14181b'; g.stroke();
  g.fillStyle = '#14181b';
  g.font = `700 ${s * 1.35}px "Barlow Condensed",Arial,sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + s * 0.08);
}
/** 选赛道时的小图：放大到刚好装下整条路线 */
export function drawRoute(canvas: HTMLCanvasElement, base: HTMLCanvasElement, r: Route) {
  const g = canvas.getContext('2d')!;
  const w = canvas.width; const h = canvas.height;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#2c3335';
  g.fillRect(0, 0, w, h);
  if (!r.x.length) return;
  let x0 = Infinity; let x1 = -Infinity; let z0 = Infinity; let z1 = -Infinity;
  for (let i = 0; i < r.x.length; i++) { x0 = Math.min(x0, r.x[i]); x1 = Math.max(x1, r.x[i]); z0 = Math.min(z0, r.z[i]); z1 = Math.max(z1, r.z[i]); }
  // 四周留出放旗子的地方
  const k = Math.min((w - 64) / (x1 - x0), (h - 64) / (z1 - z0));
  const cx = (x0 + x1) / 2; const cz = (z0 + z1) / 2;
  g.imageSmoothingQuality = 'high';
  g.globalAlpha = 0.72;
  g.drawImage(base, toMap(cx - w / k / 2), toMap(cz - h / k / 2), (w / k) * K, (h / k) * K, 0, 0, w, h);
  g.globalAlpha = 1;
  const to = (x: number, z: number): [number, number] => [(x - cx) * k + w / 2, (z - cz) * k + h / 2];
  strokeRoute(g, r, to, 9);
  if (r.finish) flag(g, ...to(...r.finish), 17, 'F');
  if (r.start) flag(g, ...to(...r.start), 17, 'S');
}

/** 全图：底图 + 地名 + 自己的位置 */
export function drawBigMap(canvas: HTMLCanvasElement, base: HTMLCanvasElement, me: { x: number; z: number; yaw: number } | null, labels = true, intel: Intel | null = null) {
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
      g.fillText(t(s), toMap(x) * k, toMap(z) * k);
    };
    for (const [s, x, z, px] of LABELS) write(s, x, z, clamp(px * 0.6, 14, 20), '#ffffff');
    for (const i of INTERCHANGES) write(i.name, i.x * 0.93, i.z * 0.93, 12.5, '#c8d0d3');
  }
  if (intel) drawIntel(g, intel, (x, z) => [toMap(x) * k, toMap(z) * k], 0, K * k, 11 * css);
  if (me) {
    g.translate(toMap(me.x) * k, toMap(me.z) * k);
    g.rotate(Math.PI - me.yaw);
    g.scale(css, css);
    arrow(g, 13);
  }
}
