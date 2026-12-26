import { specOf, type VehicleSpec } from './specs';

/** 不能开、但会出现在路上的车型：车流与警车 */
export type VariantId = 'sport' | 'hyper' | 'coupe' | 'muscle' | 'hatch' | 'wagon' | 'sedan' | 'suv' | 'pickup' | 'van' | 'truck' | 'taxi' | 'patrol' | 'interceptor' | 'swat' | 'armor';

const sedan = specOf('sedan');
const sport = specOf('sport');
const suv = specOf('suv');
const pickup = specOf('pickup');
const hyper = specOf('hyper');
const coupe = specOf('coupe');
const muscle = specOf('muscle');
const hatch = specOf('hatch');

const wagon: VehicleSpec = { ...sedan, shape: 'wagon', name: '旅行车', kind: '旅行车', colors: [0x3c5a4a, 0xd9d6cc, 0x23272b, 0x7a2f2a, 0x8a94a0], length: 4.8, height: 1.5, mass: 1640 };

const van: VehicleSpec = {
  ...suv, shape: 'van', name: '面包车', kind: '面包车', colors: [0xe9e6dc, 0xb9bdbf, 0x8fa3ad, 0xd8c08a, 0x5d6f86],
  length: 4.9, width: 1.86, height: 1.95, axleF: 1.5, axleR: 1.45, track: 1.58, wheelR: 0.335, wheelW: 0.22, clearance: 0.26, mass: 1850,
};
const truck: VehicleSpec = {
  ...pickup, shape: 'truck', name: '厢式货车', kind: '货车', colors: [0x2f6ea8, 0xe5e2d9, 0xb23a2a, 0x4e7a4a],
  length: 6.8, width: 2.2, height: 2.88, axleF: 2.3, axleR: 1.75, track: 1.84, wheelR: 0.43, wheelW: 0.26, clearance: 0.42, mass: 4600,
};
const taxi: VehicleSpec = { ...sedan, livery: 'taxi', name: '出租车', kind: '出租车', colors: [0xe6b422, 0xe0a81c] };

export const patrol: VehicleSpec = {
  ...sedan, livery: 'police', name: '巡逻车', kind: '警车', colors: [0x14171a],
  mass: 1620, topSpeed: 226, pull: 7.6, powerSpeed: 21, gripF: 1.34, gripR: 1.44, brake: 15,
};
export const interceptor: VehicleSpec = {
  ...sport, livery: 'police', name: '追击车', kind: '警车', colors: [0x14171a],
  mass: 1500, topSpeed: 292, pull: 10.6, drive: 'awd', gripF: 1.48, gripR: 1.58, slide: 0.55,
};
export const swat: VehicleSpec = {
  ...suv, livery: 'swat', name: '特警越野车', kind: '警车', colors: [0x1b242d],
  mass: 2450, topSpeed: 214, pull: 8.2, powerSpeed: 20, gripF: 1.28, gripR: 1.38,
};
export const armor: VehicleSpec = {
  ...pickup, shape: 'armor', livery: 'swat', name: '装甲车', kind: '警车', colors: [0x1b242d],
  length: 5.9, width: 2.35, height: 2.66, axleF: 1.85, axleR: 1.75, track: 1.96, wheelR: 0.5, wheelW: 0.34, clearance: 0.46,
  mass: 5200, comY: 0.72, topSpeed: 176, pull: 7.4, powerSpeed: 17, drive: 'awd', gripF: 1.22, gripR: 1.32, suspHz: 1.9, suspDamp: 0.55,
};

export const VARIANTS: Record<VariantId, VehicleSpec> = { sport, hyper, coupe, muscle, hatch, wagon, sedan, suv, pickup, van, truck, taxi, patrol, interceptor, swat, armor };
