/**
 * 赛道：一串路口编号，相邻两个之间必须有路直接相连。
 * “>X:in” 表示从上一个互通上高速，顺时针开到 X 互通再下来；“ring” 是整圈高速。
 */
export interface TrackDef {
  id: string;
  name: string;
  hint: string;
  path: string[];
  /** 首尾相接的赛道要跑几圈；0 为从起点到终点 */
  laps: number;
  /** 起跑线：离第一个路口的距离 */
  start: number;
}
export const TRACKS: TrackDef[] = [
  { id: 'midtown', name: '中央环线', hint: '高楼之间的直角弯，刹车点决定胜负', laps: 3, start: 150, path: ['c23', 'c33', 'c43', 'r3', 'r2', 'r1', 'c41', 'c31', 'c21', 'c22', 'c23'] },
  { id: 'riverside', name: '滨江冲刺', hint: '沿江全速推进，最后钻进老城窄巷', laps: 0, start: 90, path: ['c20', 'c30', 'c40', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'o8', 'o7', 'o6', 'S:in'] },
  { id: 'beltway', name: '环城高速', hint: '一整圈高速，拼尾流和氮气', laps: 1, start: 0, path: ['ring'] },
  { id: 'greenfield', name: '绿野拉力', hint: '柏油和土路交替，车尾一直在滑', laps: 2, start: 60, path: ['v1', 'v4', 'e3', 'f1', 'f2', 'f4', 'f3', 'v5', 'v2', 'v1'] },
  { id: 'ridge', name: '云岭下山', hint: '翻过山顶，一路发卡弯冲到山脚', laps: 0, start: 60, path: ['e1', 'e2', 'm1', 'v5', 'v2'] },
  { id: 'crossing', name: '横贯河湾', hint: '高速、大桥、乡道、老城，全都要跑', laps: 0, start: 70, path: ['c23', 'c33', 'c43', 'r3', 'e1', 'v1', 'v2', 'v5', 'E:in', '>S:in', 'o6', 'o2', 'c25', 'c24', 'c23'] },
];
export const trackOf = (id: string) => TRACKS.find((q) => q.id === id) ?? TRACKS[0];
