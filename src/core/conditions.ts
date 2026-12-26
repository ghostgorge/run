/** 天气与昼夜对玩法的影响；由气候模块每步写入，物理与警察读取。默认值为晴朗的白天 */
export const COND = {
  /** 路面抓地倍率 */
  grip: 1,
  /** 雨雾里能看多远（倍率） */
  haze: 1,
  /** 天有多黑 0..1 */
  dark: 0,
  /** 路面积水 0..1 */
  wet: 0,
};
/** 黑暗里的显眼程度：lit 为身上的光照 0..1（开着车灯、站在路灯下） */
export const seenInDark = (lit: number) => 1 - COND.dark * 0.52 * (1 - Math.min(1, lit));
