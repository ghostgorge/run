import { Color, Vector3 } from 'three';
import { clamp, clamp01, lerp, smoothstep } from '../core/math';
import { COND } from '../core/conditions';

export type SkyKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';
interface WeatherSpec { name: string; /** 云量、阴沉、雨、雾、雷 */ cloud: number; gloom: number; rain: number; fog: number; storm: number; /** 之后可能变成什么 */ next: [SkyKind, number][] }
export const WEATHER: Record<SkyKind, WeatherSpec> = {
  clear: { name: '晴', cloud: 0.12, gloom: 0, rain: 0, fog: 0, storm: 0, next: [['cloudy', 3], ['fog', 1]] },
  cloudy: { name: '多云', cloud: 0.72, gloom: 0.62, rain: 0, fog: 0.06, storm: 0, next: [['clear', 3], ['rain', 3], ['storm', 1]] },
  rain: { name: '雨', cloud: 1, gloom: 0.9, rain: 0.6, fog: 0.16, storm: 0, next: [['cloudy', 3], ['storm', 1.5], ['fog', 0.6]] },
  storm: { name: '雷雨', cloud: 1, gloom: 1, rain: 1, fog: 0.22, storm: 1, next: [['rain', 3], ['cloudy', 1]] },
  fog: { name: '大雾', cloud: 0.5, gloom: 0.55, rain: 0, fog: 1, storm: 0, next: [['clear', 2], ['cloudy', 2]] },
};
export const SKY_KINDS = Object.keys(WEATHER) as SkyKind[];
export const TIMES = [{ name: '清晨', hour: 6.75 }, { name: '正午', hour: 12 }, { name: '傍晚', hour: 17 }, { name: '夜里', hour: 21.5 }] as const;

const SUNRISE = 5.5;
const SUNSET = 19;
/** 太阳方向。下午四点四十分左右与画面基准一致：西南方、高约三十度 */
export function sunAt(hour: number, out = new Vector3()) {
  const u = (hour - SUNRISE) / (SUNSET - SUNRISE);
  // 中午走得慢，早晚走得快
  const a = Math.PI * (u >= 0 && u <= 1 ? u + 0.124 * Math.sin(2 * Math.PI * u) : u < 0 ? u * 1.78 : 1 + (u - 1) * 1.78);
  const s = Math.sin(a);
  const tilt = 0.859 - 0.34 * smoothstep(0.777, 1, s);
  return out.set(Math.cos(a), s * Math.cos(tilt), Math.abs(s) * Math.sin(tilt) + 0.02).normalize();
}
/** 月亮：夜里从东南走到西南 */
export function moonAt(hour: number, out = new Vector3()) {
  const u = clamp01((((hour - 18.6 + 24) % 24)) / 11.8);
  const a = lerp(0.62, 2.52, u);
  return out.set(Math.cos(a), Math.sin(a) * 0.72, Math.sin(a) * 0.6).normalize();
}

