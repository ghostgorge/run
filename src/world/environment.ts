import {
  BackSide, BufferAttribute, BufferGeometry, Color, FogExp2, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator,
  Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer,
} from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { clamp01, fbm, lerp, noise2, smoothstep } from '../core/math';
import { riverHalf, riverX, WATER_Y, WORLD_HALF } from './layout';
import { SUN_DIR } from './sun';
import { PARK_LAKE, waterNormal } from './textures';

export { SUN_DIR };
const HAZE = new Color(0xe2c7ab);
const HORIZON = new Color(0xefd2ae);
const MIDSKY = new Color(0x86b4d8);
const ZENITH = new Color(0x2c67ad);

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
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < 6; i++) { s += a * noise(p); p = R * p * 2.03 + 11.3; a *= 0.5; }
        return s;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float s = max(dot(d, uSun), 0.0);
        // 地平线朝太阳一侧泛金，背面带一点紫灰
        float side = dot(normalize(d.xz + 1e-4), normalize(uSun.xz));
        vec3 low = mix(uHorizon * vec3(0.8, 0.88, 1.08), uHorizon * vec3(1.16, 1.03, 0.86), smoothstep(-0.8, 0.9, side));
        vec3 col = mix(low, uMid, smoothstep(0.0, 0.24, h));
        col = mix(col, uZenith, smoothstep(0.16, 0.8, h));
        col += vec3(1.0, 0.62, 0.3) * pow(s, 6.0) * 0.28;
        col += vec3(1.0, 0.8, 0.55) * pow(s, 60.0) * 0.6;
        if (d.y > 0.015) {
          // 高处的卷云：拉长的薄丝
          vec2 hi = d.xz / (d.y + 0.3);
          float c1 = fbm(vec2(hi.x * 0.7 + hi.y * 0.5, hi.y * 3.4 - hi.x * 1.1) + uTime * 0.0015);
          col = mix(col, vec3(1.18, 1.04, 0.94), smoothstep(0.5, 0.85, c1) * 0.42 * smoothstep(0.05, 0.3, d.y));
          // 低处的积云：边缘翻卷，向阳面亮、底部灰紫
          vec2 uv = d.xz / (d.y + 0.14) * 1.05 + uTime * vec2(0.004, 0.0016);
          vec2 q = vec2(fbm(uv * 1.7), fbm(uv * 1.7 + 7.7)) - 0.5;
          float n = fbm(uv + q * 0.42);
          float cover = smoothstep(0.52, 0.66, n);
          float ahead = fbm(uv + uSun.xz * 0.16 + q * 0.42);
          float lit = clamp((n - ahead) * 3.4 + 0.45, 0.0, 1.0);
          float body = smoothstep(0.52, 0.86, n);
          vec3 cloud = mix(vec3(0.62, 0.57, 0.66), vec3(1.42, 1.2, 0.98), lit * (1.0 - body * 0.35));
          cloud += vec3(1.0, 0.62, 0.32) * (pow(s, 8.0) * 0.9 + (1.0 - body) * pow(s, 3.0) * 0.4);
          col = mix(col, cloud, cover * smoothstep(0.015, 0.16, d.y) * 0.93);
        }
        col += vec3(16.0, 11.5, 6.6) * smoothstep(0.99945, 0.9998, s) * uDisc;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** 远山：两圈真正起伏的山体，按受光面着色，再随距离融进天边 */
