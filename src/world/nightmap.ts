import { AdditiveBlending, BufferAttribute, DataTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, RGBAFormat, ShaderMaterial, type Texture } from 'three';
import { clamp, clamp01 } from '../core/math';
import { AIR, airUniforms } from './air';
import { WORLD_HALF } from './layout';

/** 一盏固定的灯。y 为它照亮的地面高度，h 为灯头离地高度 */
export interface Lamp { x: number; y: number; z: number; h: number; color: readonly [number, number, number]; r: number; /** 灯头的光晕大小，0 为不画 */ glow: number; dead?: boolean }

const N = 2048;
const SIZE = WORLD_HALF * 2;
const PX = SIZE / N;
const CELL = 32;
/** 暖黄的老灯、偏白的新灯、高速上的灯 */
export const LAMP_TINT = { old: [1.12, 0.66, 0.28], city: [1.1, 0.83, 0.55], road: [1.0, 0.9, 0.74], shop: [0.62, 0.44, 0.26] } as const;

/**
 * 全图路灯的照明贴图：俯视图里每一点存光的颜色、地面高度和光来的方向。
 * 几百盏灯只花两次取样，撞倒一盏就重算那一小块。
 */
export class NightMap {
  readonly lamps: Lamp[] = [];
  private readonly rgb = new Uint8Array(N * N * 4);
  private readonly dir = new Uint8Array(N * N * 4);
  private readonly cells = new Map<number, number[]>();
  private halo!: InstancedBufferAttribute;
  mesh!: Mesh;

