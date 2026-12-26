import { type InstancedMesh, type Material, type Mesh, MeshDepthMaterial, type Vector3 } from 'three';
import { BROKEN, type Dents } from './damage';

/** 凹陷变形：给车身任意一点，算出撞坏之后的位置（局部坐标） */
const BODY = /* glsl */ `
  vec3 dentAt(vec3 p, vec4 a, vec4 b, vec3 h) {
    vec3 q = p / h;
    float s1 = a.x * 5.1 + a.z * 3.3 + b.x * 2.7, s2 = a.y * 4.3 + a.w * 6.1 + b.y * 3.9;
    float n1 = sin(p.x * 6.3 + s1) * sin(p.y * 8.7 + s2) * sin(p.z * 5.9 + s1 * 2.0);
    float n2 = sin(p.x * 11.0 + s2 * 2.0 + p.y * 7.0) * sin(p.z * 9.0 - p.y * 5.0 + s1);
    float l = smoothstep(-0.6, 0.6, q.x), low = 1.0 - 0.4 * smoothstep(0.5, 0.95, q.y);
    float fd = mix(a.y, a.x, l), rd = mix(a.w, a.z, l);
    // 车头、车尾往里缩，机盖后备箱拱起来
    float fr = smoothstep(0.52, 1.0, q.z), re = smoothstep(0.55, 1.0, -q.z), deck = smoothstep(0.38, 0.6, q.y);
    p.z -= fd * fr * (0.4 + 0.2 * n1) * low;
    p.y += fd * smoothstep(0.42, 0.68, q.z) * (1.0 - fr * 0.8) * deck * (0.1 + 0.08 * n2) - fd * fr * 0.05;
    p.z += rd * re * (0.36 + 0.18 * n1) * low;
    p.y += rd * smoothstep(0.46, 0.7, -q.z) * (1.0 - re * 0.8) * deck * (0.07 + 0.06 * n2);
    p.x -= q.x * (fd * fr + rd * re) * (0.07 + 0.08 * n2);
    // 侧面凹进去
    float mid = 1.0 - smoothstep(0.35, 0.85, abs(q.z)), band = 1.0 - smoothstep(0.55, 1.0, q.y) * 0.8;
    p.x -= b.x * smoothstep(0.5, 0.95, q.x) * mid * band * (0.16 + 0.09 * n1);
    p.x += b.y * smoothstep(0.5, 0.95, -q.x) * mid * band * (0.16 + 0.09 * n1);
    p.y -= b.z * smoothstep(0.7, 1.0, q.y) * (0.17 + 0.1 * n1) * (1.0 - smoothstep(0.25, 0.8, abs(q.z)));
    return p;
  }
  // 这里伤得多重
  float hurtAt(vec3 p, vec4 a, vec4 b, vec3 h) {
    vec3 q = p / h;
    float l = smoothstep(-0.6, 0.6, q.x);
    float k = mix(a.y, a.x, l) * smoothstep(0.4, 0.9, q.z) + mix(a.w, a.z, l) * smoothstep(0.42, 0.9, -q.z);
    k += (b.x * smoothstep(0.4, 0.9, q.x) + b.y * smoothstep(0.4, 0.9, -q.x)) * (1.0 - smoothstep(0.4, 0.95, abs(q.z)));
    return min(1.0, k + b.z * smoothstep(0.65, 0.95, q.y));
  }`;

/** 从弹着点放射开的裂纹。p 以撞击点为中心，单位米 */
export const CRACK = /* glsl */ `
  float ch(float n) { return fract(sin(n * 91.7) * 43758.5); }
  float crackAt(vec2 p, float k) {
    float r = length(p) + 1e-3, s = (atan(p.y, p.x) / 6.28318 + 0.5) * 15.0, id = floor(s);
    // 从撞击点散开的裂缝，略带弯；相邻两条之间用折线连成蛛网
    float bend = 0.1 * sin(r * 9.0 + id * 4.0), w = fract(s) - 0.5 - bend;
    float px = fwidth(r) * 0.42 + 0.0001;
    float dl = abs(w) / length(vec2(2.387 / r, 0.9));
    float line = smoothstep(px * 1.8, px * 0.5, dl) * step(r, k * (0.35 + 1.1 * ch(id)));
    float s2 = s + 0.5, id2 = floor(s2), rc = r * cos((fract(s2) - 0.5) * 0.419);
    float ring = smoothstep(px * 1.8, px * 0.5, abs(fract(rc * 7.0 + ch(id2 + 7.0)) - 0.5) / 7.0) * step(r, k * (0.12 + 0.42 * ch(id2 + 3.0)));
    return max(line, ring * 0.7);
  }`;

export type DentKind = 'paint' | 'trim' | 'glass' | 'lamp' | 'tail' | 'depth';
interface Shader { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }

