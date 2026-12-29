import { HalfFloatType, LinearFilter, Matrix4, Mesh, NoBlending, type Object3D, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial, SRGBColorSpace, Vector3, Vector4, type WebGLRenderer, WebGLRenderTarget } from 'three';
import { PHONE } from '../core/device';
import { frame } from '../core/frame';
import { clamp, damp } from '../core/math';

/** 手机上小窗只有两三百像素宽，画那么大就够了 */
const [RW, RH] = PHONE ? [336, 189] : [512, 288];
/**
 * 让小图按“直接画到屏幕上”的方式着色：和主画面共用同一套着色器。
 * 否则 three 会给小图另编一套，开播那一下要当场编译四十多个，手机上会僵住好一会儿。
 */
function asScreen(t: WebGLRenderTarget) {
  (t as { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
  t.texture.colorSpace = SRGBColorSpace;
  t.texture.internalFormat = 'RGBA8';
  return t;
}
const _vp = new Matrix4();
const _a = new Vector3();
const _b = new Vector3();

/** 新闻直升机的摄影机：长焦跟拍，带一点手持的晃动，隔几帧画一张小图贴到屏幕角上 */
export class LiveView {
  readonly camera = new PerspectiveCamera(12, 16 / 9, 2, 1400);
  readonly target = PHONE ? asScreen(new WebGLRenderTarget(RW, RH, { samples: 2 })) : new WebGLRenderTarget(RW, RH, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples: 2 });
  private readonly aim = new Vector3();
  private readonly quad: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly stage = new Scene();
  private readonly flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly was = new Vector4();
  private n = 0;
  private t = 0;
  private fov = 14;
  private shot = 26;
  private change = 0;
  private fresh = true;
  /** 晃动：近处有爆炸、自己挨打 */
  jolt = 0;

  constructor() {
    this.quad = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
      uniforms: { tMap: { value: this.target.texture }, uTime: { value: 0 }, uLost: { value: 0 } }, depthTest: false, depthWrite: false, blending: NoBlending,
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tMap; uniform float uTime, uLost; varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec2 px = vec2(1.0 / ${RW}.0, 1.0 / ${RH}.0);
          vec2 uv = vUv;
          // 信号不稳时有几行错位
          uv.x += uLost * step(0.86, hash(vec2(floor(uv.y * 46.0), floor(uTime * 11.0)))) * 0.03;
          vec3 c = texture2D(tMap, uv).rgb;
          vec3 av = (texture2D(tMap, uv + vec2(px.x, 0.0)).rgb + texture2D(tMap, uv - vec2(px.x, 0.0)).rgb + texture2D(tMap, uv + vec2(0.0, px.y)).rgb + texture2D(tMap, uv - vec2(0.0, px.y)).rgb) * 0.25;
          c = max(c + (c - av) * 0.45, 0.0) * 1.06;
          gl_FragColor = vec4(c, 1.0);
          ${PHONE ? '' : '#include <tonemapping_fragment>'}
          float y = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          gl_FragColor.rgb = mix(vec3(y), gl_FragColor.rgb, 1.12);
          ${PHONE ? '' : '#include <colorspace_fragment>'}
          gl_FragColor.rgb += (hash(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * 0.03;
        }`,
    }));
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }
  get viewProj(): Matrix4 { return _vp.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse); }
  /** 重新开播时直接对准，不从别处摇过来 */
  cut() { this.fresh = true; }

  /** from 为云台位置，at、vel 为被拍的人或车；tight 越小拍得越近 */
  frame(dt: number, from: Vector3, at: Vector3, vel: Vector3, onCam: boolean, tight = 1) {
    this.t += dt;
    const c = this.camera;
    _a.copy(at).addScaledVector(vel, 0.35);
    _a.y += 1;
    if (this.fresh || this.aim.distanceToSquared(_a) > 140 ** 2) { this.aim.copy(_a); this.change = 0; }
    // 摄影师跟得稍慢；看不见时镜头停在最后的地方
    this.aim.lerp(_a, 1 - Math.exp(-(onCam ? 5.5 : 0.7) * dt));
    if ((this.change -= dt) <= 0) { this.change = 6 + Math.random() * 7; this.shot = onCam ? [16, 21, 28, 42][Math.floor(Math.random() * 4)] : 56; }
    const d = Math.max(20, from.distanceTo(this.aim));
    const v = Math.hypot(vel.x, vel.z);
    const want = clamp((2 * Math.atan((this.shot * tight + v * 0.2) / 2 / d) * 180) / Math.PI, 4.5, 42);
    this.fov = this.fresh ? want : damp(this.fov, want, onCam ? 1.5 : 0.7, dt);
    this.fresh = false;
    this.jolt = Math.max(0, this.jolt - dt * 0.7);
    const t = this.t;
    const k = (0.0022 + this.jolt * 0.02) * this.fov * 0.06;
    c.position.copy(from);
    c.up.set(Math.sin(t * 0.43) * 0.02 + Math.sin(t * 5) * this.jolt * 0.06, 1, 0);
    c.lookAt(_b.copy(this.aim).add(_a.set(Math.sin(t * 1.9) + Math.sin(t * 4.7) * 0.5, Math.sin(t * 2.3 + 1) + Math.sin(t * 5.3) * 0.4, Math.cos(t * 1.7)).multiplyScalar(d * k)));
    c.fov = this.fov;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }
  /** 本帧要不要重画小图 */
  due(every: number) { return this.n++ % every === 0; }
  private shotAt = -1;
  /** 手机上按时间算：每秒画几次，和帧率无关 */
  dueIn(rate: number) { if (this.t - this.shotAt < 1 / rate && this.t >= this.shotAt) return false; this.shotAt = this.t; return true; }
  shoot(r: WebGLRenderer, scene: Scene, hide: readonly (Object3D | null | undefined)[]) {
    const was = hide.map((o) => o?.visible);
    hide.forEach((o) => { if (o) o.visible = false; });
    const auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, this.camera);
    r.setRenderTarget(null);
    r.shadowMap.autoUpdate = auto;
    hide.forEach((o, i) => { if (o) o.visible = !!was[i]; });
  }
  /** 贴到屏幕上的方框里（CSS 像素，左上角为原点） */
  paste(r: WebGLRenderer, box: { x: number; y: number; w: number; h: number }, lost: number) {
    const u = this.quad.material.uniforms;
    u.uTime.value = this.t % 53;
    u.uLost.value = lost;
    r.getViewport(this.was);
    const auto = r.autoClear;
    r.autoClear = false;
    const y = frame.h - box.y - box.h;
    r.setViewport(box.x, y, box.w, box.h);
    r.setScissor(box.x, y, box.w, box.h);
    r.setScissorTest(true);
    r.render(this.stage, this.flat);
    r.setScissorTest(false);
    r.setViewport(this.was);
    r.autoClear = auto;
  }
}
