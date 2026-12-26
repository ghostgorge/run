import {
  AdditiveBlending, BufferAttribute, DoubleSide, DataTexture, DataUtils, Group, HalfFloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, RedFormat, RepeatWrapping, ShaderMaterial, Vector3,
} from 'three';
import { makeRng } from '../core/math';
import type { Physics } from '../core/physics';
import { AIR, airUniforms } from '../world/air';
import { WORLD_HALF } from '../world/layout';

const CELLS = 24;
const CELL = 1.5;
const BOX = CELLS * CELL;
const HIGH = 17;
const MAX = 4200;
const SPLASH = 620;
const PARS = /* glsl */ `
  uniform vec3 airSky; uniform vec4 airK, airT; uniform sampler2D airMap[2]; uniform sampler2D uRoof; uniform vec3 uCam, uVel; uniform float uNear;
  // 附近的路灯把雨丝照亮
  vec3 lampAt(vec3 p) {
    vec2 uv = p.xz * ${(1 / (WORLD_HALF * 2)).toFixed(9)} + 0.5;
    vec4 c = textureLod(airMap[0], uv, 0.0);
    float h = p.y - (c.a * 160.0 - 20.0);
    return c.rgb * c.rgb * 4.0 * airT.z * smoothstep(-1.0, 0.0, h) * smoothstep(12.0, 6.0, h);
  }`;

/** 雨：雨丝、落地的水花。头顶有桥面、屋檐挡着的地方不下 */
export class Rain {
  readonly group = new Group();
  private readonly roof = new Uint16Array(CELLS * CELLS);
  private readonly tex: DataTexture;
  private readonly at = new Int32Array(CELLS * CELLS * 2).fill(1e8);
  private readonly drops: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly splash: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly cam = new Vector3();
  private readonly vel = new Vector3();
  /** 镜头头顶是否有遮挡（0..1），声音也用 */
  cover = 0;
  private fresh = 0;
  /** 雨丝数量倍率 */
  density = 1;

