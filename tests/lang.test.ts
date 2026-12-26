import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { EN } from '../src/core/en';
import { SCRIPT } from '../src/voice/script';

const CJK = /[\u4e00-\u9fff]/;
const files = readdirSync('src', { recursive: true }).map(String).filter((f) => f.endsWith('.ts') && !f.endsWith('en.ts'));
const code = (f: string) => readFileSync(join('src', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
/** 只在念的时候用、不会显示出来的台词 */
const spoken = new Set<string>(Object.values(SCRIPT).filter(([who]) => !['dispatch', 'unit', 'swat', 'pilot'].includes(who) || false).map(([, s]) => s));
const QUIET = /^\[[a-z ]+\]/;
/** 只给中文界面用的数字；念路名用的列表 */
const SKIP = new Set([...'零一两三四五六七八九十', '中文', 'Language / 语言']);

test('界面上的每句中文都有英文', () => {
  const miss: string[] = [];
  for (const f of files) for (const m of code(f).matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
    const s = m[1];
    if (!CJK.test(s) || s in EN || SKIP.has(s) || spoken.has(s) || QUIET.test(s)) continue;
    miss.push(`${f}: ${s}`);
  }
  expect(miss).toEqual([]);
});
test('占位符两边对得上，英文里没有汉字', () => {
  const holes = (s: string) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join();
  expect(Object.entries(EN).filter(([a, b]) => holes(a) !== holes(b)).map(([a]) => a)).toEqual([]);
  expect(Object.values(EN).filter((s) => CJK.test(s))).toEqual([]);
});
test('带中文的模板字符串都换成了 t()', () => {
  const bad: string[] = [];
  for (const f of files) for (const m of code(f).matchAll(/`([^`]*)`/g)) if (CJK.test(m[1].replace(/\$\{[^}]*\}/g, '')) && !/缺少材质|匝道/.test(m[1])) bad.push(`${f}: ${m[1].slice(0, 60)}`);
  expect(bad).toEqual([]);
});
test('画在街景里的字没有汉字', () => {
  const bad = files.flatMap((f) => code(f).split('\n').filter((l) => /(fillText|strokeText)\(/.test(l) && CJK.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  const tables = ['world/textures.ts', 'vehicle/decals.ts', 'air/model.ts', 'police/BlockView.ts', 'game/RepairBays.ts', 'world/signs.ts', 'vehicle/cockpit.ts', 'foot/outfits.ts', 'foot/figure.ts'].filter((f) => CJK.test(code(f)));
  expect([...bad, ...tables]).toEqual([]);
});
