import {
  BackSide, BufferAttribute, BufferGeometry, Color, FogExp2, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator,
  Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer,
} from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { fbm, noise2 } from '../core/math';
import { WATER_Y, WORLD_HALF } from './layout';
import { PARK_LAKE, waterNormal } from './textures';

/** 傍晚的暖光：太阳在西南方，高度约 27 度 */
export const SUN_DIR = new Vector3(-0.62, 0.5, 0.58).normalize();
const HAZE = new Color(0xe9c9a6);
const HORIZON = new Color(0xf2d3aa);
const MIDSKY = new Color(0x8fb9d6);
const ZENITH = new Color(0x3a76b4);

function skyMaterial() {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSun: { value: SUN_DIR }, uHorizon: { value: HORIZON }, uMid: { value: MIDSKY }, uZenith: { value: ZENITH }, uTime: { value: 0 }, uDisc: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uHorizon, uMid, uZenith;
      uniform float uTime, uDisc;
      varying vec3 vDir;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.07 + 11.3; a *= 0.5; }
        return s;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));
        col = mix(col, uZenith, smoothstep(0.14, 0.72, h));
        float s = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.62, 0.3) * pow(s, 6.0) * 0.3;
        col += vec3(1.0, 0.8, 0.55) * pow(s, 60.0) * 0.5;
        // 云：把天空投影到平面上取噪声
        if (d.y > 0.02) {
          vec2 uv = d.xz / (d.y + 0.16) * 1.15 + uTime * vec2(0.003, 0.0012);
          float n = fbm(uv);
          float cover = smoothstep(0.5, 0.78, n);
          float lit = smoothstep(-0.12, 0.2, n - fbm(uv + uSun.xz * 0.14));
          vec3 cloud = mix(vec3(0.72, 0.62, 0.66), vec3(1.25, 1.06, 0.86), lit);
          cloud += vec3(1.0, 0.6, 0.3) * pow(s, 5.0) * 0.35;
          col = mix(col, cloud, cover * smoothstep(0.02, 0.2, d.y) * 0.86);
        }
        col += vec3(12.0, 9.0, 5.6) * smoothstep(0.99955, 0.9998, s) * uDisc;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** 远山：两层剪影，颜色已按距离混入雾色 */
function farMountains() {
  const group = new Group();
  for (const [radius, h0, h1, near, seed] of [[1750, 60, 260, 0.34, 3], [2500, 170, 520, 0.2, 9]] as const) {
    const n = 160;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const lo = new Color(0x6d8566).lerp(HAZE, 0.86);
    const hi = new Color(0x4d6a70).lerp(HAZE, 1 - near);
    for (let i = 0; i <= n; i++) {
      const a = ((i % n) / n) * Math.PI * 2;
      const k = fbm(Math.cos(a) * 3.4 + seed, Math.sin(a) * 3.4 + seed, 4) * 0.8 + 0.2 * noise2(Math.cos(a) * 22, Math.sin(a) * 22);
      const h = h0 + (h1 - h0) * Math.max(0, k * 1.7 - 0.36);
      pos.push(Math.cos(a) * radius, -30, Math.sin(a) * radius, Math.cos(a) * radius, h, Math.sin(a) * radius);
      col.push(lo.r, lo.g, lo.b, hi.r, hi.g, hi.b);
      if (i < n) { const b = i * 2; idx.push(b, b + 1, b + 2, b + 2, b + 1, b + 3); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setIndex(idx);
    const m = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, fog: false, side: 2 }));
    m.renderOrder = radius > 2000 ? -9 : -8;
    m.frustumCulled = false;
    group.add(m);
  }
  // 地图外的地面
  const g = new BufferGeometry();
  const r0 = WORLD_HALF - 4;
  const r1 = 2600;
  const p = [[-r0, -r0], [r0, -r0], [r0, r0], [-r0, r0], [-r1, -r1], [r1, -r1], [r1, r1], [-r1, r1]];
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.flatMap(([x, z]) => [x, -4, z])), 3));
  g.setIndex([0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0]);
  g.computeVertexNormals();
  group.add(new Mesh(g, new MeshBasicMaterial({ color: new Color(0x5f7a4c).lerp(HAZE, 0.45), side: 2 })));
  return group;
}

export class Environment {
  readonly sun = new SunLight(0xffd9a8, 4.3);
  readonly hemi = new HemisphereLight(0xd2dbe2, 0xa08a66, 1.15);
  private readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly water: MeshStandardMaterial;

  constructor(readonly scene: Scene, renderer: WebGLRenderer) {
    this.sky = new Mesh(new SphereGeometry(1, 48, 24), skyMaterial());
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;

    // 用同一片天空生成环境反射
    const env = new Scene();
    const dome = new Mesh(new SphereGeometry(50, 48, 24), this.sky.material);
    this.sky.material.uniforms.uDisc.value = 0;
    env.add(dome);
    const floor = new Mesh(new SphereGeometry(40, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new MeshBasicMaterial({ color: 0x7d7462, side: BackSide }));
    env.add(floor);
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(env, 0.02, 0.1, 100).texture;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();
    this.sky.material.uniforms.uDisc.value = 1;

    scene.add(this.sky, farMountains());
    scene.fog = new FogExp2(HAZE, 0.00072);

    this.sun.position.copy(SUN_DIR);
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 420;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.radius = 1.6;
    scene.add(this.sun, this.hemi);

    const n = waterNormal();
    n.repeat.set(1, 1);
    this.water = new MeshStandardMaterial({ color: 0x2f6473, roughness: 0.09, metalness: 0.25, normalMap: n, envMapIntensity: 1.7 });
    this.water.normalScale.set(0.32, 0.32);
    const plane = new BufferGeometry();
    const strip = 60;
    const pos: number[] = []; const uv: number[] = []; const nor: number[] = []; const idx: number[] = [];
    for (let i = 0; i <= strip; i++) {
      const z = -WORLD_HALF + (i / strip) * WORLD_HALF * 2;
      for (const x of [-230, 290]) { pos.push(x, WATER_Y, z); uv.push(x / 26, z / 26); nor.push(0, 1, 0); }
      if (i < strip) { const b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    plane.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    plane.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    plane.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
    plane.setIndex(idx);
    const river = new Mesh(plane, this.water);
    river.receiveShadow = true;
    scene.add(river);
    // 公园的湖
    const lake = new BufferGeometry();
    const lp = [PARK_LAKE.x, 9.19, PARK_LAKE.z]; const lu = [PARK_LAKE.x / 26, PARK_LAKE.z / 26]; const ln = [0, 1, 0]; const li: number[] = [];
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const x = PARK_LAKE.x + Math.cos(a) * PARK_LAKE.rx; const z = PARK_LAKE.z + Math.sin(a) * PARK_LAKE.rz;
      lp.push(x, 9.19, z); lu.push(x / 26, z / 26); ln.push(0, 1, 0);
      if (i) li.push(0, i + 1, i);
    }
    lake.setAttribute('position', new BufferAttribute(new Float32Array(lp), 3));
    lake.setAttribute('normal', new BufferAttribute(new Float32Array(ln), 3));
    lake.setAttribute('uv', new BufferAttribute(new Float32Array(lu), 2));
    lake.setIndex(li);
    scene.add(new Mesh(lake, this.water));
  }

  setShadowQuality(size: number, far: number) {
    this.sun.castShadow = size > 0;
    if (size > 0) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.camera.far = far;
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }
  update(camera: Vector3, time: number) {
    this.sky.position.copy(camera);
    this.sky.material.uniforms.uTime.value = time;
    this.water.normalMap!.offset.set(time * 0.012, time * 0.03);
  }
}
