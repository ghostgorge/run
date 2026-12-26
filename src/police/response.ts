import type { VariantId } from '../vehicle/variants';

/** 各星级的出警规模 */
export interface Response {
  /** 同时在追的警车 */
  units: Partial<Record<VariantId, number>>;
  /** 补充一辆的间隔（秒） */
  interval: number;
  /** 追击最高车速 m/s，以及落后时的动力加成 */
  speed: number;
  boost: number;
  /** 撞击积极程度 0..1 */
  ram: number;
  /** 路障间隔（秒），0 为不设 */
  blocks: number;
  kinds: BlockKind[];
  maxBlocks: number;
  title: string;
  /** 警察看得见玩家的最远距离 */
  sight: number;
  /** 玩家步行时，最多同时下车多少人、几个人同时开火 */
  foot: number;
  shooters: number;
  /** 玩家下了河，派几艘巡逻艇 */
  boats: number;
}
export type BlockKind = 'check' | 'spikes' | 'wall' | 'fortress';

export const RESPONSE: Response[] = [
  { units: {}, interval: 9, speed: 0, boost: 1, ram: 0, blocks: 0, kinds: [], maxBlocks: 0, title: '', sight: 90, foot: 0, shooters: 0, boats: 0 },
  { units: { patrol: 2 }, interval: 5, speed: 44, boost: 1.02, ram: 0, blocks: 0, kinds: [], maxBlocks: 0, title: '巡逻车出动', sight: 92, foot: 4, shooters: 1, boats: 0 },
  { units: { patrol: 3 }, interval: 5.5, speed: 52, boost: 1.12, ram: 0.35, blocks: 30, kinds: ['check'], maxBlocks: 1, title: '前方设检查站', sight: 102, foot: 6, shooters: 2, boats: 1 },
  { units: { patrol: 3, interceptor: 3 }, interval: 4, speed: 66, boost: 1.2, ram: 0.7, blocks: 23, kinds: ['spikes', 'check', 'spikes', 'wall'], maxBlocks: 1, title: '追击车加入，路面放地刺', sight: 120, foot: 7, shooters: 2, boats: 2 },
  { units: { patrol: 2, interceptor: 4, swat: 2 }, interval: 3.4, speed: 76, boost: 1.28, ram: 0.9, blocks: 18, kinds: ['wall', 'spikes', 'wall'], maxBlocks: 2, title: '特警封路', sight: 135, foot: 9, shooters: 3, boats: 2 },
  { units: { interceptor: 5, swat: 4, armor: 2 }, interval: 2.8, speed: 84, boost: 1.34, ram: 1, blocks: 14, kinds: ['fortress', 'spikes', 'wall', 'fortress'], maxBlocks: 2, title: '全城封锁，装甲车出动', sight: 150, foot: 12, shooters: 4, boats: 3 },
];
/** 警车能承受的撞击总量 */
export const TOUGH: Partial<Record<VariantId, number>> = { patrol: 34, interceptor: 32, swat: 58, armor: 120 };
