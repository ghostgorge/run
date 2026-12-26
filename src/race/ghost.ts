import { clamp } from '../core/math';
import { type RimId, type VehicleId, VEHICLES, type WingId } from '../vehicle/specs';
import type { Course } from './Course';
import { TRACKS } from './tracks';

/**
 * 影子：一场比赛里车的轨迹。每秒存 5 帧，位置精确到 3 厘米左右，
 * 压成一段能复制给朋友的文字（几千个字符）。
 */
export interface Ghost {
  track: string;
  car: VehicleId;
  color: number;
  name: string;
  /** 从发车到冲线的秒数 */
  time: number;
  rim?: RimId;
  wing?: WingId;
  /** 每帧 7 个数：x y z 和四元数，已经量化成整数 */
  data: Int32Array;
}
export const RATE = 5;
const CH = 7;
const POS = 32;
const ROT = 300;
/** 最长 20 分钟 */
const MAX = 20 * 60 * RATE;
const RIMS: RimId[] = ['five', 'twin', 'ten', 'mesh', 'dish', 'blade'];
const WINGS: WingId[] = ['stock', 'none', 'track'];
export const frames = (g: Ghost) => g.data.length / CH;

type V3 = { x: number; y: number; z: number };
type Q4 = V3 & { w: number };

/** 边跑边记 */
export class Recorder {
  private readonly out: number[] = [];
  private k = 0;
  /** 每个物理步调用一次，time 为发车后的秒数 */
  step(time: number, pos: V3, rot: Q4) {
    if (time < this.k / RATE - 1e-6 || this.k >= MAX) return;
    this.push(pos, rot);
  }
  private push(p: V3, q: Q4) {
    const { out } = this;
    const n = out.length;
    // 四元数正负等价，取和上一帧接近的那个
    const s = n && out[n - 4] * q.x + out[n - 3] * q.y + out[n - 2] * q.z + out[n - 1] * q.w < 0 ? -1 : 1;
    out.push(Math.round(p.x * POS), Math.round(p.y * POS), Math.round(p.z * POS), Math.round(q.x * s * ROT), Math.round(q.y * s * ROT), Math.round(q.z * s * ROT), Math.round(q.w * s * ROT));
    this.k++;
  }
  /** 冲线：补上最后一帧 */
  finish(meta: Omit<Ghost, 'data'>, pos: V3, rot: Q4): Ghost {
    this.push(pos, rot);
    return { ...meta, data: Int32Array.from(this.out) };
  }
}

export interface Pose { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number; /** 米每秒 */ speed: number }
/** 某一时刻影子在哪 */
export function poseAt(g: Ghost, time: number, out: Pose): Pose {
  const n = frames(g); const { data } = g;
  // 最后一帧在冲线那一刻，和前一帧的间隔不足一格
  const last = (n - 2) / RATE; const t = clamp(time, 0, g.time);
  let i = Math.min(n - 2, Math.floor(t * RATE)); if (i < 0) i = 0;
  const gap = i === n - 2 ? Math.max(0.02, g.time - last) : 1 / RATE;
  const f = clamp((t - i / RATE) * (1 / gap), 0, 1);
  const at = (k: number, c: number) => data[clamp(k, 0, n - 1) * CH + c];
  const jump = Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 2) - at(i, 2)) / POS;
  // 被放回赛道的那一下直接跳过去；平时用样条，转弯才圆
  const hop = jump / gap > 130;
  const spline = (c: number) => {
    const b = at(i, c) / POS; const d = at(i + 1, c) / POS;
    if (hop) return f < 0.5 ? b : d;
    const lim = (v: number, r: number) => (Math.abs(v - r) > 26 ? r : v);
    const a = lim(at(i - 1, c) / POS, b); const e = lim(at(i + 2, c) / POS, d);
    return b + 0.5 * f * (d - a + f * (2 * a - 5 * b + 4 * d - e + f * (3 * (b - d) + e - a)));
  };
  out.x = spline(0); out.y = spline(1); out.z = spline(2);
  const q = [3, 4, 5, 6].map((c) => (hop ? at(f < 0.5 ? i : i + 1, c) : at(i, c) * (1 - f) + at(i + 1, c) * f));
  const l = Math.hypot(...q) || 1;
  out.qx = q[0] / l; out.qy = q[1] / l; out.qz = q[2] / l; out.qw = q[3] / l;
  out.speed = hop ? 0 : jump / gap;
  return out;
}
/** 影子在每一帧跑了多远，和比赛里算里程的方法一样，再补上不足一格的零头；给出“跑到 s 处用了多久” */
export class Pace {
  private readonly s: Float32Array;
  constructor(private readonly g: Ghost, course: Course) {
    const n = frames(g);
    this.s = new Float32Array(n);
    let i = course.locate(g.data[0] / POS, g.data[2] / POS, -1).i;
    let s = course.from(i);
    let far = -Infinity;
    for (let k = 0; k < n; k++) {
      const h = course.locate(g.data[k * CH] / POS, g.data[k * CH + 2] / POS, i);
      if (h.off <= 34) {
        let d = course.d[h.i] - course.d[i];
        if (course.closed) { if (d > course.length / 2) d -= course.length; else if (d < -course.length / 2) d += course.length; }
        i = h.i; s += d;
      }
      far = Math.max(far, s + course.slack(g.data[k * CH] / POS, g.data[k * CH + 2] / POS, i));
      this.s[k] = far;
    }
  }
  private clock(k: number) { return k === this.s.length - 1 ? this.g.time : k / RATE; }
  /** 此刻跑了多远 */
  at(time: number) {
    const n = this.s.length; const t = clamp(time, 0, this.g.time);
    const k = Math.min(n - 2, Math.floor(t * RATE));
    const a = this.clock(k); const b = this.clock(k + 1);
    return this.s[k] + (this.s[k + 1] - this.s[k]) * clamp((t - a) / Math.max(1e-3, b - a), 0, 1);
  }
  /** 跑到 s 处是第几秒 */
  when(s: number) {
    let lo = 0; let hi = this.s.length - 1;
    if (s <= this.s[0]) return 0;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.s[m] < s) lo = m; else hi = m; }
    const d = this.s[hi] - this.s[lo];
    return this.clock(lo) + (this.clock(hi) - this.clock(lo)) * (d > 0 ? clamp((s - this.s[lo]) / d, 0, 1) : 1);
  }
}

