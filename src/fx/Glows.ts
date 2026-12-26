import { AdditiveBlending, BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';

const MAX = 420;
/** 发光点：警灯、车灯、信号弹。每帧重新填写 */
export class Glows {
  readonly mesh: Mesh;
  private readonly pos = new Float32Array(MAX * 4);
  private readonly col = new Float32Array(MAX * 3);
  private readonly geo = new InstancedBufferGeometry();
  private n = 0;
  constructor() {
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('iPos', new InstancedBufferAttribute(this.pos, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('iCol', new InstancedBufferAttribute(this.col, 3).setUsage(DynamicDrawUsage));
    this.mesh = new Mesh(this.geo, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending,
      vertexShader: `attribute vec4 iPos; attribute vec3 iCol; varying vec2 vUv; varying vec3 vCol;
        void main() { vUv = position.xy; vCol = iCol; vec4 c = viewMatrix * vec4(iPos.xyz, 1.0); c.xy += position.xy * iPos.w; c.z += 0.35; gl_Position = projectionMatrix * c; }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vCol;
        void main() { float d = length(vUv); float a = pow(max(0.0, 1.0 - d), 2.6) + 0.9 * smoothstep(0.17, 0.05, d); if (a < 0.003) discard; gl_FragColor = vec4(vCol * a, a);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }
  begin() { this.n = 0; }
  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number) {
    if (this.n >= MAX) return;
    this.pos.set([x, y, z, size], this.n * 4);
    this.col.set([r, g, b], this.n * 3);
    this.n++;
  }
  end() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    (this.geo.attributes.iPos as BufferAttribute).needsUpdate = true;
    (this.geo.attributes.iCol as BufferAttribute).needsUpdate = true;
  }
}
