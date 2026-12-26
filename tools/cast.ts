import { createHash } from 'node:crypto';
import { type Cast, HEADINGS, ROADS, type Clip, SCRIPT } from '../src/voice/script';

export const MODEL = 'eleven_v4';
/** 每个角色用谁的声音 */
export const ACTORS: Record<Cast, { id: string; stability: number; loud: number }> = {
  anchor: { id: '4AfodMgwXps9oZFhHzoj', stability: 0.4, loud: -17 },
  dispatch: { id: 'BqljjWyTnrioXPCNkCd4', stability: 0.5, loud: -18 },
  unit: { id: 'MI36FIkp9wRP7cpWKPTl', stability: 0.35, loud: -18 },
  swat: { id: 'WuLq5z7nEcrhppO0ZQJw', stability: 0.35, loud: -18 },
  pilot: { id: 'pU9NaAwkoR3v0Mrg3uKz', stability: 0.45, loud: -18 },
  copA: { id: 'pTOe8BQRdydOEIgv0wFL', stability: 0.3, loud: -17 },
  copB: { id: 'hZTuv9Zqrq4yHYrEmF1r', stability: 0.3, loud: -17 },
  woman: { id: 'ByhETIclHirOlWnWKhHc', stability: 0.3, loud: -17 },
  man: { id: '5mZxJZhSmJTjL7GoYfYI', stability: 0.3, loud: -17 },
};
/** 路名、方向由调度员一口气念完，再切开，语气才一致 */
export const STRIPS = {
  roads: `${ROADS.join('，')}。`,
  headings: `目标沿滨江大道，${HEADINGS.map((d) => `向${d}逃窜。`).join('')}`,
};
const hash = (cast: Cast, text: string) => createHash('sha1').update(`${MODEL}|${ACTORS[cast].id}|${text}`).digest('hex').slice(0, 12);
/** 每条录音的指纹：换了词或换了人就会变 */
export const stamps = (): Record<string, string> => ({
  ...Object.fromEntries((Object.keys(SCRIPT) as Clip[]).map((k) => [k, hash(...SCRIPT[k] as readonly [Cast, string])])),
  roads: hash('dispatch', STRIPS.roads), headings: hash('dispatch', STRIPS.headings),
});
