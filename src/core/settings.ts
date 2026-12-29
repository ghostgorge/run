import { PHONE } from './device';

/** phone：手机、平板专用，不给电脑选 */
export type Quality = 'phone' | 'low' | 'medium' | 'high';
export interface Settings {
  quality: Quality;
  autoScale: boolean;
  /** 玩家自己选过画质，就不再替他改 */
  chosen: boolean;
  volume: number;
  mouse: number;
  invertY: boolean;
  shake: boolean;
  fps: boolean;
  /** 新闻直播小窗、播音员语音 */
  live: boolean;
  voice: boolean;
  /** 出发的时刻与天气；flow：开着的时候会自己变 */
  time: number;
  sky: string;
  flow: boolean;
  /** 琥珀色调 */
  amber: boolean;
  /** 界面语言 */
  lang: 'zh' | 'en';
}
const KEY = PHONE ? 'run.settings.phone.v1' : 'run.settings.v1';
const DEFAULTS: Settings = { quality: PHONE ? 'phone' : 'medium', autoScale: true, chosen: false, volume: 0.7, mouse: 1, invertY: false, shake: true, fps: PHONE, live: !PHONE, voice: true, time: 2, sky: 'clear', flow: true, amber: true, lang: typeof document !== 'undefined' && !/^zh/i.test(navigator.language) ? 'en' : 'zh' };

export const settings: Settings = { ...DEFAULTS };
try {
  const raw = localStorage.getItem(KEY);
  if (raw) {
    const saved = JSON.parse(raw) as Partial<Settings>;
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (settings as unknown as Record<string, unknown>)[k] = saved[k];
    }
  }
} catch { /* 隐私模式下没有本地存储，使用默认值 */ }
if (PHONE) settings.quality = 'phone'; else if (settings.quality === 'phone') settings.quality = 'medium';

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* 同上 */ }
}