function farMountains() {
  const group = new Group();
  for (const [r0, r1, h0, h1, seed, na, nr, haze] of [[1240, 2050, 30, 290, 3, 520, 26, 0.34], [2100, 3300, 160, 640, 9, 220, 12, 0.7]] as const) {
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const height = (a: number, k: number) => {
      const r = lerp(r0, r1, k);
      const x = Math.cos(a) * r / 340 + seed * 7;
      const z = Math.sin(a) * r / 340 + seed * 3;
      const ridge = 1 - Math.abs(fbm(x * 0.9, z * 0.9, 5) * 2 - 1);
      const fine = 1 - Math.abs(noise2(x * 5.2, z * 5.2) * 2 - 1);
      const up = smoothstep(0, 0.55, k) * (1 - smoothstep(0.8, 1, k) * 0.35);
      return -24 + up * (h0 + (h1 - h0) * Math.max(0, ridge ** 1.6 * 1.05 - 0.1) + fine * 0.13 * (h1 - h0));
    };
    const cool = new Color(0x9db4c8);
    const forest = new Color(0x3f5e35); const dry = new Color(0x7a8048); const rock = new Color(0x8b7f70);
    const c = new Color(); const f = new Color();
    for (let i = 0; i <= na; i++) for (let j = 0; j <= nr; j++) {
      const a = ((i % na) / na) * Math.PI * 2;
      const k = j / nr;
      const r = lerp(r0, r1, k);
      const y = height(a, k);
      const e = 0.012;
      const da = (height(a + e, k) - height(a - e, k)) / (2 * e * r);
      const dr = (height(a, k + 0.03) - height(a, k - 0.03)) / (0.06 * (r1 - r0));
      const ca = Math.cos(a); const sa = Math.sin(a);
      const nx = -(dr * ca - da * sa); const nz = -(dr * sa + da * ca);
      const l = Math.hypot(nx, 1, nz);
      const sun = Math.max(0, (nx * SUN_DIR.x + SUN_DIR.y + nz * SUN_DIR.z) / l);
      const n = noise2(ca * r / 60 + 40, sa * r / 60 + 40);
      c.copy(forest).lerp(dry, smoothstep(0.35, 0.8, n) * 0.4).lerp(rock, smoothstep(0.75, 1.15, Math.hypot(da, dr)) * 0.75);
      // 林子深浅不一
      c.multiplyScalar(0.78 + 0.44 * noise2(ca * r / 19 + 9, sa * r / 19 + 9));
      c.r *= 0.42 + sun * 1.75; c.g *= 0.46 + sun * 1.75; c.b *= 0.62 + sun * 1.2;
      // 背光方向的山更蓝，朝太阳的山融进金色里
      const side = (ca * SUN_DIR.x + sa * SUN_DIR.z) / Math.hypot(SUN_DIR.x, SUN_DIR.z);
      f.copy(cool).lerp(HAZE, smoothstep(-0.6, 0.95, side) * 0.7);
      c.lerp(f, clamp01(haze + 0.24 * smoothstep(120, -20, y)));
      pos.push(ca * r, y, sa * r);
      col.push(c.r, c.g, c.b);
      if (i < na && j < nr) { const b = i * (nr + 1) + j; idx.push(b, b + 1, b + nr + 1, b + 1, b + nr + 2, b + nr + 1); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setIndex(idx);
    const m = new Mesh(g, new MeshBasicMaterial({ vertexColors: true, fog: false, side: 2 }));
    m.frustumCulled = false;
    group.add(m);
  }
  // 地图外的地面
  const g = new BufferGeometry();
  const r0 = WORLD_HALF - 4;
  const r1 = 3300;
  const p = [[-r0, -r0], [r0, -r0], [r0, r0], [-r0, r0], [-r1, -r1], [r1, -r1], [r1, r1], [-r1, r1]];
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.flatMap(([x, z]) => [x, -4, z])), 3));
  g.setIndex([0, 4, 5, 0, 5, 1, 1, 5, 6, 1, 6, 2, 2, 6, 7, 2, 7, 3, 3, 7, 4, 3, 4, 0]);
  g.computeVertexNormals();
  group.add(new Mesh(g, new MeshBasicMaterial({ color: new Color(0x5f7a4c).lerp(HAZE, 0.2), side: 2 })));
  return group;
}

