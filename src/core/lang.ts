import { PHONE } from './device';
import { EN } from './en';
import { settings } from './settings';
import { TOUCH } from './touchText';

export type Lang = 'zh' | 'en';
export const lang = (): Lang => settings.lang;

/**
 * 界面文字。源码里直接写中文，英文界面查 en.ts 的对照表；{0}、{1} 是要填进去的内容。
 * 只管界面和字幕：街景里的招牌、车身上的字永远是英文，不走这里。
 */
export function t(zh: string, ...args: (string | number)[]): string {
  // 手机上没有键盘，提到按键的句子换一种说法
  if (PHONE && zh in TOUCH) zh = TOUCH[zh];
  const s = settings.lang === 'en' ? (EN[zh] ?? zh) : zh;
  return args.length ? s.replace(/\{(\d)\}/g, (_: string, i: string) => String(args[Number(i)] ?? '')) : s;
}
