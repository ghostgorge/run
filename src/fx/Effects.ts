import {
  BufferAttribute, BufferGeometry, Color, DataTexture, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, MeshBasicMaterial, NormalBlending, ShaderMaterial, Vector3,
} from 'three';
import { clamp01 } from '../core/math';
import { airUniforms } from '../world/air';
import type { Surface } from '../core/physics';
import type { VehiclePhysics, Wheel } from '../vehicle/VehiclePhysics';
import { Wakes } from './Wake';

const SKIDS = 2600;
const PUFFS = 620;

/** 胎痕：环形缓冲的贴地四边形 */
class SkidMarks {
  readonly mesh: Mesh;
  private readonly pos = new Float32Array(SKIDS * 12);
  private readonly col = new Float32Array(SKIDS * 16);
  private head = 0;
  private readonly last = new Map<Wheel, { l: Vector3; r: Vector3; a: number; c: Vector3 }>();
  private readonly geo = new BufferGeometry();

  constructor() {
    const idx = new Uint32Array(SKIDS * 6);
    for (let i = 0; i < SKIDS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 2, i * 4 + 1, i * 4 + 3], i * 6);
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
    this.geo.setIndex(new BufferAttribute(idx, 1));
    this.mesh = new Mesh(this.geo, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: 2 }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }
  step(w: Wheel, dir: Vector3, width: number, alpha: number, color: Color) {
    if (!w.contact || alpha < 0.04) { this.last.delete(w); return; }
    const p = this.last.get(w);
    const side = new Vector3().crossVectors(w.normal, dir).normalize().multiplyScalar(width / 2);
    const c = w.point.clone().addScaledVector(w.normal, 0.018);
    const l = c.clone().add(side);
    const r = c.clone().sub(side);
    if (!p) { this.last.set(w, { l, r, a: 0, c }); return; }
    const d = p.c.distanceTo(c);
    if (d < 0.22) return;
    if (d < 3) {
      const i = this.head;
      this.head = (this.head + 1) % SKIDS;
      this.pos.set([p.l.x, p.l.y, p.l.z, p.r.x, p.r.y, p.r.z, l.x, l.y, l.z, r.x, r.y, r.z], i * 12);
      for (let k = 0; k < 4; k++) this.col.set([color.r, color.g, color.b, k < 2 ? p.a : alpha], i * 16 + k * 4);
      const pa = this.geo.attributes.position as BufferAttribute;
      const ca = this.geo.attributes.color as BufferAttribute;
      pa.addUpdateRange(i * 12, 12); pa.needsUpdate = true;
      ca.addUpdateRange(i * 16, 16); ca.needsUpdate = true;
    }
    this.last.set(w, { l, r, a: alpha, c });
  }
  flushRanges() {
    for (const k of ['position', 'color']) (this.geo.attributes[k] as BufferAttribute).clearUpdateRanges();
  }
  cut() { this.last.clear(); }
}

interface Puff { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; s0: number; s1: number; a: number; r: number; g: number; b: number; rot: number; grav: number; stretch: number }

function puffTexture() {
  const n = 64;
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n * 2 - 1; const v = (y + 0.5) / n * 2 - 1;
    let r = Math.hypot(u, v);
    const t = Math.atan2(v, u);
    r *= 1 + 0.12 * Math.sin(t * 3 + 1) + 0.08 * Math.sin(t * 7) + 0.05 * Math.sin(t * 11 + 2);
    const a = clamp01(1 - r) ** 1.4;
    d.set([255, 255, 255, a * 255], (y * n + x) * 4);
  }
  const tex = new DataTexture(d, n, n);
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** 烟、尘土、火花、水花共用一个实例化公告板系统 */
class Particles {
  readonly mesh: Mesh;
  private readonly list: Puff[] = [];
  private readonly a = new Float32Array(PUFFS * 4);
  private readonly b = new Float32Array(PUFFS * 4);
  private readonly c = new Float32Array(PUFFS * 4);
  private readonly geo = new InstancedBufferGeometry();