// ───────── 分享代码 ─────────
/** 自适应二进制算术编码：给出源数据就是解码，不给就是编码 */
class Coder {
  private lo = 0; private hi = 0xffffffff; private x = 0; private at = 0;
  readonly out: number[] = [];
  constructor(private readonly src: Uint8Array | null = null) { if (src) for (let i = 0; i < 4; i++) this.x = ((this.x << 8) | this.next()) >>> 0; }
  private next() { return this.src![this.at++] ?? 0; }
  /** 源数据已经读过头了 */
  get spent() { return !!this.src && this.at > this.src.length + 4; }
  bit(m: Uint16Array, i: number, b = 0): number {
    const p = m[i]; const r = this.hi - this.lo;
    const mid = this.lo + Math.floor(r / 65536) * p + Math.floor(((r % 65536) * p) / 65536);
    const y = this.src ? (this.x <= mid ? 1 : 0) : b;
    if (y) { this.hi = mid; m[i] = p + ((65535 - p) >> 4); } else { this.lo = mid + 1; m[i] = p - (p >> 4); }
    while (((this.lo ^ this.hi) & 0xff000000) === 0) {
      if (this.src) this.x = ((this.x << 8) | this.next()) >>> 0; else this.out.push(this.hi >>> 24);
      this.lo = (this.lo << 8) >>> 0; this.hi = ((this.hi << 8) | 255) >>> 0;
    }
    return y;
  }
  end() { for (let i = 0; i < 4; i++) { this.out.push(this.lo >>> 24); this.lo = (this.lo << 8) >>> 0; } return this.out; }
}
const model = () => new Uint16Array(32 + 24 * 24).fill(32768);
/** 一个带符号整数：先写有几位，再写各位 */
function number(c: Coder, m: Uint16Array, v = 0) {
  const u = v < 0 ? -2 * v - 1 : 2 * v;
  const bits = u ? 32 - Math.clz32(u) : 0;
  let n = 0;
  while (n < 23 && c.bit(m, n, n < bits ? 1 : 0)) n++;
  let q = n ? 1 : 0;
  for (let k = n - 2; k >= 0; k--) q = q * 2 + c.bit(m, 32 + n * 24 + k, (u >> k) & 1);
  return q & 1 ? -(q + 1) / 2 : q / 2;
}
function series(c: Coder, count: number, data?: Int32Array) {
  const out = data ?? new Int32Array(count * CH);
  const ms = Array.from({ length: CH }, model);
  for (let k = 0; k < count && !c.spent; k++) for (let i = 0; i < CH; i++) {
    const at = k * CH + i;
    const a = k > 0 ? out[at - CH] : 0; const b = k > 1 ? out[at - CH * 2] : a;
    const guess = k > 1 ? 2 * a - b : a;
    const d = number(c, ms[i], data ? out[at] - guess : 0);
    if (!data) out[at] = guess + d;
  }
  return out;
}
const check = (d: Int32Array) => { let h = 7; for (const v of d) h = (Math.imul(h, 31) + v) | 0; return (h >>> 0) % 1000003; };
const PREFIX = 'RUN1.';
const to64 = (b: ArrayLike<number>) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const from64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const cleanName = (s: unknown) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 12);

