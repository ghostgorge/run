import {
  type Camera, DepthTexture, HalfFloatType, LinearFilter, Matrix4, Mesh, NearestFilter, NoBlending, OrthographicCamera, type PerspectiveCamera, PlaneGeometry, Scene,
  ShaderMaterial, UnsignedIntType, Vector2, Vector3, Vector4, type WebGLRenderer, WebGLRenderTarget,
} from 'three';
import { AIR } from '../world/air';

/**
 * 画面后期：高动态范围渲染 → 环境光遮蔽 → 泛光与光束 → 调色合成。
 * 低画质时整条跳过，直接画到屏幕。
 */

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const DEPTH = /* glsl */ `
  uniform sampler2D tDepth; uniform vec4 uCam; uniform vec2 uOff; // near, far, tan(x), tan(y)；画面偏心
  float viewZ(vec2 uv) { float d = texture2D(tDepth, uv).x; return uCam.x * uCam.y / (uCam.y - d * (uCam.y - uCam.x)); }
  vec3 viewPos(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0 + uOff) * uCam.zw * z, -z); }
  vec2 viewUv(vec3 p) { return (p.xy / (uCam.zw * -p.z) - uOff) * 0.5 + 0.5; }
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }`;

const pass = (uniforms: Record<string, { value: unknown }>, fragmentShader: string, defines: Record<string, number> = {}) =>
  new ShaderMaterial({ uniforms, defines, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });

export interface PostOptions { ao: boolean; rays: boolean; samples: number }
/** 每帧的画面参数 */
export interface Look { speed: number; hurt: number; /** 琥珀色调 0..1 */ tone: number; time: number; /** 夜色、太阳光束的强弱 */ night: number; rays: number; solar: Vector3 }

const LEVELS = 5;
export class Post {
  readonly target: WebGLRenderTarget;
  private readonly aoA: WebGLRenderTarget;
  private readonly aoB: WebGLRenderTarget;
  private readonly ray: WebGLRenderTarget;
  private readonly ssr: WebGLRenderTarget;
  private readonly down: WebGLRenderTarget[] = [];
  private readonly up: WebGLRenderTarget[] = [];
  private readonly quad: Mesh;
  private readonly stage = new Scene();
  private readonly flat: Camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly cam = new Vector4();
  private readonly px = new Vector2();
  private readonly mAo: ShaderMaterial;
  private readonly mBlur: ShaderMaterial;
  private readonly mDown: ShaderMaterial;
  private readonly mUp: ShaderMaterial;
  private readonly mRay: ShaderMaterial;
  private readonly mSsr: ShaderMaterial;
  private readonly off = new Vector2();
  private readonly mMix: ShaderMaterial;
  private readonly size = new Vector2();
  private readonly sun = new Vector3();
  private readonly vp = new Matrix4();

