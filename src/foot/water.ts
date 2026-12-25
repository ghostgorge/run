import { riverMask, WATER_Y } from '../world/layout';

/** 该处如果是河道，返回水面高度（公园的湖很浅，可以直接蹚过去） */
export const waterAt = (x: number, z: number) => (riverMask(x, z) > 0.02 ? WATER_Y : null);