/** 水面：两层错开的波纹、岸边泡沫、浅处透出河床颜色。uv 为世界坐标，color.r 为离岸远近 */
function waterMaterial() {
  const n = waterNormal();
  const m = new MeshStandardMaterial({ color: 0x1f6172, roughness: 0.07, metalness: 0.02, normalMap: n, envMapIntensity: 0.82 });
  m.normalScale.set(0.13, 0.13);
  const time = { value: 0 };
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float shore;\nvarying float vShore;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvShore = shore;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vShore;')
      .replace('#include <map_fragment>', `
        vec2 wp = vNormalMapUv;
        vec3 w1 = texture2D(normalMap, wp / 23.0 + uTime * vec2(0.012, 0.03)).xyz * 2.0 - 1.0;
        vec3 w2 = texture2D(normalMap, wp.yx / 7.3 + uTime * vec2(-0.035, 0.022)).xyz * 2.0 - 1.0;
        vec3 w3 = texture2D(normalMap, wp / 71.0 - uTime * vec2(0.006, 0.004)).xyz * 2.0 - 1.0;
        vec3 wn = normalize(vec3((w1.xy * 0.75 + w2.xy * 0.45 + w3.xy * 0.8) * (0.25 + 0.75 / (1.0 + length(vViewPosition) * 0.018)), 1.0));
        float shallow = smoothstep(0.42, 0.0, vShore);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.27, 0.19), shallow * 0.75);
        float foam = smoothstep(0.16, 0.02, vShore + w2.x * 0.05 + sin(uTime * 0.7 + wp.y * 0.21) * 0.02) * smoothstep(0.05, 0.3, w1.x * w2.y + 0.28 + w3.x * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.84, 0.82), foam * 0.6);`)
      .replace('#include <normal_fragment_maps>', `
        vec3 mapN = vec3(wn.xy * normalScale * (1.0 - foam * 0.6), 1.0);
        normal = normalize(tbn * normalize(mapN));
        {
          // 反射方向不许朝下，否则会照出水底的“地面”
          vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          vec3 eye = -normalize(vViewPosition);
          for (int i = 0; i < 2; i++) normal = normalize(normal + up * max(0.0, 0.09 - dot(reflect(eye, normal), up)) * 0.75);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, 0.75, foam);');
  };
  return { mat: m, time };
}
function waterMesh(rows: [number, number, number, number][][], mat: MeshStandardMaterial) {
  const pos: number[] = []; const uv: number[] = []; const nor: number[] = []; const sh: number[] = []; const idx: number[] = [];
  const w = rows[0].length;
  rows.forEach((r, j) => r.forEach(([x, y, z, s], i) => {
    pos.push(x, y, z); uv.push(x, z); nor.push(0, 1, 0); sh.push(s);
    if (j && i) { const a = j * w + i; idx.push(a - w - 1, a - 1, a, a - w - 1, a, a - w); }
  }));
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('shore', new BufferAttribute(new Float32Array(sh), 1));
  g.setIndex(idx);
  const m = new Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

export class Environment {
  readonly sun = new SunLight(0xffd9a8, 4.3);
  readonly hemi = new HemisphereLight(0xd2dbe2, 0xa08a66, 1.15);
  private readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly water: { value: number };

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
    scene.fog = new FogExp2(HAZE.clone().lerp(new Color(0xa9bcc0), 0.55).getHex(), 0.00072);

    this.sun.position.copy(SUN_DIR);
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 420;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.radius = 1.6;
    scene.add(this.sun, this.hemi);

    const water = waterMaterial();
    this.water = water.time;
    const rows: [number, number, number, number][][] = [];
    for (let z = -WORLD_HALF; z <= WORLD_HALF; z += 14) {
      const h = riverHalf(z) + 4;
      rows.push([-1.6, -1.12, -1, -0.92, -0.8, -0.5, 0, 0.5, 0.8, 0.92, 1, 1.12, 1.6].map((u) => [riverX(z) + u * h * 1.12, WATER_Y, z, Math.max(0, 1 - Math.abs(u))]));
    }
    scene.add(waterMesh(rows, water.mat));
    // 公园的湖
    const lake: [number, number, number, number][][] = [0, 0.55, 0.85, 0.95, 1].map((k) => Array.from({ length: 49 }, (_, i) => {
      const a = (-i / 48) * Math.PI * 2;
      return [PARK_LAKE.x + Math.cos(a) * PARK_LAKE.rx * k, 9.19, PARK_LAKE.z + Math.sin(a) * PARK_LAKE.rz * k, 1 - k];
    }));
    scene.add(waterMesh(lake, water.mat));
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
    this.water.value = time;
  }
}
