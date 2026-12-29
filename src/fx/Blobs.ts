import { DynamicDrawUsage, InstancedMesh, Matrix4, PlaneGeometry, type Quaternion, ShaderMaterial, Vector3 } from 'three';

const MAX = 24;
const _m = new Matrix4();
const _p = new Vector3();
const _s = new Vector3();
/** 手机上不算真影子，车底铺一块柔和的暗斑，车才不会像浮着 */
export class Blobs {
  readonly mesh: InstancedMesh;
  private n = 0;
  constructor() {
    this.mesh = new InstancedMesh(new PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }',
      fragmentShader: 'varying vec2 vP; void main() { vec2 q = smoothstep(vec2(1.0), vec2(0.45), abs(vP)); gl_FragColor = vec4(0.0, 0.0, 0.0, q.x * q.y * 0.62); }',
    }), MAX);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }
  begin() { this.n = 0; }
  add(pos: Vector3, rot: Quaternion, width: number, length: number) {
    if (this.n >= MAX) return;
    this.mesh.setMatrixAt(this.n++, _m.compose(_p.set(0, 0.05, 0).applyQuaternion(rot).add(pos), rot, _s.set(width * 0.72, 1, length * 0.62)));
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
