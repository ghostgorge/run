import { STEP_DT } from '../core/physics';
import type { Field } from './Field';
import type { Walker } from './Walker';

type Place = { x: number; y: number; z: number };
/** 由电脑控制的腿脚：沿寻路场或路径走，被树、车角卡住时自己绕开 */
export class Runner {
  private readonly dir = { x: 0, z: 0 };
  private route: Place[] = [];
  private goal: Place | null = null;
  private stuck = 0;
  private detour = 0;
  private side = 1;
  private tick = 0;
  /** 连续走不动的时间，太久说明这条路不通 */
  jam = 0;
  /** 沿寻路场走时的剩余路程 */
  left: number | null = null;

  constructor(readonly body: Walker, private readonly field: Field) {}

  get arrived() { return !this.route.length; }
  stop() { this.goal = null; this.route = []; this.left = null; }

  /** 朝共用目标走；没有路返回 false */
  chase(speed: number) {
    this.goal = null;
    this.route = [];
    if (this.tick-- <= 0) { this.tick = 5; this.left = this.field.toward(this.body.pos, this.dir); }
    if (this.left === null) { this.rest(); return false; }
    this.move(this.dir.x, this.dir.z, speed);
    return true;
  }
  /** 设定单独的目的地；走不到返回 false */
  to(p: Place, limit = 500) {
    const path = this.field.path(this.body.pos, p, limit);
    if (!path) return false;
    this.goal = p;
    this.route = path;
    this.jam = 0;
    return true;
  }
  /** 沿路径走一步；到了返回 true */
  follow(speed: number, near = 0.35) {
    const { pos } = this.body;
    while (this.route.length) {
      const q = this.route[0];
      const d = Math.hypot(q.x - pos.x, q.z - pos.z);
      if (d < (this.route.length > 1 ? 0.6 : near)) { this.route.shift(); continue; }
      this.move((q.x - pos.x) / d, (q.z - pos.z) / d, Math.min(speed, 1.2 + d * 4));
      // 卡得久了重新找路
      if (this.jam > 1.6 && this.goal) { const g = this.goal; if (!this.to(g)) this.route = []; this.jam = 0.6; }
      return false;
    }
    this.rest();
    return true;
  }
  /** 直接朝某方向走 */
  move(x: number, z: number, speed: number) {
    const { body } = this;
    if (this.detour > 0) {
      this.detour -= STEP_DT;
      const c = Math.cos(1.25 * this.side);
      const s = Math.sin(1.25 * this.side);
      [x, z] = [x * c + z * s, z * c - x * s];
    }
    body.turn(Math.atan2(x, z), 11);
    body.step(x * speed, z * speed);
    if (body.down > 0) return;
    const slow = body.vel.x * x + body.vel.z * z < speed * 0.3;
    this.stuck = slow ? this.stuck + STEP_DT : 0;
    this.jam = slow ? this.jam + STEP_DT : Math.max(0, this.jam - STEP_DT * 0.5);
    if (this.stuck > 0.32) { this.stuck = -0.25; this.detour = 0.45 + Math.min(0.6, this.jam * 0.2); this.side = -this.side; }
  }
  rest() { this.body.step(0, 0); this.stuck = 0; }
}
