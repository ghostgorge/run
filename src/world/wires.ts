/** 斜拉桥的塔和拉索：没有碰撞体，但直升机不能从中间穿过去 */
export interface Wires { x: number; z: number; tx: number; tz: number; span: number; half: number; top: number; deck: number }
export const WIRES: Wires[] = [];