  constructor(ground: (x: number, z: number) => number, lamps: Lamp[]) {
    this.lamps = lamps;
    // 没有灯的地方也要有高度，插值时才不会在边上出岔
    for (let j = 0; j < N; j += 16) for (let i = 0; i < N; i += 16) {
      const y = enc((ground((i + 8) * PX - WORLD_HALF, (j + 8) * PX - WORLD_HALF) + 20) / 160);
      for (let b = j; b < j + 16; b++) for (let a = i; a < i + 16; a++) { const k = (b * N + a) * 4; this.rgb[k + 3] = y; this.dir[k] = this.dir[k + 1] = 128; this.dir[k + 2] = 120; this.dir[k + 3] = 255; }
    }
    lamps.forEach((l, i) => {
      const x0 = Math.floor((l.x - l.r + WORLD_HALF) / CELL); const x1 = Math.floor((l.x + l.r + WORLD_HALF) / CELL);
      const z0 = Math.floor((l.z - l.r + WORLD_HALF) / CELL); const z1 = Math.floor((l.z + l.r + WORLD_HALF) / CELL);
      for (let a = x0; a <= x1; a++) for (let b = z0; b <= z1; b++) { const k = a * 1000 + b; let c = this.cells.get(k); if (!c) this.cells.set(k, (c = [])); c.push(i); }
    });
    for (const k of this.cells.keys()) this.bake(Math.floor(k / 1000) * CELL - WORLD_HALF, (k % 1000) * CELL - WORLD_HALF, CELL);
    const tex = (d: Uint8Array) => { const t = new DataTexture(d as Uint8Array<ArrayBuffer>, N, N, RGBAFormat); t.minFilter = t.magFilter = LinearFilter; t.needsUpdate = true; return t; };
    AIR.maps[0] = tex(this.rgb);
    AIR.maps[1] = tex(this.dir);
    this.halos();
  }
  /** 算出一小块；返回写过的像素范围 */
  private bake(x0: number, z0: number, size: number) {
    const i0 = clamp(Math.floor((x0 + WORLD_HALF) / PX), 0, N - 1); const i1 = clamp(Math.ceil((x0 + size + WORLD_HALF) / PX), 0, N - 1);
    const j0 = clamp(Math.floor((z0 + WORLD_HALF) / PX), 0, N - 1); const j1 = clamp(Math.ceil((z0 + size + WORLD_HALF) / PX), 0, N - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) * PX - WORLD_HALF; const z = (j + 0.5) * PX - WORLD_HALF;
      const near = this.cells.get(Math.floor((x + WORLD_HALF) / CELL) * 1000 + Math.floor((z + WORLD_HALF) / CELL));
      if (!near) continue;
      let r = 0; let g = 0; let b = 0; let dx = 0; let dz = 0; let sum = 0; let h = 0; let best = 0; let y = 0;
      for (const n of near) {
        const l = this.lamps[n];
        if (l.dead) continue;
        const ax = l.x - x; const az = l.z - z;
        const q = Math.hypot(ax, az);
        if (q >= l.r) continue;
        const w = (1 - (q / l.r) ** 2) ** 2 / (1 + (q / l.h) ** 2);
        r += l.color[0] * w; g += l.color[1] * w; b += l.color[2] * w;
        dx += ax * w; dz += az * w; h += l.h * w; sum += w;
        if (w > best) { best = w; y = l.y; }
      }
      const k = (j * N + i) * 4;
      if (sum < 0.002) { this.rgb[k] = this.rgb[k + 1] = this.rgb[k + 2] = 0; continue; }
      this.rgb[k] = enc(Math.sqrt(r / 4)); this.rgb[k + 1] = enc(Math.sqrt(g / 4)); this.rgb[k + 2] = enc(Math.sqrt(b / 4)); this.rgb[k + 3] = enc((y + 20) / 160);
      this.dir[k] = enc(dx / sum / 48 + 0.5); this.dir[k + 1] = enc(dz / sum / 48 + 0.5); this.dir[k + 2] = enc(h / sum / 16);
    }
    return { i0, i1, j0, j1 };
  }
  /** 某处地面有多亮（0..1，不含天光） */
  at(x: number, z: number, y: number) {
    const i = Math.floor((x + WORLD_HALF) / PX); const j = Math.floor((z + WORLD_HALF) / PX);
    if (i < 0 || j < 0 || i >= N || j >= N) return 0;
    const k = (j * N + i) * 4;
    if (Math.abs(y - ((this.rgb[k + 3] / 255) * 160 - 20)) > 5) return 0;
    return clamp01(((this.rgb[k + 1] / 255) ** 2 * 4) / 0.75);
  }
  /** 灯被撞倒或立回来 */
  set(i: number, on: boolean) {
    const l = this.lamps[i];
    if (!l || !!l.dead === !on) return;
    l.dead = !on;
    const p = this.bake(l.x - l.r, l.z - l.r, l.r * 2);
    for (const k of [0, 1] as const) {
      const t = AIR.maps[k] as Texture;
      for (let j = p.j0; j <= p.j1; j++) t.addUpdateRange((j * N + p.i0) * 4, (p.i1 - p.i0 + 1) * 4);
      t.needsUpdate = true;
    }
    this.halo.setW(i, on ? l.glow : 0);
    this.halo.needsUpdate = true;
  }
  /** 灯头的光晕，全图一次画完 */
  private halos() {
    const g = new InstancedBufferGeometry();
    const { lamps } = this;
    const at = new Float32Array(lamps.length * 4);
    const col = new Float32Array(lamps.length * 3);
    lamps.forEach((l, i) => { at.set([l.x, l.y + l.h, l.z, l.glow], i * 4); col.set(l.color, i * 3); });
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('iPos', (this.halo = new InstancedBufferAttribute(at, 4)));
    g.setAttribute('iCol', new InstancedBufferAttribute(col, 3));
    g.instanceCount = lamps.length;
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { ...airUniforms(), uFog: { value: 0 } },
      vertexShader: /* glsl */ `attribute vec4 iPos; attribute vec3 iCol; varying vec2 vUv; varying vec3 vCol; uniform vec4 airT; uniform float uFog;
        void main() {
          vUv = position.xy;
          vec4 c = viewMatrix * vec4(iPos.xyz, 1.0);
          float d = length(c.xyz);
          float k = airT.z * step(0.001, iPos.w) * smoothstep(900.0, 300.0, d) * exp(-d * uFog);
          vCol = iCol * k;
          // 远了光晕占的屏幕比例缓慢缩小；雾里更大
          float s = iPos.w * (1.0 + d * 0.011) * (1.0 + min(uFog * 90.0, 1.6));
          c.xy += position.xy * s; c.z += 0.5;
          gl_Position = k > 0.004 ? projectionMatrix * c : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying vec3 vCol;
        void main() { float d = length(vUv); float a = 0.32 * pow(max(0.0, 1.0 - d), 3.0) + 1.5 * smoothstep(0.13, 0.03, d); if (a < 0.003) discard; gl_FragColor = vec4(vCol * a, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }
  /** 每帧：雾越浓光晕越大、看得越近 */
  update(density: number) {
    (this.mesh.material as ShaderMaterial).uniforms.uFog.value = density;
    this.mesh.visible = AIR.t.z > 0.01;
  }
}
const enc = (v: number) => clamp(Math.round(v * 255), 0, 255);