export function encode(g: Ghost): string {
  const head = new TextEncoder().encode(JSON.stringify([g.track, g.car, g.color, cleanName(g.name), Math.round(g.time * 1000), frames(g), check(g.data), g.rim ? RIMS.indexOf(g.rim) : -1, g.wing ? WINGS.indexOf(g.wing) : -1]));
  const c = new Coder();
  series(c, frames(g), g.data);
  return PREFIX + to64([head.length, ...head, ...c.end()]);
}
/** 从一段文字里找出影子；不完整、不认识就返回 null */
export function decode(text: string): Ghost | null {
  const m = /RUN1\.([A-Za-z0-9_-]{40,60000})/.exec(text.replace(/\s+(?=[A-Za-z0-9_-])/g, (w, at: number) => (text.lastIndexOf(PREFIX, at) >= 0 ? '' : w)));
  if (!m) return null;
  try {
    const b = from64(m[1]);
    const [track, car, color, name, ms, count, sum, rim, wing] = JSON.parse(new TextDecoder().decode(b.subarray(1, 1 + b[0]))) as [string, VehicleId, number, string, number, number, number, number, number];
    if (!TRACKS.some((t) => t.id === track) || !VEHICLES.some((v) => v.id === car)) return null;
    if (![color, ms, count].every(Number.isInteger) || color < 0 || color > 0xffffff || count < 10 || count > MAX + 1) return null;
    const time = ms / 1000;
    if (Math.abs(time * RATE - (count - 2)) > 1.6) return null;
    const c = new Coder(b.subarray(1 + b[0]));
    const data = series(c, count);
    if (c.spent || check(data) !== sum) return null;
    for (let k = 0; k < data.length; k += CH) if (Math.abs(data[k]) > 4000 * POS || Math.abs(data[k + 1]) > 1000 * POS || Math.abs(data[k + 2]) > 4000 * POS) return null;
    return { track, car, color, name: cleanName(name), time, rim: RIMS[rim], wing: WINGS[wing], data };
  } catch { return null; }
}

// ───────── 存在本机 ─────────
const KEY = 'run.ghosts.v1';
const KEEP = 12;
/** mine：自己在各条赛道上的最好一次；friends：别人发来的，新的在前 */
const box: { mine: Record<string, string>; friends: string[] } = { mine: {}, friends: [] };
const cache = new Map<string, Ghost | null>();
try {
  const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<typeof box> | null;
  if (s?.mine && typeof s.mine === 'object') for (const [k, v] of Object.entries(s.mine)) if (typeof v === 'string') box.mine[k] = v;
  if (Array.isArray(s?.friends)) box.friends = s.friends.filter((v) => typeof v === 'string').slice(0, KEEP);
} catch { /* 没有本地存储就只在这次有效 */ }
const store = () => { try { localStorage.setItem(KEY, JSON.stringify(box)); } catch { /* 同上 */ } };
const open = (code: string) => { let g = cache.get(code); if (g === undefined) cache.set(code, (g = decode(code))); return g; };

export const mine = (track: string) => (box.mine[track] ? open(box.mine[track]) : null);
export const friends = (track: string) => box.friends.map(open).filter((g): g is Ghost => !!g && g.track === track);
/** 比自己存着的快才换 */
export function keepMine(g: Ghost) {
  const old = mine(g.track);
  if (old && old.time <= g.time) return false;
  const code = encode(g);
  box.mine[g.track] = code;
  cache.set(code, g);
  store();
  return true;
}
export function addFriend(text: string): Ghost | null {
  const g = decode(text);
  if (!g) return null;
  const code = encode(g);
  if (Object.values(box.mine).includes(code)) return g;
  box.friends = [code, ...box.friends.filter((c) => c !== code)].slice(0, KEEP);
  cache.set(code, g);
  store();
  return g;
}
export function dropFriend(g: Ghost) { box.friends = box.friends.filter((c) => open(c) !== g); store(); }
