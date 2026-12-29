import { PHONE, VIEW } from '../core/device';
import {
  BackSide, BufferAttribute, BufferGeometry, Color, FogExp2, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, PMREMGenerator,
  Scene, ShaderMaterial, SphereGeometry, Vector3, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { fbm, lerp, noise2, smoothstep } from '../core/math';
import { SHADE_LAYER } from '../core/geo';
import { riverHalf, riverX, WATER_Y, WORLD_HALF } from './layout';
import { AIR, airUniforms } from './air';
import { type Climate, Mood } from './climate';
import { PARK_LAKE, waterNormal } from './textures';

function skyMaterial() {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSun: { value: new Vector3(0, 1, 0) }, uMoon: { value: new Vector3(0, 1, 0) }, uHorizon: { value: new Color() }, uMid: { value: new Color() }, uZenith: { value: new Color() }, uFog: { value: new Color() },
      uTint: { value: new Color() }, uTime: { value: 0 }, uDisc: { value: 1 }, uCloud: { value: 0 }, uGloom: { value: 0 }, uDay: { value: 1 }, uStars: { value: 0 }, uFlash: { value: 0 }, uBolt: { value: new Vector3(0, 99, 0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSun, uMoon, uHorizon, uMid, uZenith, uTint, uFog, uBolt;
      uniform float uTime, uDisc, uCloud, uGloom, uDay, uStars, uFlash;
      varying vec3 vDir;
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec3 hash3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
      float fbm(vec2 p) {
        float s = 0.0, a = 0.5;
        for (int i = 0; i < ${PHONE ? 4 : 6}; i++) { s += a * noise(p); p = R * p * 2.03 + 11.3; a *= 0.5; }
        return s;
      }
      ${PHONE ? `// 手机上次要的几处少算几层
      float fbm3(vec2 p) { float s = 0.0, a = 0.54; for (int i = 0; i < 3; i++) { s += a * noise(p); p = R * p * 2.03 + 11.3; a *= 0.5; } return s; }` : ''}
      // 星空：把方向切成小格，每格最多一颗
      float stars(vec3 d) {
        vec3 p = d * 130.0, i = floor(p), h = hash3(i);
        float r = length(fract(p) - 0.5 - (h - 0.5) * 0.7);
        float b = smoothstep(0.93, 1.0, h.x);
        return b * smoothstep(0.13, 0.02, r) * (0.55 + 0.45 * sin(uTime * (1.5 + h.y * 3.0) + h.z * 40.0)) * (0.4 + 2.4 * h.y * h.y);
      }
      // 一道闪电：几段折线叠出的细亮线，带两条岔枝
      float bolt(vec3 d) {
        float a = atan(d.x, d.z) - uBolt.x;
        a = abs(mod(a + 3.14159, 6.28318) - 3.14159) * sign(mod(a + 3.14159, 6.28318) - 3.14159);
        if (d.y < 0.0 || d.y > 0.42 || abs(a) > 0.3) return 0.0;
        float y = d.y * 34.0 + uBolt.z * 50.0;
        float x = (noise(vec2(y * 0.45, uBolt.z * 9.0)) - 0.5) * 0.16 + (noise(vec2(y * 1.7, 3.0)) - 0.5) * 0.05 + (noise(vec2(y * 5.0, 7.0)) - 0.5) * 0.014;
        float m = 0.0009 / (abs(a - x) + 0.0005);
        float f = 0.36 - d.y;
        float x2 = x + (f - 0.14) * 0.55 + (noise(vec2(y * 2.6, 11.0)) - 0.5) * 0.04;
        m += step(0.14, f) * smoothstep(0.36, 0.2, f) * 0.0004 / (abs(a - x2) + 0.0005);
        return min(m, 3.0) * smoothstep(0.42, 0.3, d.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        float s = max(dot(d, uSun), 0.0);
        float clear = 1.0 - uGloom;
        // 地平线朝太阳一侧偏亮偏暖，背面偏冷
        float side = dot(normalize(d.xz + 1e-4), normalize(uSun.xz + 1e-4)) * uDay * clear;
        vec3 low = mix(uHorizon * vec3(0.8, 0.88, 1.08), uHorizon * vec3(1.16, 1.03, 0.86), smoothstep(-0.8, 0.9, side));
        vec3 col = mix(low, uMid, smoothstep(0.0, 0.24, h));
        col = mix(col, uZenith, smoothstep(0.16, 0.8, h));
        float glare = uDay * clear;
        col += uTint * vec3(1.0, 0.72, 0.42) * pow(s, 6.0) * 0.28 * glare;
        col += uTint * vec3(1.0, 0.92, 0.76) * pow(s, 60.0) * 0.6 * glare;
        // 月亮与星星
        float ms = max(dot(d, uMoon), 0.0);
        float night = (1.0 - uDay) * clear;
        if (uStars > 0.01) col += vec3(0.85, 0.92, 1.1) * stars(d) * uStars * smoothstep(0.02, 0.3, h);
        col += vec3(0.32, 0.42, 0.62) * (pow(ms, 40.0) * 0.12 + pow(ms, 700.0) * 0.35) * night;
        float veil = 0.0;
        if (d.y > 0.015) {
          vec3 bright = mix(vec3(0.028, 0.034, 0.05), uTint * vec3(1.42, 1.31, 1.2), uDay);
          vec3 dark = mix(vec3(0.012, 0.016, 0.028), mix(vec3(0.62, 0.57, 0.66), uHorizon * 0.55, 0.35), uDay);
          bright = mix(bright, uHorizon * 1.16, uGloom); dark = mix(dark, uMid * 0.66, uGloom);
          // 高处的卷云：拉长的薄丝
          vec2 hi = d.xz / (d.y + 0.3);
          float c1 = ${PHONE ? 'fbm3' : 'fbm'}(vec2(hi.x * 0.7 + hi.y * 0.5, hi.y * 3.4 - hi.x * 1.1) + uTime * 0.0015);
          col = mix(col, bright * 0.83, smoothstep(0.5, 0.85, c1) * 0.42 * smoothstep(0.05, 0.3, d.y) * clear);
          // 低处的积云：边缘翻卷，向阳面亮、底部灰紫；阴天连成一片
          vec2 uv = d.xz / (d.y + 0.14) * 1.05 + uTime * vec2(0.004, 0.0016) * (1.0 + uGloom);
          vec2 q = ${PHONE ? 'vec2(fbm3(uv * 1.7), noise(uv * 2.9 + 7.7) * 0.9)' : 'vec2(fbm(uv * 1.7), fbm(uv * 1.7 + 7.7))'} - 0.5;
          float n = fbm(uv + q * 0.42);
          float edge = 0.535 - uCloud * 0.36;
          veil = smoothstep(edge, edge + 0.14, n);
          vec3 key = uDay > 0.5 ? uSun : uMoon;
          float ahead = ${PHONE ? 'fbm3' : 'fbm'}(uv + key.xz * 0.16 + q * 0.42);
          float lit = clamp((n - ahead) * 3.4 + 0.45, 0.0, 1.0);
          float body = smoothstep(edge, edge + 0.34, n);
          vec3 cloud = mix(dark, bright, lit * (1.0 - body * 0.35));
          cloud += uTint * vec3(1.0, 0.72, 0.45) * (pow(s, 8.0) * 0.9 + (1.0 - body) * pow(s, 3.0) * 0.4) * glare;
          cloud += vec3(0.2, 0.25, 0.36) * pow(ms, 12.0) * (1.0 - body * 0.6) * night;
          // 闪电从云里透出来
          float around = pow(max(0.0, dot(normalize(d.xz + 1e-4), vec2(sin(uBolt.x), cos(uBolt.x)))), 6.0);
          cloud += vec3(0.62, 0.7, 1.0) * uFlash * (0.16 + 1.1 * around * (0.35 + n));
          veil *= smoothstep(0.015, 0.16, d.y) * 0.93;
          col = mix(col, cloud, veil);
        }
        if (uBolt.y < 0.32) col += vec3(1.5, 1.7, 2.4) * bolt(d) * smoothstep(0.32, 0.05, uBolt.y) * uDisc;
        col += uTint * vec3(16.0, 14.0, 11.0) * smoothstep(0.99945, 0.9998, s) * uDisc * glare * (1.0 - veil);
        if (night > 0.01) {
          // 月面上淡淡的暗斑
          float disc = smoothstep(0.99972, 0.99982, ms);
          vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), uMoon));
          vec2 mp = vec2(dot(d, mr), dot(d, cross(uMoon, mr))) * 90.0;
          col = mix(col, vec3(2.3, 2.35, 2.3) * (0.62 + 0.5 * smoothstep(0.35, 0.65, noise(mp * 1.6 + 3.0))), disc * night * uDisc * (1.0 - veil * 0.9));
        }
        // 贴近地平线的一层和场景里的雾同色，远处才接得上
        col = mix(col, uFog, smoothstep(0.1, 0.0, d.y) * uGloom * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** 远山：两圈真正起伏的山体，按受光面着色，再随距离融进天边。光照实时算，颜色与雾色跟着天气走 */
const MOUNTAIN_VERT = /* glsl */ `
  attribute float haze; attribute vec3 color; varying vec3 vCol; varying vec3 vNor; varying vec3 vDir; varying float vHaze;
  void main() { vCol = color; vNor = normal; vHaze = haze; vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const MOUNTAIN_FRAG = /* glsl */ `
  uniform vec3 airSun, airBeam, airSky, airWarm, airCool, uFog, uFar, uAir; uniform vec4 airT; uniform float uDense; varying vec3 vCol; varying vec3 vNor; varying vec3 vDir; varying float vHaze;
  void main() {
    float sun = max(0.0, dot(normalize(vNor), airSun));
    vec3 c = vCol * (vec3(0.42, 0.46, 0.62) * airSky + sun * vec3(1.75, 1.75, 1.2) * airBeam + airT.y * 0.5);
    float side = dot(normalize(vDir.xz), normalize(airSun.xz + 1e-4));
    vec3 f = mix(uFar, uFog, smoothstep(-0.6, 0.95, side) * 0.7);
    // 起雾下雨时，远山不能比近处的山头更清楚：按和近景同一条雾公式算一遍，取浓的
    vec3 to = vDir - cameraPosition;
    float fk = length(to) * uDense * mix(1.0, 0.5, smoothstep(20.0, 190.0, vDir.y));
    float thick = 1.0 - exp(-fk * fk);
    vec3 fv = normalize(to);
    vec3 near = mix(uAir, uAir * airWarm, pow(max(dot(fv, airSun), 0.0), 4.0));
    near = mix(near, uAir * airCool, smoothstep(0.25, -0.75, dot(normalize(fv.xz + 1e-4), normalize(airSun.xz + 1e-4))));
    c = mix(c, mix(f, near * (1.0 + airT.y * 1.6), smoothstep(0.55, 0.95, thick)), max(vHaze, thick));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
function farMountains() {
  const group = new Group();
  const mat = new ShaderMaterial({ side: 2, fog: false, vertexShader: MOUNTAIN_VERT, fragmentShader: MOUNTAIN_FRAG, uniforms: { ...airUniforms(), uFog: { value: new Color() }, uFar: { value: new Color() }, uAir: { value: new Color() }, uDense: { value: 0 } } });
  for (const [r0, r1, h0, h1, seed, na, nr, haze] of [[1240, 2050, 30, 290, 3, 520, 26, 0.34], [2100, 3300, 160, 640, 9, 220, 12, 0.7]] as const) {
    const pos: number[] = [];
    const col: number[] = [];
    const nor: number[] = [];
    const far: number[] = [];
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
    const forest = new Color(0x3f5e35); const dry = new Color(0x7a8048); const rock = new Color(0x8b7f70);
    const c = new Color();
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
      const n = noise2(ca * r / 60 + 40, sa * r / 60 + 40);
      c.copy(forest).lerp(dry, smoothstep(0.35, 0.8, n) * 0.4).lerp(rock, smoothstep(0.75, 1.15, Math.hypot(da, dr)) * 0.75);
      // 林子深浅不一
      c.multiplyScalar(0.78 + 0.44 * noise2(ca * r / 19 + 9, sa * r / 19 + 9));
      nor.push(nx / l, 1 / l, nz / l);
      far.push(haze + 0.24 * smoothstep(120, -20, y));
      pos.push(ca * r, y, sa * r);
      col.push(c.r, c.g, c.b);
      if (i < na && j < nr) { const b = i * (nr + 1) + j; idx.push(b, b + 1, b + nr + 1, b + 1, b + nr + 2, b + nr + 1); }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    g.setAttribute('haze', new BufferAttribute(new Float32Array(far), 1));
    g.setIndex(idx);
    const m = new Mesh(g, mat);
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
  const floor = new MeshBasicMaterial({ side: 2 });
  group.add(new Mesh(g, floor));
  return { group, mat, floor };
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
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 1.0 - airT.w * 0.9 * (1.0 - foam) * (1.0 - shallow * 0.5);')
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

/** 天色变多少才重拍环境反射；重拍会顿一下，手机上少拍几次 */
const SKY_STEP = PHONE ? 0.25 : 0.07;
const BASE = new Mood();
const _c = new Color();
const COOL = new Color(0x9db4c8);
const lum = (c: Color) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722;

export class Environment {
  readonly sun = new SunLight(0xffd9a8, 4.3);
  readonly hemi = new HemisphereLight(0xd2dbe2, 0xa08a66, 1.15);
  private readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  private readonly water: { value: number };
  private readonly far: ReturnType<typeof farMountains>;
  private readonly fog = new FogExp2(0xc4c1b7, 0.00072);
  // 环境反射：天色变了就重拍一张
  private readonly pmrem: PMREMGenerator;
  private readonly studio = new Scene();
  private readonly studioFloor = new MeshBasicMaterial({ side: BackSide });
  private shot: WebGLRenderTarget | null = null;
  private readonly seen = { hour: -99, gloom: -9, fog: -9, at: -99 };

  constructor(readonly scene: Scene, renderer: WebGLRenderer, private readonly climate: Climate) {
    this.sky = new Mesh(new SphereGeometry(1, 48, 24), skyMaterial());
    this.sky.frustumCulled = false;
    // 手机上天空最后画：被楼和山挡住的地方就不用算云了
    this.sky.renderOrder = PHONE ? 40 : -10;
    this.studio.add(new Mesh(new SphereGeometry(50, 48, 24), this.sky.material), new Mesh(new SphereGeometry(40, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), this.studioFloor));
    this.pmrem = new PMREMGenerator(renderer);
    scene.environmentIntensity = 0.7;

    this.far = farMountains();
    if (PHONE) this.far.group.traverse((o) => { if ((o as Mesh).isMesh) o.renderOrder = 30; });
    scene.add(this.sky, this.far.group);
    scene.fog = this.fog;

    this.sun.castShadow = true;
    this.sun.shadow.camera.layers.enable(SHADE_LAYER);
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
    this.light(0);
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
  /** 直射光现在有多强（相对画面基准） */
  get daylight() { return this.sun.intensity / 4.3; }

  update(camera: Vector3, time: number, mirror: boolean) {
    this.sky.position.copy(camera);
    this.water.value = time;
    AIR.t.x = time % 3600;
    AIR.t.w = mirror ? 1 : 0;
    this.light(time);
  }
  private readonly aim = new Vector3();
  private light(time: number) {
    const { climate: k, scene } = this;
    const m = k.mood;
    const flash = k.flash ** 2;
    // 光向按小步走，影子不会每帧都在爬
    if (this.aim.distanceToSquared(m.dir) > 0.0045 ** 2) this.aim.copy(m.dir);
    this.sun.position.copy(this.aim);
    this.sun.color.copy(m.c.sun);
    this.sun.intensity = m.sunK;
    this.hemi.color.copy(m.c.sky).lerp(_c.setRGB(0.72, 0.8, 1), flash * 0.7);
    this.hemi.groundColor.copy(m.c.gnd);
    this.hemi.intensity = m.hemi + flash * 2.6;
    this.fog.color.copy(m.c.fog);
    this.fog.density = PHONE ? Math.max(m.dense, VIEW.fog) : m.dense;

    // 共用参数
    const set = (o: { x: number; y: number; z: number }, x: number, y: number, z: number) => { o.x = x; o.y = y; o.z = z; };
    set(AIR.sun, this.aim.x, this.aim.y, this.aim.z);
    const b0 = BASE.c;
    const q = m.sunK / BASE.sunK; const e = m.hemi / BASE.hemi;
    set(AIR.beam, (m.c.sun.r / b0.sun.r) * q, (m.c.sun.g / b0.sun.g) * q, (m.c.sun.b / b0.sun.b) * q);
    set(AIR.sky, (m.c.sky.r / b0.sky.r) * e, (m.c.sky.g / b0.sky.g) * e, (m.c.sky.b / b0.sky.b) * e);
    const lit = (1 - m.gloom) * (1 - 0.72 * m.night);
    set(AIR.warm, 1 + 0.32 * lit, 1 + 0.08 * lit, 1 - 0.2 * lit);
    set(AIR.cool, 1 - 0.22 * lit, 1 - 0.1 * lit, 1 + 0.14 * lit);
    AIR.k.x = k.wet; AIR.k.y = k.rain; AIR.k.z = m.night;
    AIR.t.y = flash; AIR.t.z = m.lamps;

    const u = this.sky.material.uniforms;
    u.uTime.value = time;
    u.uSun.value.copy(m.solar); u.uMoon.value.copy(m.lunar);
    u.uHorizon.value.copy(m.c.hor); u.uMid.value.copy(m.c.mid); u.uZenith.value.copy(m.c.zen); u.uFog.value.copy(m.c.fog);
    // 日晕颜色随太阳高低变
    u.uTint.value.copy(m.c.sun).multiplyScalar(1 / Math.max(0.2, lum(m.c.sun)));
    u.uCloud.value = m.cloud; u.uGloom.value = m.gloom; u.uDay.value = 1 - m.night; u.uStars.value = m.stars; u.uFlash.value = flash;
    u.uBolt.value.set(k.bolt.yaw, k.bolt.age, k.bolt.seed);

    const far = this.far.mat.uniforms;
    far.uFog.value.copy(m.c.hor).lerp(m.c.fog, 0.35 + 0.65 * m.gloom);
    far.uFar.value.copy(COOL).lerp(m.c.fog, m.gloom).multiplyScalar(lum(m.c.fog) / 0.53 * (1 - 0.2 * m.night));
    far.uAir.value.copy(m.c.fog); far.uDense.value = m.dense;
    this.far.floor.color.setRGB(0.114 * AIR.sky.x, 0.195 * AIR.sky.y, 0.072 * AIR.sky.z).lerp(m.c.fog, 0.2);

    // 环境反射
    const s = this.seen;
    if (Math.abs(((k.hour - s.hour + 36) % 24) - 12) > (PHONE ? 0.7 : 0.14) || Math.abs(k.gloom - s.gloom) > SKY_STEP || Math.abs(k.fog - s.fog) > SKY_STEP) {
      if (time - s.at < 2.5 && time > s.at && Math.abs(k.hour - s.hour) < 0.5) return;
      s.hour = k.hour; s.gloom = k.gloom; s.fog = k.fog; s.at = time;
      u.uDisc.value = 0; u.uFlash.value = 0;
      this.studioFloor.color.copy(m.c.gnd).multiplyScalar(0.66 * e);
      const old = this.shot;
      this.shot = this.pmrem.fromScene(this.studio, 0.02, 0.1, 100, { size: 128 });
      scene.environment = this.shot.texture;
      old?.dispose();
      u.uDisc.value = 1; u.uFlash.value = flash;
    }
  }
}
