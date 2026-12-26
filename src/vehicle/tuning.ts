import type { RimId, ShapeId, VehicleSpec, WingId } from './specs';

/** 改装：性能件各三级，轮毂和尾翼只改外观 */
export type PartId = 'engine' | 'tires' | 'susp' | 'brakes' | 'nitro' | 'armor';
export type Kit = Partial<Record<PartId, number>> & { rim?: RimId; rimColor?: number; wing?: WingId };
export interface PartDef { id: PartId; name: string; what: string; cost: readonly [number, number, number] }
export const LEVELS = 3;
export const PARTS: readonly PartDef[] = [
  { id: 'engine', name: '发动机', what: '加速更猛，极速更高', cost: [1600, 3800, 8000] },
  { id: 'tires', name: '轮胎', what: '抓地更牢，弯里更快', cost: [1400, 3200, 7000] },
  { id: 'susp', name: '避震', what: '更低更硬，少侧倾', cost: [1000, 2400, 5200] },
  { id: 'brakes', name: '刹车', what: '刹得更短', cost: [900, 2200, 4800] },
  { id: 'nitro', name: '氮气', what: '罐子更大，追逐也能用', cost: [1500, 3400, 7200] },
  { id: 'armor', name: '加固车身', what: '更耐撞、更耐打', cost: [1000, 2400, 5200] },
];
export const RIM_NAMES: readonly [RimId, string][] = [['five', '五辐'], ['twin', '双五辐'], ['ten', '十辐'], ['mesh', '网状'], ['dish', '深碗'], ['blade', '涡轮']];
export const RIM_PAINTS = [0xc4cace, 0x2b2f34, 0xc79a3c, 0xe9e7e2, 0xb3261e] as const;
export const WING_NAMES: Record<WingId, string> = { stock: '原厂', none: '拆掉', track: '赛道大尾翼' };
/** 各车型能换的尾翼 */
export const wingsOf = (s: VehicleSpec): WingId[] => {
  const k: ShapeId = s.shape ?? s.id;
  return k === 'hyper' || k === 'coupe' ? ['stock', 'none', 'track'] : k === 'sport' || k === 'muscle' || k === 'sedan' ? ['stock', 'track'] : [];
};
export const level = (kit: Kit | undefined, id: PartId) => Math.max(0, Math.min(LEVELS, Math.floor(kit?.[id] ?? 0)));
/** 下一级多少钱；满级为 null */
export const price = (kit: Kit | undefined, p: PartDef) => p.cost[level(kit, p.id)] ?? null;

/** 装上改装件之后的规格；stock 指向原厂的 */
export function tuned(spec: VehicleSpec, kit?: Kit): VehicleSpec {
  if (!kit) return spec;
  const n = (id: PartId) => level(kit, id);
  const e = n('engine'); const g = n('tires'); const s = n('susp'); const b = n('brakes'); const a = n('armor');
  const r = spec.rating;
  return {
    ...spec, stock: spec,
    pull: spec.pull * (1 + 0.05 * e), topSpeed: spec.topSpeed * (1 + 0.025 * e), powerSpeed: spec.powerSpeed * (1 + 0.015 * e),
    gripF: spec.gripF * (1 + 0.035 * g), gripR: spec.gripR * (1 + 0.038 * g), offroad: Math.min(0.96, spec.offroad + 0.03 * g),
    brake: spec.brake * (1 + 0.07 * b),
    suspHz: spec.suspHz * (1 + 0.05 * s), suspDamp: Math.min(0.75, spec.suspDamp + 0.03 * s), roll: spec.roll * (1 - 0.14 * s), comY: spec.comY - 0.012 * s,
    rating: { speed: r.speed + 0.035 * e, accel: r.accel + 0.045 * e + 0.015 * g, handling: r.handling + 0.035 * g + 0.025 * s + 0.015 * b, tough: r.tough + 0.17 * a },
    nitro: n('nitro'), rim: kit.rim ?? spec.rim, rimColor: kit.rimColor ?? spec.rimColor, wing: kit.wing ?? spec.wing,
  };
}
