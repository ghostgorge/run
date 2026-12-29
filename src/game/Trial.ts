import { Driver, Path } from '../ai/Driver';
import type { LaneGraph } from '../ai/LaneGraph';
import { type Rng, makeRng } from '../core/math';
import type { DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';

/** 试驾多久（秒）；开头几秒镜头还在过渡、贴图还在上传，不算进成绩 */
export const TRIAL_TIME = 40;
const WARM = 4;
const SPEED = 24;
const KEY = 'run.trial.v1';

export interface TrialResult {
  /** 平均帧数；最卡的那 5% 时候的帧数；卡住超过 0.1 秒的次数 */
  fps: number; low: number; hitches: number;
  /** 画面实际像素、屏幕物理像素、清晰度（1 为没有降过） */
  size: [number, number]; screen: [number, number]; scale: number;
  gpu: string; software: boolean;
  /** smooth 流畅，ok 勉强，slow 太卡 */
  verdict: 'smooth' | 'ok' | 'slow';
}

/** 由一帧帧的间隔（毫秒）算出成绩 */
export function score(frames: readonly number[]) {
  const a = [...frames].sort((x, y) => x - y);
  if (!a.length) return { fps: 0, low: 0, hitches: 0, verdict: 'slow' as const };
  const fps = 1000 / (a.reduce((x, y) => x + y, 0) / a.length);
  const low = 1000 / a[Math.min(a.length - 1, Math.floor(a.length * 0.95))];
  // 显示器按固定节奏刷新，30 帧量出来常是 29.9，留一点余量
  const verdict = fps >= 29.5 && low >= 25 ? 'smooth' as const : fps >= 24 ? 'ok' as const : 'slow' as const;
  return { fps, low, hitches: a.filter((x) => x > 100).length, verdict };
}

/** 自动试驾：沿着路网自己开一段，每次路线都一样，成绩才好比较 */
export class Trial {
  readonly frames: number[] = [];
  time = 0;
  private readonly driver: Driver;
  private readonly rand: Rng = makeRng(11);
  private tick = 0;
  private idle = 0;

  constructor(car: VehiclePhysics, private readonly graph: LaneGraph, private readonly around: () => readonly { x: number; y: number; z: number }[], private readonly rescue: () => void) {
    this.driver = new Driver(car);
  }

  get done() { return this.time >= TRIAL_TIME; }
  get left() { return Math.max(0, Math.ceil(TRIAL_TIME - this.time)); }

  /** 每个物理步决定一次怎么开 */
  drive(): DriveInput {
    const { car } = this.driver;
    if (!this.driver.path || this.driver.remaining < 30) this.plan();
    if (this.tick++ % 6 === 0) this.driver.avoid(this.around().map((o) => ({ x: o.x, y: o.y, z: o.z, r: 1.2 })));
    this.driver.onPath(SPEED);
    this.idle = Math.abs(car.speed) < 1.5 ? this.idle + 1 : 0;
    if (this.idle > 240) { this.idle = 0; this.rescue(); this.driver.follow(null); }
    return this.driver.input;
  }
  private plan() {
    const { car } = this.driver;
    const here = this.graph.locate(car.pos.x, car.pos.z, car.pos.y, Math.atan2(car.fwd.x, car.fwd.z));
    if (!here) return;
    for (const q of this.graph.sample(car.pos.x, car.pos.z, 300, 900, 8, this.rand)) {
      const r = this.graph.route([{ spot: here, extra: 0 }], [{ link: q.link, s: q.s, dist: 0 }]);
      const path = r && Path.fromLinks(r.links, r.from, r.to, 9, 30, 2000);
      if (path && path.length > 120) { this.driver.follow(path); return; }
    }
  }
  /** 屏幕上过去了一帧 */
  frame(ms: number) {
    // 切到别的 App 再回来，中间不算
    if (ms > 3000) return;
    this.time += ms / 1000;
    if (this.time > WARM) this.frames.push(ms);
  }
}

/**
 * 网页突然被系统关掉（多半是内存不够）时来不及留话。
 * 所以先记下“正在做什么”，正常离开时擦掉；下次打开还在，就说明上次是被关掉的。
 */
export const mark = {
  set(what: 'load' | 'drive') { try { localStorage.setItem(KEY, what); } catch { /* 没有本地存储 */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* 同上 */ } },
  get(): 'load' | 'drive' | null { try { const v = localStorage.getItem(KEY); return v === 'load' || v === 'drive' ? v : null; } catch { return null; } },
};
