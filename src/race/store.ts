import { clamp } from '../core/math';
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
}
const KEY = 'run.race.v1';
export const START_RATING = 1000;
export const save: RaceSave = { rating: START_RATING, raced: 0, won: 0, beaten: [], best: {}, police: true, track: 'midtown' };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    const s = JSON.parse(raw) as Partial<RaceSave>;
    for (const k of ['rating', 'raced', 'won'] as const) if (Number.isFinite(s[k])) save[k] = s[k]!;
    if (Array.isArray(s.beaten)) save.beaten = s.beaten.filter((id) => EIGHT.some((b) => b.id === id));
    if (s.best && typeof s.best === 'object') for (const [k, b] of Object.entries(s.best)) if (Number.isFinite(b?.time)) save.best[k] = { time: b.time, lap: Number.isFinite(b.lap) ? b.lap : 0 };
    if (typeof s.police === 'boolean') save.police = s.police;
    if (typeof s.track === 'string') save.track = s.track;
  }
} catch { /* 没有本地存储时每次从头开始 */ }
export function keep() { try { localStorage.setItem(KEY, JSON.stringify(save)); } catch { /* 同上 */ } }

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
