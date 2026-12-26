import { clamp } from '../core/math';
import { type Kit, level, LEVELS, PARTS, RIM_NAMES } from '../vehicle/tuning';
import { VEHICLES } from '../vehicle/specs';
import { EIGHT } from './rivals';

export interface Best { time: number; lap: number }
export interface RaceSave {
  rating: number; raced: number; won: number;
  /** 已经赢过的榜上车手 */
  beaten: string[];
  best: Record<string, Best>;
  /** 警察会不会来 */
  police: boolean;
  track: string;
  /** 奖金，用来改装 */
  cash: number;
  /** 每辆车装了什么 */
  kits: Record<string, Kit>;
  /** 影子上写的名字 */
  name: string;
  /** 上次选的车 */
  car: string;
  /** 每位委托人做成了几单 */
  jobs: Record<string, number>;
}
/** 新玩家的启动资金：够买第一个零件 */
export const START_CASH = 2000;
const KEY = 'run.race.v1';
export const START_RATING = 1000;
export const save: RaceSave = { rating: START_RATING, raced: 0, won: 0, beaten: [], best: {}, police: true, track: 'midtown', cash: START_CASH, kits: {}, name: '', car: 'sport', jobs: {} };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    const s = JSON.parse(raw) as Partial<RaceSave>;
    for (const k of ['rating', 'raced', 'won'] as const) if (Number.isFinite(s[k])) save[k] = s[k]!;
    if (Array.isArray(s.beaten)) save.beaten = s.beaten.filter((id) => EIGHT.some((b) => b.id === id));
    if (s.best && typeof s.best === 'object') for (const [k, b] of Object.entries(s.best)) if (Number.isFinite(b?.time)) save.best[k] = { time: b.time, lap: Number.isFinite(b.lap) ? b.lap : 0 };
    if (typeof s.police === 'boolean') save.police = s.police;
    if (typeof s.track === 'string') save.track = s.track;
    if (Number.isFinite(s.cash)) save.cash = Math.max(0, Math.round(s.cash!));
    if (typeof s.name === 'string') save.name = s.name.slice(0, 12);
    if (s.jobs && typeof s.jobs === 'object') for (const [k, n] of Object.entries(s.jobs)) if (Number.isInteger(n) && n > 0) save.jobs[k] = Math.min(n, 9999);
    if (VEHICLES.some((v) => v.id === s.car)) save.car = s.car!;
    if (s.kits && typeof s.kits === 'object') for (const v of VEHICLES) {
      const k = s.kits[v.id];
      if (!k || typeof k !== 'object') continue;
      const kit: Kit = {};
      for (const p of PARTS) if (level(k, p.id)) kit[p.id] = level(k, p.id);
      if (RIM_NAMES.some(([id]) => id === k.rim)) kit.rim = k.rim;
      if (Number.isInteger(k.rimColor)) kit.rimColor = k.rimColor;
      if (k.wing === 'none' || k.wing === 'track') kit.wing = k.wing;
      save.kits[v.id] = kit;
    }
  }
} catch { /* 没有本地存储时每次从头开始 */ }
export function keep() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* 同上 */ } }

/** 一场比赛的奖金：看名次、路程；对手越强越多 */
export function prize(place: number, field: number, km: number, boss = false, first = false) {
  const share = boss ? (place === 1 ? 2.4 : 0.5) : [3, 2, 1.4, 1, 0.7, 0.5][place - 1] ?? 0.5;
  return Math.round(((260 + km * 95) * share * (field > 1 ? 1 : 0.6) + (first ? 2500 : 0)) / 10) * 10;
}
/** 甩掉警察的奖金 */
export const escapeCash = (top: number, meters: number) => (top < 1 ? 0 : Math.round((110 * top * top + 60 * top + Math.min(1500, meters * 0.05)) / 10) * 10);
export const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
export function earn(n: number) { save.cash += Math.max(0, Math.round(n)); keep(); }
/** 买下一级；钱不够或已满级返回 false */
export function buy(car: string, id: (typeof PARTS)[number]['id']) {
  const part = PARTS.find((p) => p.id === id)!; const kit = (save.kits[car] ??= {});
  const n = level(kit, id);
  if (n >= LEVELS || save.cash < part.cost[n]) return false;
  save.cash -= part.cost[n];
  kit[id] = n + 1;
  keep();
  return true;
}

/** 积分变化：和每个对手各比一次，取平均 */
export function ratingChange(mine: number, place: number, others: { rating: number; place: number }[]) {
  if (!others.length) return 0;
  const sum = others.reduce((a, o) => a + (place < o.place ? 1 : 0) - 1 / (1 + 10 ** ((o.rating - mine) / 400)), 0);
  return Math.round((sum / others.length) * 56);
}
/** 积分对应的车手水平 */
export const skillOf = (rating: number) => clamp(0.8 + ((rating - 850) / 1000) * 0.22, 0.76, 1.03);
/** 榜单从最后一名开始挑战：前一个赢了才解锁下一个 */
export const unlocked = (i: number, beaten: readonly string[] = save.beaten) => i === EIGHT.length - 1 || beaten.includes(EIGHT[i + 1].id);
/** 玩家在榜上的名次：没上榜为 9 */
export const standing = (beaten: readonly string[] = save.beaten) => { let n = EIGHT.length + 1; for (let i = EIGHT.length - 1; i >= 0 && beaten.includes(EIGHT[i].id); i--) n = i + 1; return n; };
