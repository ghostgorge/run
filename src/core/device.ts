/**
 * 在手机、平板上运行：用减负过的画面。
 * 电脑（包括带触摸屏的笔记本）不算；iPadOS 自称 Mac，但 Mac 没有多点触控。
 */
const nav: { userAgent?: string; maxTouchPoints?: number } | undefined = typeof document === 'undefined' ? undefined : navigator;
export const PHONE = !!nav && (/Android|iPhone|iPad|iPod|OpenHarmony|Mobile/i.test(nav.userAgent ?? '') || (/Macintosh/.test(nav.userAgent ?? '') && (nav.maxTouchPoints ?? 0) > 1));

/**
 * 手机上看得多远（米）：大块建筑、路面 / 栏杆招牌这类小东西 / 树林 / 地形。
 * 雾也跟着加浓，远处是淡出去的，不会突然冒出来。
 */
export const VIEW = { big: 380, small: 170, woods: 210, land: 1300, coarse: 200, fog: 0.0026 } as const;
