import type { Road, RoadNetwork } from './network';

/** 车道中心到道路中线的距离 */
export function laneOffset(road: Road, lane: number) {
  const half = road.spec.width / 2;
  const inner = road.kind === 'highway' ? 1.7 : 0;
  return road.kind === 'ramp' ? 0 : inner + (Math.min(lane, road.spec.lanes - 1) + 0.5) * ((half - inner) / road.spec.lanes);
}
export function lanePose(net: RoadNetwork, road: Road, s: number, lane: number, dir: 1 | -1) {
  const p = net.sampleAt(road, s);
  const o = laneOffset(road, lane) * dir;
  return { x: p.x - p.tz * o, y: p.y, z: p.z + p.tx * o, yaw: Math.atan2(p.tx * dir, p.tz * dir) };
}
