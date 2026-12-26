import { DataTexture, HalfFloatType, LinearFilter, Matrix4, type Object3D, PerspectiveCamera, type Quaternion, type Scene, SRGBColorSpace, type Vector3, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { mirrorGlass } from '../vehicle/cockpit';

const _m = new Matrix4();

/** 后视镜：隔几帧朝车后画一张小图，车里所有镜子共用 */
export class RearView {
  readonly camera = new PerspectiveCamera(21, 3.1, 0.35, 190);
  private readonly target = new WebGLRenderTarget(560, 180, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter });
  private readonly still: DataTexture;
  private n = 0;
  constructor() {
    // 低画质时用一张不动的天地渐变
    const d = new Uint8Array(16 * 4);
    for (let i = 0; i < 16; i++) d.set(i < 6 ? [74, 78, 80, 255] : [130 + i * 4, 152 + i * 3, 166 + i * 3, 255], i * 4);
    this.still = new DataTexture(d, 1, 16);
    this.still.colorSpace = SRGBColorSpace; this.still.magFilter = LinearFilter; this.still.needsUpdate = true;
    mirrorGlass.map = this.still;
  }
  get viewProj(): Matrix4 { return _m.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse); }
  /** 把镜头摆到车尾 */
  aim(pos: Vector3, rot: Quaternion, y: number, z: number) {
    const c = this.camera;
    c.position.set(0, y, z).applyQuaternion(rot).add(pos);
    c.quaternion.copy(rot);
    c.updateMatrixWorld();
  }
  draw(renderer: WebGLRenderer, scene: Scene, hide: readonly (Object3D | null | undefined)[], every: number) {
    if (mirrorGlass.map !== this.target.texture) { mirrorGlass.map = this.target.texture; mirrorGlass.needsUpdate = true; this.n = 0; }
    if (this.n++ % every) return;
    const was = hide.map((o) => o?.visible);
    hide.forEach((o) => { if (o) o.visible = false; });
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const old = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(old);
    renderer.shadowMap.autoUpdate = auto;
    hide.forEach((o, i) => { if (o) o.visible = !!was[i]; });
  }
  off() { if (mirrorGlass.map !== this.still) { mirrorGlass.map = this.still; mirrorGlass.needsUpdate = true; } }
}
