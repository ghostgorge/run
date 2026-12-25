import { Physics, RAPIER } from '../src/core/physics';
import { TriSoup } from '../src/core/geo';
import { type DriveInput, VehiclePhysics } from '../src/vehicle/VehiclePhysics';
import type { VehicleSpec } from '../src/vehicle/specs';

export const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
export const GAS: DriveInput = { ...IDLE, throttle: 1 };

/** 一块很大的平坦柏油路 */
export async function flat() {
  const p = await Physics.create();
  const s = new TriSoup();
  s.quad([-4000, 0, 4000], [4000, 0, 4000], [4000, 0, -4000], [-4000, 0, -4000]);
  p.addSoup(s, 'asphalt');
  p.world.step();
  return p;
}
export function spawn(p: Physics, spec: VehicleSpec) {
  const c = new VehiclePhysics(p, spec);
  c.place(0, 0.05, 0, 0);
  p.world.step();
  return c;
}
export function run(p: Physics, c: VehiclePhysics, seconds: number, input: DriveInput | ((t: number) => DriveInput), each?: (t: number) => boolean | void) {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    c.pre(typeof input === 'function' ? input(i / 60) : input);
    p.world.step();
    c.post();
    if (each?.(i / 60)) return i / 60;
  }
  return seconds;
}
export { RAPIER };