/** 某一时刻的光照与配色 */
interface Key {
  t: number;
  /** 主光（太阳或月亮）颜色与强度 */
  sun: number; sunK: number;
  /** 半球光：天、地、强度 */
  sky: number; gnd: number; hemi: number;
  hor: number; mid: number; zen: number;
  fog: number; dense: number;
  /** 曝光 */
  expo: number;
}
const NIGHT = { sun: 0x9db8ee, sunK: 0.62, sky: 0x38507e, gnd: 0x23242e, hemi: 0.62, hor: 0x232a3c, mid: 0x111b36, zen: 0x070d20, fog: 0x1a2234, dense: 0.0008, expo: 1.22 };
const KEYS: Key[] = [
  { t: 0, ...NIGHT },
  { t: 4.5, ...NIGHT },
  { t: 5.35, sun: 0xffa878, sunK: 0, sky: 0x66769e, gnd: 0x3c383a, hemi: 0.72, hor: 0xc98a70, mid: 0x546a9a, zen: 0x1c305e, fog: 0x606880, dense: 0.001, expo: 1.1 },
  { t: 6.4, sun: 0xffb079, sunK: 2.5, sky: 0xaebcd6, gnd: 0x84705c, hemi: 0.95, hor: 0xf7c79a, mid: 0x93b4d6, zen: 0x3a6aa8, fog: 0xc4b8b0, dense: 0.00115, expo: 0.98 },
  { t: 8, sun: 0xffdfb4, sunK: 4.1, sky: 0xcfdcea, gnd: 0x9a8a6c, hemi: 1.15, hor: 0xeadfca, mid: 0x86b6e0, zen: 0x2a68b4, fog: 0xbac6ca, dense: 0.00078, expo: 0.92 },
  { t: 12, sun: 0xfff1dc, sunK: 4.7, sky: 0xd4e3ef, gnd: 0xa2957a, hemi: 1.2, hor: 0xdde6e8, mid: 0x7cb2e2, zen: 0x2563b2, fog: 0xb4c6d0, dense: 0.00062, expo: 0.88 },
  { t: 15, sun: 0xffe6c4, sunK: 4.6, sky: 0xd3dfe8, gnd: 0xa08f70, hemi: 1.18, hor: 0xe8dcc6, mid: 0x82b4dc, zen: 0x2866b0, fog: 0xbac2c2, dense: 0.00066, expo: 0.9 },
  // 画面基准
  { t: 16.67, sun: 0xffd9a8, sunK: 4.3, sky: 0xd2dbe2, gnd: 0xa08a66, hemi: 1.15, hor: 0xefd2ae, mid: 0x86b4d8, zen: 0x2c67ad, fog: 0xc4c1b7, dense: 0.00072, expo: 0.92 },
  { t: 17.9, sun: 0xffb674, sunK: 3.7, sky: 0xc4c6d4, gnd: 0x8e765e, hemi: 1.0, hor: 0xf6ba86, mid: 0x95a9cc, zen: 0x355f9c, fog: 0xc9ac98, dense: 0.00078, expo: 0.96 },
  { t: 18.6, sun: 0xff9a5e, sunK: 1.9, sky: 0x9ca4b8, gnd: 0x665450, hemi: 0.85, hor: 0xf09058, mid: 0x8a8cb2, zen: 0x2e4886, fog: 0xa48a90, dense: 0.00084, expo: 1.03 },
  { t: 19.15, sun: 0xff8a58, sunK: 0, sky: 0x66749a, gnd: 0x3c383e, hemi: 0.74, hor: 0xb8665c, mid: 0x545a8c, zen: 0x1b2c56, fog: 0x625e7a, dense: 0.00084, expo: 1.12 },
  { t: 20.1, sun: 0x9db8ee, sunK: 0.4, sky: 0x3c5078, gnd: 0x26252e, hemi: 0.64, hor: 0x3a3950, mid: 0x18243f, zen: 0x0a1330, fog: 0x242b3e, dense: 0.0008, expo: 1.2 },
  { t: 21, ...NIGHT },
  { t: 24, ...NIGHT },
];
const rows = KEYS.map((k) => ({ ...k, c: { sun: new Color(k.sun), sky: new Color(k.sky), gnd: new Color(k.gnd), hor: new Color(k.hor), mid: new Color(k.mid), zen: new Color(k.zen), fog: new Color(k.fog) } }));
type Tone = keyof (typeof rows)[number]['c'];
const TONES: Tone[] = ['sun', 'sky', 'gnd', 'hor', 'mid', 'zen', 'fog'];
const lum = (c: Color) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

export class Mood {
  /** 主光方向（指向太阳或月亮）；太阳本身的方向；月亮的方向 */
  readonly dir = new Vector3();
  readonly solar = new Vector3();
  readonly lunar = new Vector3();
  sunK = 4.3; hemi = 1.15; dense = 0.00072; expo = 0.92;
  /** 默认是画面基准那一刻的颜色 */
  readonly c: Record<Tone, Color> = { sun: new Color(0xffd9a8), sky: new Color(0xd2dbe2), gnd: new Color(0xa08a66), hor: new Color(0xefd2ae), mid: new Color(0x86b4d8), zen: new Color(0x2c67ad), fog: new Color(0xc4c1b7) };
  /** 夜色、路灯亮度、星星、太阳光束 */
  night = 0; lamps = 0; stars = 0; rays = 1;
  /** 阴天的灰 */
  gloom = 0; cloud = 0;
}
const _g = new Color();

