import { type Group, Vector3 } from 'three';
import { Animator, type Stance } from './animate';
import { Figure, type GunShape, type Outfit } from './figure';
import type { Walker } from './Walker';

interface Shown { fig: Figure; anim: Animator; seen: boolean }

/** 把所有走路的人画出来：每个 Walker 对应一具模型，不再出现时收回复用 */
export class People {
  private readonly on = new Map<Walker, Shown>();
  private readonly spare = new Map<string, Figure[]>();
  constructor(private readonly group: Group) {}

  /** 镜头位置，决定用精细还是粗略的身体 */
  readonly eye = new Vector3();
  begin() { for (const s of this.on.values()) s.seen = false; }
  draw(w: Walker, outfit: Outfit, gun: GunShape | null, stance: Stance, alpha: number, dt: number, visible: boolean): Figure {
    let s = this.on.get(w);
    if (!s) {
      const k = JSON.stringify(outfit);
      const fig = this.spare.get(k)?.pop() ?? new Figure(outfit);
      this.group.add(fig.root);
      s = { fig, anim: new Animator(), seen: true };
      s.anim.snap(stance);
      this.on.set(w, s);
      visible = true;
    }
    s.seen = true;
    const { fig, anim } = s;
    fig.root.visible = visible;
    if (!visible) return fig;
    fig.hold(gun);
    let d = w.yaw - w.prevYaw;
    d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
    stance.yaw = w.prevYaw + d * alpha;
    anim.update(fig, stance, dt);
    const p = fig.root.position.lerpVectors(w.prev, w.pos, alpha);
    fig.detail(p.distanceToSquared(this.eye) < 14 * 14);
    p.y += anim.sink;
    p.x += Math.sin(stance.yaw) * anim.shift;
    p.z += Math.cos(stance.yaw) * anim.shift;
    return fig;
  }
  end() {
    for (const [w, s] of this.on) {
      if (s.seen) continue;
      s.fig.root.removeFromParent();
      const k = JSON.stringify(s.fig.outfit);
      const l = this.spare.get(k);
      if (l) l.push(s.fig); else this.spare.set(k, [s.fig]);
      this.on.delete(w);
    }
  }
  /** 枪口的世界坐标，用来画枪焰 */
  muzzle(w: Walker, reach: number, out: Vector3) {
    const s = this.on.get(w);
    if (!s?.fig.gun.visible) return false;
    s.fig.gun.updateWorldMatrix(true, false);
    out.set(0, 0.05, reach).applyMatrix4(s.fig.gun.matrixWorld);
    return true;
  }
}