  constructor(readonly opts: PostOptions) {
    const rt = (extra = {}) => new WebGLRenderTarget(4, 4, { depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, ...extra });
    this.target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: opts.samples, minFilter: LinearFilter, magFilter: LinearFilter });
    const depth = new DepthTexture(4, 4, UnsignedIntType);
    depth.minFilter = depth.magFilter = NearestFilter;
    this.target.depthTexture = depth;
    this.aoA = rt({ minFilter: NearestFilter, magFilter: NearestFilter });
    this.aoB = rt();
    this.ray = rt({ type: HalfFloatType });
    this.ssr = rt({ type: HalfFloatType });
    for (let i = 0; i < LEVELS; i++) { this.down.push(rt({ type: HalfFloatType })); if (i < LEVELS - 1) this.up.push(rt({ type: HalfFloatType })); }
    const cam = { value: this.cam };
    const tDepth = { value: depth };
    const uOff = { value: this.off };

    this.mAo = pass({ tDepth, uCam: cam, uOff, uPx: { value: new Vector2() } }, /* glsl */ `
      ${DEPTH}
      uniform vec2 uPx; varying vec2 vUv;
      vec3 at(vec2 uv) { return viewPos(uv, viewZ(uv)); }
      void main() {
        float z = viewZ(vUv);
        if (z > 170.0) { gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0); return; }
        vec3 p = viewPos(vUv, z);
        // 取变化较小的一侧求法线，轮廓处不会出错
        vec3 r = at(vUv + vec2(uPx.x, 0.0)) - p, l = p - at(vUv - vec2(uPx.x, 0.0));
        vec3 u = at(vUv + vec2(0.0, uPx.y)) - p, d = p - at(vUv - vec2(0.0, uPx.y));
        vec3 dx = abs(r.z) < abs(l.z) ? r : l, dy = abs(u.z) < abs(d.z) ? u : d;
        vec3 n = normalize(cross(dx, dy));
        float a = ign(gl_FragCoord.xy) * 6.2831853;
        float sum = 0.0;
        for (int k = 0; k < 2; k++) {
          // 近处的接缝用小半径，墙脚、车底用大半径
          float R = k == 0 ? 0.35 : 1.7;
          float s = min(R / (z * uCam.w * 2.0), 0.16);
          if (s < uPx.y * 1.2) continue;
          float acc = 0.0;
          for (int i = 0; i < 7; i++) {
            float f = (float(i) + 0.6) / 7.0;
            float t = a + float(i) * 2.399963 + float(k) * 1.3;
            vec2 o = vec2(cos(t) * uCam.w / uCam.z, sin(t)) * s * f;
            vec3 v = at(vUv + o) - p;
            float vv = dot(v, v);
            acc += max(0.0, dot(v, n) - 0.02 * z * 0.06 - 0.012) / (vv + 0.02 * R) * max(0.0, 1.0 - vv / (R * R)) * R;
          }
          sum += acc / 7.0 * (k == 0 ? 0.8 : 1.35);
        }
        float ao = clamp(1.0 - sum, 0.0, 1.0);
        ao = mix(ao, 1.0, smoothstep(90.0, 170.0, z));
        float e = clamp(z / 170.0, 0.0, 0.9999);
        gl_FragColor = vec4(ao, floor(e * 255.0) / 255.0, fract(e * 255.0), 1.0);
      }`);
    this.mBlur = pass({ tAo: { value: this.aoA.texture }, uPx: { value: new Vector2() } }, /* glsl */ `
      uniform sampler2D tAo; uniform vec2 uPx; varying vec2 vUv;
      float dz(vec4 c) { return (c.g + c.b / 255.0) * 170.0; }
      void main() {
        vec4 c = texture2D(tAo, vUv);
        float z = dz(c), w = 1.0, s = c.r;
        for (int y = -2; y <= 1; y++) for (int x = -2; x <= 1; x++) {
          vec4 q = texture2D(tAo, vUv + (vec2(x, y) + 0.5) * uPx);
          float k = exp(-abs(dz(q) - z) * 5.0 / (1.0 + z * 0.12));
          s += q.r * k; w += k;
        }
        gl_FragColor = vec4(vec3(s / w), 1.0);
      }`);
    this.mDown = pass({ tMap: { value: null }, uPx: { value: new Vector2() }, uFirst: { value: 0 } }, /* glsl */ `
      uniform sampler2D tMap; uniform vec2 uPx; uniform float uFirst; varying vec2 vUv;
      vec3 g(vec2 o) {
        vec3 c = min(texture2D(tMap, vUv + o * uPx).rgb, vec3(24.0));
        if (uFirst > 0.5) { float l = max(c.r, max(c.g, c.b)); float k = max(l - 1.25, 0.0); c *= k * k / (k + 0.9) / max(l, 1e-4); c /= 1.0 + l * 0.12; }
        return c;
      }
      void main() {
        vec3 c = g(vec2(0.0)) * 0.25 + (g(vec2(-1.0)) + g(vec2(1.0)) + g(vec2(1.0, -1.0)) + g(vec2(-1.0, 1.0))) * 0.125
          + (g(vec2(-2.0, 0.0)) + g(vec2(2.0, 0.0)) + g(vec2(0.0, 2.0)) + g(vec2(0.0, -2.0))) * 0.0625;
        gl_FragColor = vec4(c, 1.0);
      }`);
    this.mUp = pass({ tMap: { value: null }, tAdd: { value: null }, uPx: { value: new Vector2() }, uK: { value: 1 } }, /* glsl */ `
      uniform sampler2D tMap, tAdd; uniform vec2 uPx; uniform float uK; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tMap, vUv).rgb * 4.0;
        for (int i = 0; i < 4; i++) {
          vec2 a = i == 0 ? vec2(1.0, 0.0) : i == 1 ? vec2(-1.0, 0.0) : i == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0);
          c += texture2D(tMap, vUv + a * uPx).rgb * 2.0 + texture2D(tMap, vUv + (a + a.yx * vec2(1.0, -1.0)) * uPx).rgb;
        }
        gl_FragColor = vec4(texture2D(tAdd, vUv).rgb + c / 16.0 * uK, 1.0);
      }`);
    // 湿路面、水面上的倒影：沿反射方向在深度图里一步步找，找到就取那里的颜色
    this.mSsr = pass({ tMap: { value: this.target.texture }, tDepth, uCam: cam, uOff, uUp: { value: new Vector3() }, uEye: { value: new Matrix4() }, uTime: { value: 0 }, uRain: { value: 0 } }, /* glsl */ `
      uniform sampler2D tMap; uniform vec3 uUp; uniform mat4 uEye; uniform float uTime, uRain; varying vec2 vUv;
      ${DEPTH}
      float h1(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n1(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        gl_FragColor = vec4(0.0);
        float m = 1.0 - texture2D(tMap, vUv).a;
        if (m < 0.03) return;
        float z = viewZ(vUv);
        if (z > 380.0) return;
        vec3 p = viewPos(vUv, z), v = normalize(p);
        vec2 w = (uEye * vec4(p, 1.0)).xz;
        // 越像镜子越平；薄薄一层水膜的地方倒影被拉成竖条
        float rough = mix(0.085, 0.006, smoothstep(0.4, 0.95, m));
        float j = ign(gl_FragCoord.xy) - 0.5;
        vec2 wave = (vec2(n1(w * 1.3 + uTime * 0.7), n1(w * 1.3 + 9.0 - uTime * 0.6)) - 0.5) * (0.012 + uRain * 0.02) * smoothstep(0.55, 0.95, m);
        vec3 up = normalize(uUp + (inverse(uEye) * vec4(wave.x, 0.0, wave.y, 0.0)).xyz - v * j * rough);
        vec3 r = reflect(v, up);
        float face = clamp(dot(-v, uUp), 0.0, 1.0);
        float fres = 0.06 + 0.94 * pow(1.0 - face, 3.6);
        float s = max(0.05, z * 0.011), t = s * (1.0 + j * 0.6);
        vec3 q = p;
        float hit = 0.0;
        vec2 uv = vUv;
        for (int i = 0; i < 30; i++) {
          vec3 a = q;
          q = p + r * t;
          if (q.z > -0.3) break;
          uv = viewUv(q);
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) break;
          float d = -q.z - viewZ(uv);
          if (d > 0.0) {
            if (d < s * 2.2 + 0.4) {
              vec3 b = q;
              for (int k = 0; k < 5; k++) { vec3 c = (a + b) * 0.5; if (-c.z > viewZ(viewUv(c))) b = c; else a = c; }
              uv = viewUv(b);
              hit = 1.0;
              break;
            }
          }
          s *= 1.165; t += s;
        }
        if (hit < 0.5) return;
        vec2 e = smoothstep(vec2(0.0), vec2(0.09), uv) * smoothstep(vec2(0.0), vec2(0.09), 1.0 - uv);
        // 照到的如果还是地面本身，不算
        float k = fres * m * e.x * e.y * smoothstep(380.0, 200.0, z);
        gl_FragColor = vec4(min(texture2D(tMap, uv).rgb, vec3(9.0)) * k, k);
      }`);
    this.mRay = pass({ tMap: { value: this.target.texture }, tDepth, uSun: { value: new Vector3() }, uTint: { value: new Vector3() } }, /* glsl */ `
      uniform sampler2D tMap, tDepth; uniform vec3 uSun, uTint; varying vec2 vUv;
      void main() {
        vec2 st = (uSun.xy - vUv) / 26.0;
        vec2 p = vUv + st * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float s = 0.0, k = 1.0;
        for (int i = 0; i < 26; i++) {
          vec2 q = clamp(p, 0.002, 0.998);
          float sky = step(0.99999, texture2D(tDepth, q).x);
          vec2 d = (q - uSun.xy) * vec2(1.6, 1.0);
          s += sky * exp(-dot(d, d) * 9.0) * k;
          k *= 0.965; p += st;
        }
        gl_FragColor = vec4(uTint * s / 26.0 * uSun.z, 1.0);
      }`);
    this.mMix = pass({
      tMap: { value: this.target.texture }, tAo: { value: this.aoB.texture }, tBloom: { value: this.up[0].texture }, tRay: { value: this.ray.texture }, tSsr: { value: this.ssr.texture }, tDepth, uCam: cam, uOff, uPx: { value: new Vector2() },
      uOn: { value: new Vector2() }, uSpeed: { value: 0 }, uHurt: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 }, uMirror: { value: 0 }, uTone: { value: 0 },
    }, /* glsl */ `
      uniform sampler2D tMap, tAo, tBloom, tRay, tSsr; uniform vec2 uPx, uOn; uniform float uSpeed, uHurt, uTime, uNight, uMirror, uTone; varying vec2 vUv;
      ${DEPTH}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec2 c = vUv - 0.5;
        float edge = dot(c, c);
        vec3 col = texture2D(tMap, vUv).rgb;
        // 轻微锐化：动态分辨率降低时画面不发虚
        vec3 av = (texture2D(tMap, vUv + vec2(uPx.x, 0.0)).rgb + texture2D(tMap, vUv - vec2(uPx.x, 0.0)).rgb + texture2D(tMap, vUv + vec2(0.0, uPx.y)).rgb + texture2D(tMap, vUv - vec2(0.0, uPx.y)).rgb) * 0.25;
        col = max(col + clamp((col - av) * 0.22, -0.12, 0.12), 0.0);
        if (uSpeed > 0.01) {
          // 高速时边缘向外拉丝
          float k = uSpeed * smoothstep(0.05, 0.42, edge) * 0.055 * smoothstep(1.6, 5.0, viewZ(vUv));
          float j = hash(gl_FragCoord.xy + uTime);
          vec3 s = col; float w = 1.0;
          for (int i = 1; i <= 6; i++) { vec2 q = vUv - c * k * (float(i) - j) / 6.0; s += texture2D(tMap, q).rgb; w += 1.0; }
          col = mix(col, s / w, smoothstep(0.0, 0.01, k));
        }
        if (uMirror > 0.5) {
          vec2 o = uPx * 1.6;
          vec4 q = (texture2D(tSsr, vUv + vec2(o.x, o.y * 1.6)) + texture2D(tSsr, vUv + vec2(-o.x, o.y * 0.5)) + texture2D(tSsr, vUv + vec2(o.x, -o.y * 0.5)) + texture2D(tSsr, vUv - vec2(o.x, o.y * 1.6))) * 0.25;
          col = col * (1.0 - q.a) + q.rgb;
        }
        if (uOn.x > 0.5) {
          float ao = texture2D(tAo, vUv).r;
          // 亮部是直射光，遮蔽只压暗环境光
          float lum = dot(col, vec3(0.3, 0.59, 0.11));
          ao = mix(ao, 1.0, smoothstep(0.55, 2.2, lum) * 0.75);
          // 贴着镜头的东西（车内、双手）自带明暗，不再重压一层
          ao = mix(ao, 1.0, 0.7 * smoothstep(2.4, 1.1, viewZ(vUv)));
          col *= mix(vec3(ao), vec3(1.0), (1.0 - ao) * vec3(0.16, 0.1, 0.08));
        }
        // 夜里灯光更抢眼，泛光重一些
        col += texture2D(tBloom, vUv).rgb * mix(0.17, 0.27, uNight);
        if (uOn.y > 0.5) col += texture2D(tRay, vUv).rgb;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        vec3 g = gl_FragColor.rgb;
        // 调色：暗部偏青、亮部偏暖，略加饱和
        float y = dot(g, vec3(0.2126, 0.7152, 0.0722));
        g = mix(vec3(y), g, 1.1 - uHurt * 0.75);
        g = mix(g * mix(vec3(0.965, 1.0, 1.045), vec3(0.9, 0.98, 1.13), uNight), g * vec3(1.025, 1.0, 0.965), smoothstep(0.04, 0.6, y));
        // 琥珀色调：颜色收一收，暗部偏橄榄褐，亮部像傍晚的日光，对比拉高
        if (uTone > 0.0) {
          float day = 1.0 - 0.55 * uNight;
          vec3 a = mix(g, vec3(y), 0.26);
          a = mix(a * vec3(1.03, 1.0, 0.86), a * vec3(1.09, 1.0, 0.8), smoothstep(0.08, 0.7, y));
          vec3 k = clamp(a, 0.0, 1.0);
          a = mix(a, k * k * (3.0 - 2.0 * k), 0.2);
          g = mix(g, a * 1.05, uTone * day);
        }
        g *= 1.0 - smoothstep(0.16, 0.62, edge) * (0.24 + uHurt * 0.3);
        gl_FragColor.rgb = max(g, 0.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (hash(gl_FragCoord.xy + fract(uTime) * 61.0) - 0.5) * 0.013;
      }`);
    this.mMix.toneMapped = true;
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.mMix);
    this.quad.frustumCulled = false;
    this.stage.add(this.quad);
  }

  /** 有没有湿路面、水面要映出倒影 */
  mirror = true;
  setSize(w: number, h: number) {
    if (this.size.x === w && this.size.y === h) return;
    this.size.set(w, h);
    this.target.setSize(w, h);
    const hw = Math.max(2, w >> 1);
    const hh = Math.max(2, h >> 1);
    this.aoA.setSize(hw, hh);
    this.aoB.setSize(hw, hh);
    this.ray.setSize(Math.max(2, w >> 2), Math.max(2, h >> 2));
    this.ssr.setSize(hw, hh);
    this.down.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
    this.up.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
  }
  private blit(r: WebGLRenderer, m: ShaderMaterial, to: WebGLRenderTarget | null) {
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.stage, this.flat);
  }

  render(r: WebGLRenderer, scene: Scene, cam: PerspectiveCamera, look: Look) {
    r.getDrawingBufferSize(this.px);
    this.setSize(this.px.x, this.px.y);
    r.setRenderTarget(this.target);
    r.render(scene, cam);
    const shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    const e = cam.projectionMatrix.elements;
    this.cam.set(cam.near, cam.far, 1 / e[0], 1 / e[5]);
    this.off.set(e[8], e[9]);
    const { opts, size } = this;
    if (opts.ao) {
      this.mAo.uniforms.uPx.value.set(1 / size.x, 1 / size.y).multiplyScalar(1.5);
      this.blit(r, this.mAo, this.aoA);
      this.mBlur.uniforms.uPx.value.set(1 / this.aoA.width, 1 / this.aoA.height);
      this.blit(r, this.mBlur, this.aoB);
    }
    // 泛光：逐级缩小，再逐级放大叠加
    let src = this.target;
    for (let i = 0; i < LEVELS; i++) {
      const u = this.mDown.uniforms;
      u.tMap.value = src.texture;
      u.uPx.value.set(1 / src.width, 1 / src.height);
      u.uFirst.value = i ? 0 : 1;
      this.blit(r, this.mDown, this.down[i]);
      src = this.down[i];
    }
    for (let i = LEVELS - 2; i >= 0; i--) {
      const u = this.mUp.uniforms;
      u.tMap.value = src.texture;
      u.tAdd.value = this.down[i].texture;
      u.uPx.value.set(1 / src.width, 1 / src.height);
      u.uK.value = 0.95;
      this.blit(r, this.mUp, this.up[i]);
      src = this.up[i];
    }
    if (this.mirror) {
      const q = this.mSsr.uniforms;
      const m = cam.matrixWorldInverse.elements;
      q.uUp.value.set(m[4], m[5], m[6]);
      q.uEye.value.copy(cam.matrixWorld);
      q.uTime.value = look.time % 97;
      q.uRain.value = AIR.k.y;
      this.blit(r, this.mSsr, this.ssr);
    }
    // 太阳在画面附近时才有光束
    let rays = 0;
    if (opts.rays && look.rays > 0.02) {
      this.sun.copy(look.solar).multiplyScalar(1000).add(cam.position);
      const front = this.sun.clone().sub(cam.position).dot(cam.getWorldDirection(new Vector3())) > 0;
      this.sun.applyMatrix4(this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const x = this.sun.x * 0.5 + 0.5;
      const y = this.sun.y * 0.5 + 0.5;
      const off = Math.max(0, Math.abs(this.sun.x) - 1, Math.abs(this.sun.y) - 1);
      rays = front ? Math.max(0, 1 - off / 0.8) * look.rays : 0;
      if (rays > 0) { this.mRay.uniforms.uSun.value.set(x, y, rays * 0.95); this.mRay.uniforms.uTint.value.set(1, 0.72 * Math.min(1.25, AIR.beam.y / Math.max(0.01, AIR.beam.x)), 0.42 * Math.min(1.9, AIR.beam.z / Math.max(0.01, AIR.beam.x))); this.blit(r, this.mRay, this.ray); }
    }
    const u = this.mMix.uniforms;
    u.uOn.value.set(opts.ao ? 1 : 0, rays > 0 ? 1 : 0);
    u.uPx.value.set(1 / size.x, 1 / size.y);
    u.uSpeed.value = look.speed;
    u.uHurt.value = look.hurt;
    u.uTone.value = look.tone;
    u.uTime.value = look.time % 97;
    u.uNight.value = look.night;
    u.uMirror.value = this.mirror ? 1 : 0;
    this.blit(r, this.mMix, null);
    r.shadowMap.autoUpdate = shadows;
  }
  dispose() {
    for (const t of [this.target, this.aoA, this.aoB, this.ray, this.ssr, ...this.down, ...this.up]) t.dispose();
    this.target.depthTexture?.dispose();
    for (const m of [this.mAo, this.mBlur, this.mDown, this.mUp, this.mRay, this.mSsr, this.mMix]) m.dispose();
    this.quad.geometry.dispose();
  }
}