  constructor(private readonly physics: Physics) {
    this.tex = new DataTexture(this.roof, CELLS, CELLS, RedFormat, HalfFloatType);
    this.tex.wrapS = this.tex.wrapT = RepeatWrapping;
    this.tex.magFilter = this.tex.minFilter = LinearFilter;
    this.tex.needsUpdate = true;
    const r = makeRng(77);
    const quad = (n: number) => {
      const g = new InstancedBufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      const s = new Float32Array(n * 4);
      for (let i = 0; i < s.length; i++) s[i] = r();
      g.setAttribute('seed', new InstancedBufferAttribute(s, 4));
      g.instanceCount = n;
      return g;
    };
    const uniforms = { ...airUniforms(), uRoof: { value: this.tex }, uCam: { value: this.cam }, uVel: { value: this.vel }, uNear: { value: 0.6 } };
    const make = (g: InstancedBufferGeometry, vertexShader: string, fragmentShader: string) => {
      const m = new Mesh(g, new ShaderMaterial({ transparent: true, side: DoubleSide, depthWrite: false, blending: AdditiveBlending, uniforms, vertexShader: `attribute vec4 seed; varying vec2 vQ; varying vec4 vC;\n${PARS}\n${vertexShader}`, fragmentShader: `varying vec2 vQ; varying vec4 vC;\n${fragmentShader}` }));
      m.frustumCulled = false;
      m.renderOrder = 7;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    this.drops = make(quad(MAX), /* glsl */ `
      void main() {
        vQ = position.xy;
        float v = 9.0 + seed.w * 4.0;
        vec3 wind = vec3(1.6, 0.0, 0.9) * (0.4 + airK.y);
        vec3 p = seed.xyz * vec3(${BOX.toFixed(1)}, ${HIGH.toFixed(1)}, ${BOX.toFixed(1)}) + vec3(wind.x, -v, wind.z) * airT.x;
        vec3 half3 = vec3(${(BOX / 2).toFixed(1)}, ${(HIGH / 2).toFixed(1)}, ${(BOX / 2).toFixed(1)});
        vec3 o = mod(p - uCam + half3, half3 * 2.0) - half3;
        p = uCam + o;
        float d = length(o);
        // 雨丝朝着相对镜头的运动方向拉长
        vec3 rel = vec3(wind.x, -v, wind.z) - uVel;
        float len = clamp(length(rel) * 0.017, 0.16, 0.95);
        vec3 dir = normalize(rel);
        vec3 side = normalize(cross(dir, o + 1e-4));
        float roof = texture2D(uRoof, p.xz / ${BOX.toFixed(1)}).r;
        float on = step(roof, p.y - len) * step(uNear, d) * step(d, ${(BOX / 2).toFixed(1)});
        vec3 q = p + side * position.x * (0.0045 + d * 0.0011) + dir * position.y * len * 0.5;
        float fade = smoothstep(uNear, uNear + 1.2, d) * smoothstep(${(BOX / 2).toFixed(1)}, ${(BOX / 3).toFixed(1)}, d);
        vC = vec4(vec3(0.55, 0.6, 0.66) * (airSky * 0.62 + airK.z * 0.035) + lampAt(p) * 0.5 + airT.y * 0.6, fade * (0.55 + 0.45 * seed.w));
        gl_Position = on > 0.5 && fade > 0.01 ? projectionMatrix * viewMatrix * vec4(q, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`, /* glsl */ `
      void main() {
        float a = (1.0 - vQ.x * vQ.x) * smoothstep(1.0, 0.2, abs(vQ.y)) * vC.a;
        gl_FragColor = vec4(vC.rgb * a, 1.0);
        #include <colorspace_fragment>
      }`);
    this.splash = make(quad(SPLASH), /* glsl */ `
      void main() {
        vQ = position.xy;
        float t = airT.x * (2.2 + seed.w) + seed.z * 7.0;
        float n = floor(t), k = t - n;
        vec2 h = fract(vec2(seed.x + n * 0.6180, seed.y + n * 0.7549));
        vec2 o = (h - 0.5) * 26.0 + uVel.xz * 0.35;
        vec3 p = vec3(floor(uCam.x) + o.x, 0.0, floor(uCam.z) + o.y);
        p.y = texture2D(uRoof, p.xz / ${BOX.toFixed(1)}).r + 0.03;
        float s = 0.055 * (0.6 + seed.w * 0.7);
        vec4 c = viewMatrix * vec4(p, 1.0);
        c.xy += vec2(position.x * s, (position.y * 0.5 + 0.5) * s * 1.5);
        float d = length(c.xyz);
        vC = vec4((vec3(0.55, 0.6, 0.66) * airSky * 0.75 + lampAt(p) * 0.45) * (1.0 - k * k), k);
        gl_Position = abs(p.y - uCam.y) < 7.0 && d > uNear ? projectionMatrix * c : vec4(2.0, 2.0, 2.0, 1.0);
      }`, /* glsl */ `
      void main() {
        // 溅起来的几颗水珠，各自沿抛物线飞开
        vec2 p = vec2(vQ.x, vQ.y * 0.75 + 0.75);
        float k = vC.a, a = 0.0;
        for (int i = 0; i < 4; i++) {
          float f = float(i), dir = (f - 1.5) * 0.52, up = 1.0 + 0.45 * fract(f * 0.618 + 0.3);
          a += smoothstep(0.15, 0.03, length(p - vec2(dir * k, 0.08 + 4.0 * up * k * (1.0 - k) * 0.95)));
        }
        a += smoothstep(0.12, 0.0, abs(p.y - 0.06)) * smoothstep(0.7 * k + 0.2, 0.3 * k, abs(p.x)) * (1.0 - k) * 0.6;
        if (a < 0.01) discard;
        gl_FragColor = vec4(vC.rgb * a, 1.0);
        #include <colorspace_fragment>
      }`);
  }

  /** near：镜头周围这么近不画（在车里时用） */
  update(cam: Vector3, vel: Vector3, near: number, dt: number) {
    const k = AIR.k.y;
    const on = k > 0.015;
    this.drops.visible = this.splash.visible = on;
    if (!on) { this.cover = 0; this.fresh = 0; return; }
    this.cam.copy(cam);
    this.vel.copy(vel);
    this.drops.material.uniforms.uNear.value = near;
    this.drops.geometry.instanceCount = Math.round(MAX * this.density * Math.min(1, k * 1.05));
    this.splash.geometry.instanceCount = Math.round(SPLASH * Math.min(1, this.density * 1.3) * Math.min(1, k * 1.1));
    // 镜头周围每格头顶有没有遮挡；走动时只补新露出的格子
    let budget = this.fresh < 2 ? CELLS * CELLS : 26;
    this.fresh++;
    const cx = Math.floor(cam.x / CELL) - CELLS / 2; const cz = Math.floor(cam.z / CELL) - CELLS / 2;
    let dirty = false;
    for (let j = 0; j < CELLS && budget > 0; j++) for (let i = 0; i < CELLS && budget > 0; i++) {
      const x = cx + i; const z = cz + j;
      const n = (((z % CELLS) + CELLS) % CELLS) * CELLS + (((x % CELLS) + CELLS) % CELLS);
      if (this.at[n * 2] === x && this.at[n * 2 + 1] === z) continue;
      this.at[n * 2] = x; this.at[n * 2 + 1] = z;
      budget--; dirty = true;
      const px = (x + 0.5) * CELL; const pz = (z + 0.5) * CELL;
      const y = Math.abs(px) < WORLD_HALF - 16 && Math.abs(pz) < WORLD_HALF - 16 ? this.physics.groundY(px, cam.y + 70, pz) : null;
      this.roof[n] = DataUtils.toHalfFloat(y ?? -50);
    }
    if (dirty) this.tex.needsUpdate = true;
    const n = (((Math.floor(cam.z / CELL) % CELLS) + CELLS) % CELLS) * CELLS + (((Math.floor(cam.x / CELL) % CELLS) + CELLS) % CELLS);
    const under = DataUtils.fromHalfFloat(this.roof[n]) > cam.y + 0.8 ? 1 : 0;
    this.cover += (under - this.cover) * Math.min(1, dt * 6);
  }
}