  constructor() {
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('iPos', new InstancedBufferAttribute(this.a, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('iCol', new InstancedBufferAttribute(this.b, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('iDir', new InstancedBufferAttribute(this.c, 4).setUsage(DynamicDrawUsage));
    this.geo.instanceCount = 0;
    this.mesh = new Mesh(this.geo, new ShaderMaterial({
      transparent: true, depthWrite: false, blending: NormalBlending,
      uniforms: { ...airUniforms(), uMap: { value: puffTexture() } },
      vertexShader: `
        attribute vec4 iPos; attribute vec4 iCol; attribute vec4 iDir;
        uniform vec3 airBeam, airSky; uniform vec4 airT; uniform sampler2D airMap[2];
        varying vec2 vUv; varying vec4 vCol;
        void main() {
          vUv = position.xy * 0.5 + 0.5; vCol = iCol;
          // 烟尘跟着天色变暗，火花（大于 1 的颜色）自己发光
          if (max(iCol.r, iCol.g) <= 1.01) {
            vec4 c0 = textureLod(airMap[0], iPos.xz * 0.000446429 + 0.5, 0.0);
            vCol.rgb *= airSky * 0.62 + airBeam * 0.38 + c0.rgb * c0.rgb * airT.z * 1.3 + airT.y * 0.6;
          }
          vec4 c = viewMatrix * vec4(iPos.xyz, 1.0);
          vec2 p = position.xy;
          if (iDir.w > 0.0) {
            vec3 d = (viewMatrix * vec4(iDir.xyz, 0.0)).xyz;
            vec2 q = normalize(d.xy + vec2(1e-5));
            p = q * p.y * iPos.w * (1.0 + iDir.w) + vec2(-q.y, q.x) * p.x * iPos.w;
          } else {
            float s = sin(iDir.x), k = cos(iDir.x);
            p = vec2(p.x * k - p.y * s, p.x * s + p.y * k) * iPos.w;
          }
          c.xy += p;
          gl_Position = projectionMatrix * c;
        }`,
      fragmentShader: `
        uniform sampler2D uMap; varying vec2 vUv; varying vec4 vCol;
        void main() {
          float a = texture2D(uMap, vUv).a * vCol.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vCol.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  add(p: Puff) { if (this.list.length >= PUFFS) this.list.shift(); this.list.push(p); }
  update(dt: number, cam: Vector3) {
    let n = 0;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      if (p.age >= p.life) { this.list.splice(i, 1); continue; }
      const k = Math.exp(-1.6 * dt);
      p.vx *= k; p.vz *= k; p.vy = p.vy * k - p.grav * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
    // 从远到近画，避免混合顺序错误
    this.list.sort((p, q) => (q.x - cam.x) ** 2 + (q.z - cam.z) ** 2 - (p.x - cam.x) ** 2 - (p.z - cam.z) ** 2);
    for (const p of this.list) {
      const t = Math.max(0, p.age) / p.life;
      const size = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
      this.a.set([p.x, p.y, p.z, size], n * 4);
      this.b.set([p.r, p.g, p.b, p.a * (1 - t) * Math.max(0, Math.min(1, p.age * 14))], n * 4);
      if (p.stretch > 0) this.c.set([p.vx, p.vy, p.vz, p.stretch], n * 4);
      else this.c.set([p.rot + t * 1.2, 0, 0, 0], n * 4);
      n++;
    }
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    for (const k of ['iPos', 'iCol', 'iDir']) (this.geo.attributes[k] as BufferAttribute).needsUpdate = true;
  }
}

const RUBBER = new Color(0x0c0c0d);
const TRACK = new Color(0x3b2f1d);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Effects {
  readonly group = new Group();
  private readonly skids = new SkidMarks();
  private readonly puffs = new Particles();
  private readonly wakes = new Wakes();
  private emit = 0;

  constructor() { this.group.add(this.skids.mesh, this.puffs.mesh, this.wakes.group); }
  reset() { this.skids.cut(); this.wakes.clear(); }

  /** 每个物理步：记录胎痕 */
  step(car: VehiclePhysics) {
    const speed = car.vel.length();
    const dir = speed > 1 ? car.vel.clone().normalize() : car.fwd;
    for (const w of car.wheels) {
      if (car.spec.bike && !w.left) continue;
      const hard = w.surface === 'asphalt' || w.surface === 'hard';
      const a = hard ? clamp01((w.slip - 0.22) * 1.5) * 0.72 : speed > 2 ? 0.2 + w.slip * 0.35 : 0;
      this.skids.step(w, dir, car.spec.wheelW * 0.86, a, hard ? RUBBER : TRACK);
    }
  }

  /** 每帧：轮胎烟与尘土 */
  update(dt: number, cars: VehiclePhysics[], cam: Vector3) {
    this.emit = Math.min(4, this.emit + dt * 60);
    for (; this.emit >= 1; this.emit--) {
      for (const car of cars) {
        const speed = car.vel.length();
        if (car.hull) { this.spray(car, speed); continue; }
        for (const w of car.wheels) {
          if (!w.contact || (car.spec.bike && !w.left)) continue;
          // 爆胎后轮圈擦地
          if (w.flat && speed > 7 && Math.random() < 0.35) this.sparks(w.point, car.vel, 0);
          if (w.surface === 'asphalt' || w.surface === 'hard') {
            if (w.slip > 0.4 && Math.random() < w.slip * 0.6) this.smoke(w.point, car.vel, w.slip);
          } else if (speed > 5 && Math.random() < clamp01(speed / 32 + w.slip * 0.5) * 0.55) this.dust(w.point, car.vel, w.surface, speed);
        }
      }
    }
    this.wakes.update(dt, cars.filter((c) => c.hull));
    this.puffs.update(dt, cam);
  }
  /** 船头两侧掀起的水帘，船尾螺旋桨打起的水柱 */
  private spray(car: VehiclePhysics, speed: number) {
    const h = car.hull!;
    const { spec: s, fwd, left, pos, vel } = car;
    const wet = clamp01(h.wet * 2.6);
    if (h.slap > 1.2) {
      for (let i = 0; i < 10 + h.slap * 3; i++) { const k = i % 2 ? 1 : -1; const a = rnd(-0.3, 0.4) * s.length; this.drop(pos.x + left.x * k * s.width * 0.5 + fwd.x * a, 0.1, pos.z + left.z * k * s.width * 0.5 + fwd.z * a, vel.x * 0.5 + left.x * k * rnd(2, 5), rnd(1.5, 3 + h.slap * 0.5), vel.z * 0.5 + left.z * k * rnd(2, 5), 0.42, rnd(0.6, 1.3)); }
      h.slap = 0;
    }
    if (speed < 3 || wet < 0.1) return;
    const k = clamp01((speed - 3) / 18) * wet;
    // 越快，水帘离船头越远；压弯时低的一侧水更大
    const at = 0.3 - 0.34 * h.plane;
    for (const side of [1, -1]) {
      const lean = 1 + clamp01(-left.y * side * 2.4);
      if (Math.random() > k * 0.85 * lean) continue;
      const a = (at + rnd(-0.05, 0.05)) * s.length;
      const w = s.width * 0.47;
      this.drop(pos.x + left.x * side * w + fwd.x * a, 0.08, pos.z + left.z * side * w + fwd.z * a, vel.x * 0.72 + left.x * side * rnd(2.2, 4.6) * (0.6 + k), rnd(0.9, 2.5) * (0.5 + k), vel.z * 0.72 + left.z * side * rnd(2.2, 4.6) * (0.6 + k), 0.3 * k * lean, rnd(0.5, 1.15) * (0.6 + k * 0.6));
    }
    if (Math.random() < clamp01(car.throttle) * wet * 0.8) {
      const side = Math.random() < 0.5 ? 0.42 : -0.42; const a = -s.length * 0.56;
      this.drop(pos.x + left.x * side + fwd.x * a, 0.02, pos.z + left.z * side + fwd.z * a, vel.x * 0.45 + rnd(-0.7, 0.7), rnd(1.4, 2.6 + k * 2.4), vel.z * 0.45 + rnd(-0.7, 0.7), 0.3 + 0.12 * k, rnd(0.6, 1.4));
    }
  }
  private drop(x: number, y: number, z: number, vx: number, vy: number, vz: number, a: number, size: number) {
    this.puffs.add({ x, y, z, vx, vy, vz, age: 0, life: rnd(0.4, 0.85), s0: size * 0.24, s1: size, a, r: 0.86, g: 0.92, b: 0.95, rot: rnd(0, 6), grav: 8.5, stretch: 0 });
  }
  /** 报废的车冒黑烟 */
  smolder(at: Vector3, k = 1) {
    this.puffs.add({ x: at.x + rnd(-0.3, 0.3), y: at.y, z: at.z + rnd(-0.3, 0.3), vx: rnd(-0.3, 0.6), vy: rnd(1.4, 2.6), vz: rnd(-0.3, 0.3), age: 0, life: rnd(1.6, 2.8), s0: 0.3, s1: rnd(1.4, 2.4), a: 0.5 * k, r: 0.07, g: 0.07, b: 0.075, rot: rnd(0, 6), grav: -0.3, stretch: 0 });
  }
  /** 车头冒出的白汽（水箱漏了） */
  steam(at: Vector3, v: Vector3, k = 1) {
    this.puffs.add({ x: at.x + rnd(-0.25, 0.25), y: at.y, z: at.z + rnd(-0.25, 0.25), vx: v.x * 0.35 + rnd(-0.3, 0.3), vy: rnd(1, 1.9), vz: v.z * 0.35 + rnd(-0.3, 0.3), age: 0, life: rnd(0.7, 1.4), s0: 0.16, s1: rnd(0.8, 1.5), a: 0.24 * k, r: 0.8, g: 0.82, b: 0.84, rot: rnd(0, 6), grav: -0.2, stretch: 0 });
  }
  /** 火苗，上面带着黑烟 */
  flame(at: Vector3, v: Vector3, k = 1) {
    for (let i = 0; i < 2; i++) this.puffs.add({ x: at.x + rnd(-0.4, 0.4) * k, y: at.y + rnd(-0.1, 0.15), z: at.z + rnd(-0.4, 0.4) * k, vx: v.x * 0.5 + rnd(-0.3, 0.3), vy: rnd(1.6, 3.4), vz: v.z * 0.5 + rnd(-0.3, 0.3), age: 0, life: rnd(0.25, 0.55), s0: rnd(0.3, 0.55) * k, s1: 0.08, a: 0.75, r: 3.4, g: rnd(0.9, 1.7), b: 0.16, rot: rnd(0, 6), grav: -2, stretch: 0 });
    if (Math.random() < 0.6) this.smolder(at, 1.1);
  }
  /** 爆炸：火球、浓烟、火星和碎片 */
  explode(at: Vector3) {
    const p = this.puffs;
    for (let i = 0; i < 34; i++) {
      const a = rnd(0, Math.PI * 2); const e = rnd(0, 1.3); const k = rnd(2, 11);
      const hot = rnd(0.5, 1);
      p.add({ x: at.x + rnd(-0.6, 0.6), y: at.y + rnd(0, 0.9), z: at.z + rnd(-0.6, 0.6), vx: Math.cos(a) * Math.cos(e) * k, vy: Math.sin(e) * k * 0.9 + 1.5, vz: Math.sin(a) * Math.cos(e) * k, age: 0, life: rnd(0.35, 0.85), s0: rnd(0.7, 1.4), s1: rnd(2, 3.8), a: 0.95, r: 5.2 * hot, g: 2.1 * hot * hot, b: 0.3 * hot, rot: rnd(0, 6), grav: -1.5, stretch: 0 });
    }
    for (let i = 0; i < 30; i++) {
      const a = rnd(0, Math.PI * 2); const k = rnd(0.5, 5);
      p.add({ x: at.x + rnd(-1, 1), y: at.y + rnd(0.3, 2), z: at.z + rnd(-1, 1), vx: Math.cos(a) * k, vy: rnd(1.5, 6), vz: Math.sin(a) * k, age: -rnd(0, 0.18), life: rnd(1.6, 3.6), s0: rnd(0.8, 1.5), s1: rnd(3, 5.5), a: 0.62, r: 0.055, g: 0.05, b: 0.048, rot: rnd(0, 6), grav: -0.5, stretch: 0 });
    }
    const still = new Vector3();
    for (let i = 0; i < 3; i++) this.sparks(at, still, 16);
    for (let i = 0; i < 22; i++) p.add({ x: at.x, y: at.y + 0.5, z: at.z, vx: rnd(-11, 11), vy: rnd(4, 14), vz: rnd(-11, 11), age: 0, life: rnd(0.9, 1.9), s0: rnd(0.08, 0.22), s1: 0.07, a: 2, r: 0.04, g: 0.04, b: 0.042, rot: rnd(0, 6), grav: 15, stretch: 0 });
    for (let i = 0; i < 26; i++) { const a = (i / 26) * Math.PI * 2; p.add({ x: at.x + Math.cos(a), y: at.y + 0.15, z: at.z + Math.sin(a), vx: Math.cos(a) * 13, vy: rnd(0.2, 1), vz: Math.sin(a) * 13, age: 0, life: rnd(0.6, 1.1), s0: 0.6, s1: rnd(1.8, 2.8), a: 0.3, r: 0.5, g: 0.46, b: 0.4, rot: rnd(0, 6), grav: 0, stretch: 0 }); }
  }
  /** 碎玻璃：亮闪闪的小颗粒 */
  glass(at: Vector3, v: Vector3, n = 14) {
    for (let i = 0; i < n; i++) this.puffs.add({ x: at.x + rnd(-0.3, 0.3), y: at.y + rnd(-0.15, 0.25), z: at.z + rnd(-0.3, 0.3), vx: v.x * 0.5 + rnd(-2.6, 2.6), vy: rnd(0.6, 3.6), vz: v.z * 0.5 + rnd(-2.6, 2.6), age: 0, life: rnd(0.4, 0.9), s0: rnd(0.02, 0.05), s1: 0.02, a: 1.8, r: 0.85, g: 0.95, b: 1, rot: rnd(0, 6), grav: 13, stretch: 0 });
  }
  /** 渲染之后调用 */
  afterRender() { this.skids.flushRanges(); }

  private smoke(p: Vector3, v: Vector3, k: number) {
    this.puffs.add({ x: p.x + rnd(-0.1, 0.1), y: p.y + 0.15, z: p.z + rnd(-0.1, 0.1), vx: v.x * 0.16 + rnd(-0.7, 0.7), vy: rnd(0.4, 1.1), vz: v.z * 0.16 + rnd(-0.7, 0.7), age: 0, life: rnd(0.7, 1.5), s0: 0.25, s1: rnd(1.1, 2.1), a: 0.28 * k, r: 0.78, g: 0.78, b: 0.8, rot: rnd(0, 6), grav: 0, stretch: 0 });
  }
  private dust(p: Vector3, v: Vector3, s: Surface, speed: number) {
    const dirt = s === 'dirt';
    this.puffs.add({ x: p.x, y: p.y + 0.12, z: p.z, vx: v.x * 0.24 + rnd(-1, 1), vy: rnd(0.5, 1.6), vz: v.z * 0.24 + rnd(-1, 1), age: 0, life: rnd(0.8, 1.8), s0: 0.3, s1: rnd(1.3, 2.4) + speed * 0.02, a: dirt ? 0.34 : 0.2, r: dirt ? 0.55 : 0.42, g: dirt ? 0.42 : 0.38, b: dirt ? 0.27 : 0.24, rot: rnd(0, 6), grav: 0, stretch: 0 });
    if (!dirt && Math.random() < 0.3) this.chip(p, v, 0.12, 0.17, 0.05);
  }
  private chip(p: Vector3, v: Vector3, r: number, g: number, b: number) {
    this.puffs.add({ x: p.x, y: p.y + 0.1, z: p.z, vx: v.x * 0.4 + rnd(-2, 2), vy: rnd(1.5, 4), vz: v.z * 0.4 + rnd(-2, 2), age: 0, life: rnd(0.4, 0.8), s0: 0.09, s1: 0.06, a: 1.6, r, g, b, rot: rnd(0, 6), grav: 13, stretch: 0 });
  }
  sparks(at: Vector3, v: Vector3, strength: number) {
    const n = Math.min(26, Math.round(4 + strength * 1.6));
    for (let i = 0; i < n; i++) {
      this.puffs.add({ x: at.x, y: at.y, z: at.z, vx: v.x * rnd(0.2, 0.8) + rnd(-4, 4), vy: rnd(0.5, 5), vz: v.z * rnd(0.2, 0.8) + rnd(-4, 4), age: 0, life: rnd(0.2, 0.6), s0: 0.03, s1: 0.012, a: 4, r: 6, g: 2.7, b: 0.7, rot: 0, grav: 14, stretch: 7 });
    }
  }
  shards(at: Vector3, v: Vector3, color: [number, number, number], n = 8) {
    const p = at.clone();
    for (let i = 0; i < n; i++) { p.set(at.x + rnd(-0.3, 0.3), at.y + rnd(-0.2, 0.3), at.z + rnd(-0.3, 0.3)); this.chip(p, v, ...color); }
  }
  /** 子弹打在墙上、地上：一小团灰和碎屑 */
  chips(at: Vector3, n: Vector3) {
    for (let i = 0; i < 2; i++) this.puffs.add({ x: at.x + n.x * 0.05, y: at.y + n.y * 0.05, z: at.z + n.z * 0.05, vx: n.x * rnd(0.5, 1.6) + rnd(-0.4, 0.4), vy: n.y * rnd(0.5, 1.4) + rnd(0, 0.7), vz: n.z * rnd(0.5, 1.6) + rnd(-0.4, 0.4), age: 0, life: rnd(0.35, 0.8), s0: 0.05, s1: rnd(0.25, 0.5), a: 0.5, r: 0.6, g: 0.57, b: 0.52, rot: rnd(0, 6), grav: 0.6, stretch: 0 });
    for (let i = 0; i < 4; i++) this.puffs.add({ x: at.x, y: at.y, z: at.z, vx: n.x * rnd(1, 4) + rnd(-1.4, 1.4), vy: n.y * rnd(1, 4) + rnd(0, 2.5), vz: n.z * rnd(1, 4) + rnd(-1.4, 1.4), age: 0, life: rnd(0.2, 0.5), s0: 0.028, s1: 0.02, a: 1.4, r: 0.4, g: 0.37, b: 0.33, rot: rnd(0, 6), grav: 12, stretch: 0 });
  }
  /** 打中衣服扬起的一点灰 */
  puff(at: Vector3, k: number) {
    for (let i = 0; i < 4; i++) this.puffs.add({ x: at.x, y: at.y, z: at.z, vx: rnd(-0.8, 0.8), vy: rnd(0, 1), vz: rnd(-0.8, 0.8), age: 0, life: rnd(0.25, 0.5), s0: 0.05, s1: rnd(0.2, 0.36), a: k, r: 0.74, g: 0.72, b: 0.68, rot: rnd(0, 6), grav: 0.4, stretch: 0 });
  }
  /** 手划进水里、脚打出水面的小水花 */
  paddle(x: number, y: number, z: number, k: number) {
    for (let i = 0; i < 5 + k * 5; i++) this.puffs.add({ x: x + rnd(-0.08, 0.08), y, z: z + rnd(-0.08, 0.08), vx: rnd(-0.7, 0.7) * k, vy: rnd(0.5, 1.7) * k, vz: rnd(-0.7, 0.7) * k, age: 0, life: rnd(0.25, 0.5), s0: rnd(0.03, 0.07), s1: rnd(0.12, 0.24), a: 0.42, r: 0.86, g: 0.91, b: 0.93, rot: rnd(0, 6), grav: 9, stretch: 0 });
  }
  splash(at: Vector3, speed: number) {
    for (let i = 0; i < 46; i++) {
      const a = rnd(0, Math.PI * 2);
      const k = rnd(1.5, 5 + speed * 0.2);
      this.puffs.add({ x: at.x + Math.cos(a) * 1.4, y: 0.1, z: at.z + Math.sin(a) * 1.4, vx: Math.cos(a) * k, vy: rnd(3, 9 + speed * 0.15), vz: Math.sin(a) * k, age: 0, life: rnd(0.7, 1.5), s0: rnd(0.25, 0.5), s1: rnd(0.8, 1.7), a: 0.5, r: 0.82, g: 0.88, b: 0.9, rot: rnd(0, 6), grav: 11, stretch: 0 });
    }
  }
}
