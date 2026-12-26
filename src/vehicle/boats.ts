import type { VehicleSpec } from './specs';

/** 船。车轮、悬挂一类的数值用不上，留着只为和车共用一套接口 */
const base = {
  id: 'boat', boat: true, axleF: 1.9, axleR: 1.9, track: 1.5, wheelR: 0.3, wheelW: 0.2, clearance: 0,
  suspHz: 2, suspDamp: 0.5, travel: 0.1, drive: 'rwd', brake: 6, gripF: 1, gripR: 1, offroad: 1, roll: 0, steerMax: 35, slide: 1, gears: 1,
} as const;

export const speedboat: VehicleSpec = {
  ...base, name: '激流 22', kind: '快艇', blurb: '两台船外机，贴着水面飞。河上没有红绿灯，也没有路障。',
  rating: { speed: 0.55, accel: 0.6, handling: 0.6, tough: 0.55 },
  colors: [0xc8291d, 0x15517d, 0xe0a526, 0x1f2326, 0x1f7a68, 0xeceae4],
  length: 6.6, width: 2.36, height: 1.5, mass: 1300, comY: 0.16,
  topSpeed: 116, pull: 8.2, powerSpeed: 15,
  sound: { base: 40, cyl: 6, growl: 0.85, bright: 0.72 },
};
export const policeboat: VehicleSpec = {
  ...speedboat, livery: 'police', name: '巡逻艇', kind: '警用巡逻艇', colors: [0xeeeeea],
  rating: { speed: 0.55, accel: 0.62, handling: 0.6, tough: 0.8 },
  length: 7.4, width: 2.6, height: 2.3, mass: 1900, topSpeed: 114, pull: 8.4,
};
