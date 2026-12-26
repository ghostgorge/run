import { clamp, clamp01 } from '../core/math';

/**
 * 星级规则，与画面和物理无关：
 *  - 犯事累积热度，热度换算成星级；没有警察看见时先记成报警线索
 *  - 被看见时处于“追捕”，丢失视线后转为“搜索”，搜索圈以最后目击点为中心
 *  - 搜索期间倒计时走完即消星；离开搜索圈倒计时更快
 */
export type Crime = 'speeding' | 'property' | 'hitCar' | 'hitPolice' | 'wreckPolice' | 'runBlock' | 'evading' | 'theft' | 'carjack' | 'stealPolice' | 'shoot' | 'hurtPolice' | 'downPolice' | 'runOver' | 'shove' | 'blast';
export const HEAT: Record<Crime, number> = { speeding: 0.5, property: 0.08, hitCar: 0.3, hitPolice: 0.42, wreckPolice: 0.75, runBlock: 0.6, evading: 0, theft: 0.3, carjack: 0.6, stealPolice: 0.8, shoot: 0.32, hurtPolice: 0.12, downPolice: 0.4, runOver: 0.5, shove: 0.25, blast: 0.7 };
/** 没人看见时，按这个比例算作群众报警 */
const REPORT = 0.45;
export const SEARCH_RADIUS = [0, 130, 170, 220, 270, 330];
export const SEARCH_TIME = [0, 18, 26, 34, 43, 54];
/** 刚出警时，指挥中心靠报警电话掌握位置：第一辆警车赶到之前不会跟丢（最多这么久），赶到后再留几秒 */
const GRACE = 25;
const MET = 5;
/** 追捕持续这么久会自动升一星（到 3 星为止；4、5 星只能靠继续闯祸） */
const ESCALATE = [0, 60, 100, 0, 0, 0];

export interface Place { x: number; y: number; z: number }
export type WantedState = 'clean' | 'chase' | 'search';

export class Wanted {
  stars = 0;
  heat = 0;
  /** 最高到几星：比赛时会压低 */
  cap = 5;
  state: WantedState = 'clean';
  /** 群众报警线索 0..1，满了变 1 星 */
  report = 0;
  readonly last: Place = { x: 0, y: 0, z: 0 };
  /** 消星进度 0..1 */
  hidden = 0;
  /** 是否在搜索圈内 */
  inside = true;
  private unseen = 0;
  private grace = 0;
  /** 本次追捕的统计 */
  readonly stats = { time: 0, top: 0, distance: 0, wrecked: 0, downed: 0 };

  onStars: (now: number, before: number) => void = () => undefined;
  onLost: () => void = () => undefined;
  onSpotted: () => void = () => undefined;
  onClear: () => void = () => undefined;

  get radius() { return SEARCH_RADIUS[this.stars]; }
  get left() { return (1 - this.hidden) * SEARCH_TIME[this.stars]; }

  private set(n: number) {
    const before = this.stars;
    const now = clamp(n, 0, this.cap);
    if (now === before) return;
    if (!before) Object.assign(this.stats, { time: 0, top: 0, distance: 0, wrecked: 0, downed: 0 });
    this.stars = now;
    this.stats.top = Math.max(this.stats.top, now);
    this.onStars(now, before);
  }
  /** 直接设为某星级（开局选择、测试） */
  force(stars: number, at: Place) {
    this.heat = stars;
    Object.assign(this.last, at);
    this.hidden = this.unseen = 0;
    this.grace = GRACE;
    this.inside = true;
    this.state = stars ? 'chase' : 'clean';
    this.set(stars);
  }
  crime(kind: Crime, at: Place, witnessed: boolean, scale = 1) {
    const h = HEAT[kind] * scale;
    if (!this.stars) {
      this.report += h * (witnessed ? 1 : REPORT);
      // 当着警察的面撞车，直接一星
      if (this.report < 1 && !(witnessed && h >= 0.25)) return;
      this.report = 0;
      this.heat = 1;
      Object.assign(this.last, at);
      this.unseen = witnessed ? 0 : 3;
      this.grace = witnessed ? MET : 0;
      this.state = witnessed ? 'chase' : 'search';
      this.hidden = 0;
      this.set(1);
      return;
    }
    // 星级越高，升星越难
    this.heat = Math.min(this.cap + 0.4, this.heat + h / (1 + this.stars * 0.28));
    if (!witnessed) { Object.assign(this.last, at); this.hidden = Math.max(0, this.hidden - 0.35); }
    this.set(Math.floor(this.heat));
  }
  update(dt: number, seen: boolean, at: Place, speed: number) {
    if (!this.stars) { this.report = Math.max(0, this.report - dt * 0.012); return; }
    this.stats.time += dt;
    this.stats.distance += speed * dt;
    this.grace -= dt;
    this.inside = Math.hypot(at.x - this.last.x, at.z - this.last.z) < this.radius;
    if (seen) {
      const was = this.state;
      this.unseen = 0;
      this.grace = Math.min(this.grace, MET);
      this.hidden = 0;
      this.inside = true;
      Object.assign(this.last, { x: at.x, y: at.y, z: at.z });
      this.state = 'chase';
      if (was === 'search') this.onSpotted();
      const e = ESCALATE[this.stars];
      if (e && this.stars < this.cap) { this.heat += dt / e; this.set(Math.floor(this.heat)); }
      return;
    }
    this.unseen += dt;
    if (this.state === 'chase') {
      // 刚离开视线时警察仍能凭直觉跟几秒
      if (this.unseen < 2.5 || this.grace > 0) { if (Math.hypot(at.x - this.last.x, at.z - this.last.z) < 60) Object.assign(this.last, { x: at.x, y: at.y, z: at.z }); }
      else { this.state = 'search'; this.onLost(); }
      return;
    }
    this.hidden = clamp01(this.hidden + (dt / SEARCH_TIME[this.stars]) * (this.inside ? 1 : 1.7));
    if (this.hidden >= 1) this.clear(true);
  }
  clear(escaped = false) {
    const had = this.stars > 0;
    this.heat = this.report = this.hidden = this.unseen = 0;
    this.state = 'clean';
    if (had && escaped) this.onClear();
    this.set(0);
  }
}
