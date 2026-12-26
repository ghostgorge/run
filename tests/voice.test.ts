import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEADINGS, ROADS, roadIndex, SCRIPT, caption, type Clip, URGENT, words } from '../src/voice/script';
import { seconds } from '../src/voice/times';
import { RoadNetwork } from '../src/world/network';
import { stamps } from '../tools/cast';

const file = (id: string) => new URL(`../src/voice/clips/${id}.mp3`, import.meta.url);
const CLIPS = Object.keys(SCRIPT) as Clip[];

describe('配音', () => {
  it('每句台词、每个路名和方向都有录音', () => {
    const all = [...CLIPS, ...ROADS.map((_, i) => `road${i}`), ...HEADINGS.map((_, i) => `dir${i}`), 'runAlong'];
    for (const id of all) { expect(existsSync(file(id)), id).toBe(true); expect(statSync(file(id)).size, id).toBeGreaterThan(1500); }
  });
  it('录音和现在的台词一致：改了台词要重新生成', () => {
    const made = JSON.parse(readFileSync(new URL('../src/voice/clips/manifest.json', import.meta.url), 'utf8')) as Record<string, string>;
    expect(made).toEqual(stamps());
  });
  it('时长和字数对得上，没有截断或拖长', () => {
    for (const c of CLIPS) { const n = words(c).replace(/[^\u4e00-\u9fff]/g, '').length; expect(n / seconds(c), `${c} ${seconds(c)}`).toBeGreaterThan(1.4); expect(n / seconds(c), c).toBeLessThan(9); }
  });
  it('地图上有名字的路都能念出来', () => {
    for (const r of new RoadNetwork().roads) if (r.name) expect(roadIndex(r.name), r.name).toBeGreaterThanOrEqual(0);
  });
  it('字幕里没有给配音的提示词，电台带呼号', () => {
    for (const c of CLIPS) expect(words(c)).not.toMatch(/[[\]]/);
    for (const c of URGENT) expect(caption(c)).toMatch(/^(指挥中心|巡逻单位|空警一号)：/);
  });
});