/** 让材质随损坏变形。source 为单独一辆车；不给则从实例属性 aDentA/aDentB/aHalf 读取 */
export function dented<T extends Material>(m: T, kind: DentKind, source?: { dents: Dents; half: Vector3 }): T {
  const old = m.onBeforeCompile;
  m.onBeforeCompile = (s: Shader, r) => {
    old.call(m, s as never, r);
    const io = source ? 'uniform vec4 aDentA, aDentB; uniform vec3 aHalf;' : 'attribute vec4 aDentA, aDentB; attribute vec3 aHalf;';
    if (source) Object.assign(s.uniforms, { aDentA: { value: source.dents.corner }, aDentB: { value: source.dents.side }, aHalf: { value: source.half } });
    const vary = kind === 'depth' ? '' : 'varying vec3 vRestP; varying vec4 vHurt;';
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\n${io}\n${vary}\nbool dentOn; vec3 dentP;\n${BODY}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        dentP = position;
        if (dot(aDentA, vec4(1.0)) + dot(aDentB, vec4(1.0)) > 0.001) dentP = dentAt(position, aDentA, aDentB, aHalf);
        transformed = dentP;
        ${kind === 'depth' ? '' : `vRestP = position; vHurt = vec4(hurtAt(position, aDentA, aDentB, aHalf), aDentB.w, aHalf.y, position.z > 0.0 ? (position.x > 0.0 ? aDentA.x : aDentA.y) : (position.x > 0.0 ? aDentA.z : aDentA.w));`}`);
    if (kind !== 'depth') s.vertexShader = s.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        if (dot(aDentA, vec4(1.0)) + dot(aDentB, vec4(1.0)) > 0.001) {
          vec3 n0 = normalize(objectNormal), t1 = normalize(cross(n0, abs(n0.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(n0, t1);
          vec3 c0 = dentAt(position, aDentA, aDentB, aHalf);
          vec3 cn = cross(dentAt(position + t1 * 0.05, aDentA, aDentB, aHalf) - c0, dentAt(position + t2 * 0.05, aDentA, aDentB, aHalf) - c0);
          if (dot(cn, cn) > 1e-12) objectNormal = normalize(cn);
        }`);
    if (kind === 'depth') return;
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vRestP; varying vec4 vHurt;
      float dh(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float dn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(dh(i), dh(i + vec3(1, 0, 0)), f.x), mix(dh(i + vec3(0, 1, 0)), dh(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(dh(i + vec3(0, 0, 1)), dh(i + vec3(1, 0, 1)), f.x), mix(dh(i + vec3(0, 1, 1)), dh(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
      ${kind === 'glass' ? CRACK : ''}`);
    if (kind === 'paint') {
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float rawK = 0.0;
          if (vHurt.x > 0.02) {
            // 掉漆露出底漆和铁皮，边上还有长条刮痕
            float n = dn(vRestP * 5.0) * 0.55 + dn(vRestP * 17.0) * 0.3 + dn(vRestP * 60.0) * 0.15;
            float s = dn(vRestP * vec3(70.0, 80.0, 2.6)), s2 = dn(vRestP * vec3(19.0, 24.0, 2.0));
            float k = vHurt.x * vHurt.x;
            rawK = max(smoothstep(0.9 - k * 0.24, 0.93 - k * 0.24, n + 0.08), smoothstep(0.8 - k * 0.16, 0.86 - k * 0.16, s) * smoothstep(0.5, 0.62, s2) * smoothstep(0.04, 0.3, vHurt.x) * 0.85);
            diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.05), vec3(0.21, 0.205, 0.2), smoothstep(0.45, 0.6, dn(vRestP * 9.0))), rawK * 0.9);
            diffuseColor.rgb *= 1.0 - 0.35 * vHurt.x * smoothstep(0.35, 0.7, n);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.62, max(rawK, vHurt.x * 0.4));');
    } else if (kind === 'glass') {
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          float cr = 0.0, hole = 0.0;
          if (vHurt.y > 0.12) {
            bool across = abs(vRestP.x) < 0.62 && abs(vRestP.z) > 0.25;
            vec2 c = across ? vec2(vRestP.x - 0.24, vRestP.y - vHurt.z * 0.78) : vec2(vRestP.z + 0.15, vRestP.y - vHurt.z * 0.78);
            cr = crackAt(c, vHurt.y * 1.1);
            // 碎得厉害时破出洞来，边缘留着碎碴
            float e = length(c) + (dn(vRestP * 13.0) - 0.5) * 0.34;
            hole = smoothstep(0.02, 0.0, e - (vHurt.y - 0.62) * 1.5) * step(0.62, vHurt.y);
            cr = max(cr * (1.0 - hole), smoothstep(0.035, 0.0, abs(e - (vHurt.y - 0.62) * 1.5)) * step(0.62, vHurt.y));
            diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(0.006), hole), vec3(0.72, 0.78, 0.8), cr * 0.8);
          }`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, max(hole, cr * 0.6));')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - max(hole, cr);');
    } else if (kind === 'lamp') {
      // 碎了的灯不亮，只剩黑洞洞的灯座
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>\nfloat bust = step(${BROKEN}, vHurt.w);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.02 + 0.1 * step(0.72, dn(vRestP * 34.0))), bust);`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - bust;');
    } else if (kind === 'tail') {
      // 尾灯颜色按实例给，既是底色也是发光
      s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * (1.0 - 0.97 * step(${BROKEN}, vHurt.w));\ndiffuseColor.rgb = min(diffuseColor.rgb, 0.3) * 0.5;`);
    } else {
      s.fragmentShader = s.fragmentShader
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 1.0 - step(${BROKEN}, vHurt.w);`);
    }
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}dent${kind}${source ? 'u' : 'i'}`;
  return m;
}
/** 影子也要跟着变形 */
export function dentShadow(mesh: Mesh | InstancedMesh, source?: { dents: Dents; half: Vector3 }) {
  mesh.customDepthMaterial = dented(new MeshDepthMaterial(), 'depth', source);
}