/** 游戏里的时间与天气 */
export class Climate {
  hour = 17;
  kind: SkyKind = 'clear';
  /** 时间和天气会不会自己变 */
  flow = true;
  cloud = WEATHER.clear.cloud; gloom = 0; rain = 0; fog = 0; storm = 0;
  /** 路面有多湿：下雨时慢慢变湿，停了慢慢干 */
  wet = 0;
  /** 闪电的亮度；bolt 为最近一次闪电的方位和远近 */
  flash = 0;
  readonly bolt = { yaw: 0, far: 1000, age: 99, seed: 0 };
  readonly mood = new Mood();
  onFlash: (far: number, yaw: number) => void = () => undefined;
  private left = 220;
  private strike = 5;
  private flicker: number[] = [];
  constructor(private readonly rand: () => number = Math.random) { this.settle(); }

  /** 直接换到某个时刻、某种天气 */
  set(hour: number, kind: SkyKind) {
    this.hour = ((hour % 24) + 24) % 24;
    this.kind = kind;
    this.left = 200 + this.rand() * 200;
    const w = WEATHER[kind];
    this.cloud = w.cloud; this.gloom = w.gloom; this.rain = w.rain; this.fog = w.fog; this.storm = w.storm;
    this.wet = w.rain > 0 ? Math.min(1, 0.55 + w.rain * 0.5) : 0;
    this.flash = 0;
    this.flicker.length = 0;
    this.settle();
  }
  /** 天气换一种，慢慢过渡 */
  turn(kind: SkyKind) { this.kind = kind; this.left = 200 + this.rand() * 220; }

  step(dt: number, flow = this.flow) {
    if (flow) {
      // 白天一小时约两分钟，夜里走得快些
      this.hour = (this.hour + dt / (this.hour > 20 || this.hour < 4.5 ? 80 : 120)) % 24;
      if ((this.left -= dt) <= 0) {
        const { next } = WEATHER[this.kind];
        let r = this.rand() * next.reduce((a, [, k]) => a + k, 0);
        this.turn(next.find(([, k]) => (r -= k) <= 0)?.[0] ?? next[0][0]);
      }
    }
    const w = WEATHER[this.kind];
    const go = (v: number, to: number, rate: number) => v + clamp(to - v, -rate * dt, rate * dt);
    this.cloud = go(this.cloud, w.cloud, 0.045);
    this.gloom = go(this.gloom, w.gloom, 0.045);
    // 云先上来，雨才落下
    this.rain = go(this.rain, w.rain * smoothstep(0.55, 0.9, this.gloom), 0.06);
    this.fog = go(this.fog, w.fog, 0.03);
    this.storm = go(this.storm, w.storm, 0.05);
    this.wet = go(this.wet, this.rain > 0.02 ? Math.min(1, 0.55 + this.rain * 0.5) : 0, this.rain > 0.02 ? 0.02 + this.rain * 0.035 : 0.0072);
    this.lightning(dt);
    this.settle();
  }
  private lightning(dt: number) {
    this.bolt.age += dt;
    this.flash = Math.max(0, this.flash - dt * 7);
    for (let i = this.flicker.length - 1; i >= 0; i--) if ((this.flicker[i] -= dt) <= 0) { this.flicker.splice(i, 1); this.flash = 0.55 + this.rand() * 0.45; }
    if (this.storm < 0.4) { this.strike = 3; return; }
    if ((this.strike -= dt) > 0) return;
    this.strike = 5 + this.rand() * 13;
    this.bolt.yaw = this.rand() * Math.PI * 2;
    this.bolt.far = 350 + this.rand() * 1500;
    this.bolt.age = 0;
    this.bolt.seed = this.rand();
    this.flicker = [0.001, 0.07 + this.rand() * 0.05, ...(this.rand() < 0.6 ? [0.2 + this.rand() * 0.12] : [])];
    this.onFlash(this.bolt.far, this.bolt.yaw);
  }

