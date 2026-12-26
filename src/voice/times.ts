import type { Clip } from './script';
import TIMES from './times.json';

/** 一句话念多少秒 */
export const seconds = (c: Clip) => (TIMES as Record<string, number>)[c] ?? 3;
