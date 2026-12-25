import type { VariantId } from '../vehicle/variants';

export type Rank = 'patrol' | 'pursuit' | 'swat';
/** 每种警车坐几个人、什么兵种 */
export const CREW: Partial<Record<VariantId, { n: number; rank: Rank }>> = { patrol: { n: 2, rank: 'patrol' }, interceptor: { n: 1, rank: 'pursuit' }, swat: { n: 3, rank: 'swat' }, armor: { n: 3, rank: 'swat' } };
export const crewOf = (v: VariantId) => CREW[v]?.n ?? 1;
