import type { Vector3 } from 'three';

/** 警察追的目标：可能是一辆车，也可能是一个步行的人 */
export interface Suspect {
  readonly pos: Vector3;
  readonly vel: Vector3;
  readonly fwd: Vector3;
  readonly grounded: number;
  readonly throttle: number;
  readonly spec: { readonly length: number; readonly width: number };
  readonly onFoot?: boolean;
  readonly swimming?: boolean;
  /** 被发现的难易：1 为正常，蹲下、躲进树丛会变小 */
  readonly exposure?: number;
  /** 瞄准躯干的高度，以及头顶高度 */
  readonly chest?: number;
  readonly tall?: number;
  /** 走动、奔跑的声音能传多远 */
  readonly noise?: number;
}