  /** 由时间与天气算出光照，并写入对玩法的影响 */
  private settle() {
    const { mood: m, hour } = this;
    let i = 0;
    while (i < rows.length - 2 && rows[i + 1].t <= hour) i++;
    const a = rows[i];
    const b = rows[i + 1];
    const t = clamp01((hour - a.t) / (b.t - a.t));
    for (const k of TONES) m.c[k].copy(a.c[k]).lerp(b.c[k], t);
    m.sunK = lerp(a.sunK, b.sunK, t); m.hemi = lerp(a.hemi, b.hemi, t); m.dense = lerp(a.dense, b.dense, t); m.expo = lerp(a.expo, b.expo, t);
    sunAt(hour, m.solar);
    moonAt(hour, m.lunar);
    const day = hour > 5.35 && hour < 19.15;
    m.dir.copy(day ? m.solar : m.lunar);
    // 太阳贴着地平线时压住最低角度，影子不至于拉到无穷远
    if (m.dir.y < 0.1) m.dir.setY(0.1).normalize();
    m.night = Math.max(smoothstep(18.45, 19.7, hour), 1 - smoothstep(5, 6.1, hour));
    const { gloom: g, cloud, storm, fog, rain } = this;
    m.gloom = g; m.cloud = cloud;
    const light = 1 - m.night;
    // 阴天：直射光没了，天空变成一整块柔光
    m.sunK *= (1 - 0.95 * g * g) * (1 - 0.35 * g) ;
    // 夜里云层把城市的灯光反下来，不至于漆黑一片
    m.hemi *= 1 + g * 0.42 * light - storm * 0.34 * light + g * 0.85 * m.night;
    const mute = (c: Color, k: number, dim: number, blue = 1.06) => { const y = lum(c) * dim; c.lerp(_g.setRGB(y * 0.94, y, y * blue), k * g); };
    mute(m.c.sky, 0.8, 1, 1.05); mute(m.c.gnd, 0.6, 0.9, 1.02);
    mute(m.c.hor, 0.92, 0.72 - storm * 0.26); mute(m.c.mid, 0.92, 1.02 - storm * 0.42); mute(m.c.zen, 0.92, 2.3 - storm * 1.1);
    mute(m.c.fog, 0.85, 0.86 - storm * 0.26);
    m.dense += fog ** 1.6 * 0.0105 + rain * 0.0011 + g * 0.0002;
    // 大雾里天空也看不清，全融进雾色
    for (const [c, k] of [[m.c.hor, 0.96], [m.c.mid, 0.9], [m.c.zen, 0.75]] as const) c.lerp(m.c.fog, smoothstep(0.35, 1, fog) * k);
    m.lamps = Math.max(m.night, smoothstep(0.75, 1, g) * (0.3 + 0.4 * storm), smoothstep(0.5, 1, fog) * 0.5);
    m.stars = smoothstep(19.4, 20.6, hour) + (1 - smoothstep(4.2, 5.4, hour));
    m.stars = clamp01(m.stars) * (1 - smoothstep(0.1, 0.6, g)) * (1 - smoothstep(0.2, 0.8, fog));
    m.rays = clamp01((m.solar.y - 0.02) * 12) * (1 - smoothstep(0.1, 0.6, g)) * light;
    m.expo *= 1 + 0.1 * g * light + 0.16 * g * m.night;
    COND.grip = 1 - 0.23 * this.wet;
    COND.wet = this.wet;
    COND.dark = m.night;
    COND.haze = clamp(1 - 0.62 * smoothstep(0.1, 1, fog) - 0.2 * rain - 0.1 * storm, 0.3, 1);
  }
  get clock() { const h = Math.floor(this.hour); const m = Math.floor((this.hour - h) * 60); return `${String(h).padStart(2, '0')}:${String(m - (m % 5)).padStart(2, '0')}`; }
  get name() { return WEATHER[this.kind].name; }
}
