import { type Frustum, Sphere, type Vector3 } from 'three';
import { AIR, LIGHTS } from '../world/air';

interface Lit { score: number; d: number[] }
/** 每帧收集活动的灯（车灯、警灯、枪火、爆炸、探照灯），挑出对画面影响最大的几盏交给着色器 */
export class Lights {
  /** 同时生效的上限，按画质调整 */
  max = LIGHTS;
  /** 还在变暗的一次性闪光 */
  private readonly flashes: { x: number; y: number; z: number; r: number; g: number; b: number; range: number; age: number; life: number }[] = [];
  private readonly list: Lit[] = [];
  private readonly sphere = new Sphere();
  private cam!: Vector3;
  private frustum!: Frustum;
  begin(cam: Vector3, frustum: Frustum) { this.list.length = 0; this.cam = cam; this.frustum = frustum; }

  /** 光锥。dir 要归一化；outer、inner 为半角余弦；head 为车灯，光不往上打 */
  cone(p: Vector3, dir: Vector3, r: number, g: number, b: number, range: number, outer: number, inner: number, head: boolean, first = 0) {
    this.put(p.x, p.y, p.z, dir.x, dir.y, dir.z, r, g, b, range, outer, inner + (head ? 2 : 0), first);
  }
  point(x: number, y: number, z: number, r: number, g: number, b: number, range: number, first = 0) { this.put(x, y, z, 0, 0, 0, r, g, b, range, -2, 0, first); }
  /** 闪一下就灭：枪口、爆炸 */
  flash(x: number, y: number, z: number, r: number, g: number, b: number, range: number, life: number) {
    if (this.flashes.length > 7) this.flashes.shift();
    this.flashes.push({ x, y, z, r, g, b, range, age: 0, life });
  }
  private put(x: number, y: number, z: number, dx: number, dy: number, dz: number, r: number, g: number, b: number, range: number, outer: number, inner: number, first: number) {
    this.sphere.center.set(x + dx * range * 0.5, y + dy * range * 0.5, z + dz * range * 0.5);
    this.sphere.radius = dx || dy || dz ? range * 0.6 : range;
    if (!this.frustum.intersectsSphere(this.sphere)) return;
    const d = this.sphere.center.distanceTo(this.cam);
    this.list.push({ score: first + ((r + g + b) * range) / (12 + d), d: [x, y, z, range, dx, dy, dz, outer, r, g, b, inner] });
  }
  end(dt: number) {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      const k = 1 - f.age / f.life;
      f.age += dt;
      if (k <= 0) { this.flashes.splice(i, 1); continue; }
      this.point(f.x, f.y, f.z, f.r * k * k, f.g * k * k, f.b * k * k, f.range, 1);
    }
    this.list.sort((a, b) => b.score - a.score);
    const n = Math.min(this.list.length, this.max, LIGHTS);
    for (let i = 0; i < n; i++) AIR.lamps.set(this.list[i].d, i * 12);
    AIR.k.w = n;
  }
}
