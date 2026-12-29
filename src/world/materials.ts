import { PHONE } from '../core/device';
import { CanvasTexture, Color, type MeshStandardMaterial, type Texture } from 'three';
import { canvas, texture } from './textures';
import { fbm, makeRng } from '../core/math';
import { AIR_PARS } from './air';

/** 给现成材质加细节：法线贴图、世界坐标的微表面、窗户里能看见的房间 */

/** 由灰度高度画布算出法线贴图 */
export function normalFrom(src: HTMLCanvasElement, strength: number, wrap = true): CanvasTexture {
  const w = src.width; const h = src.height;
  const px = src.getContext('2d')!.getImageData(0, 0, w, h).data;
  const [c, ctx] = canvas(w, h);
  const out = ctx.createImageData(w, h);
  const at = (x: number, y: number) => px[(((y + h) % h) * w + ((x + w) % w)) * 4];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const nx = (at(x - 1, y) - at(x + 1, y)) * strength / 255;
    const ny = (at(x, y + 1) - at(x, y - 1)) * strength / 255;
    const l = Math.hypot(nx, ny, 1);
    const k = (y * w + x) * 4;
    out.data[k] = (nx / l) * 127 + 128; out.data[k + 1] = (ny / l) * 127 + 128; out.data[k + 2] = (1 / l) * 127 + 128; out.data[k + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return texture(c, { srgb: false, repeat: wrap });
}

let grit: Texture | null = null;
/** rg：微小起伏的法线；b：大块的深浅斑驳；a：颗粒 */
function gritTexture() {
  if (grit) return grit;
  const n = 256;
  const r = makeRng(5);
  const h = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) h[i] = r();
  const at = (a: Float32Array, x: number, y: number) => a[((y + n) % n) * n + ((x + n) % n)];
  const s = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) s[y * n + x] = (at(h, x, y) * 2 + at(h, x + 1, y) + at(h, x - 1, y) + at(h, x, y + 1) + at(h, x, y - 1)) / 6;
  const [c, ctx] = canvas(n, n);
  const out = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const k = (y * n + x) * 4;
    // 斑驳要能首尾相接：四个角混合
    const u = x / n; const v = y / n;
    const f = (a: number, b: number) => fbm(a * 5 + 3, b * 5 + 8, 4);
    const m = f(u, v) * (1 - u) * (1 - v) + f(u + 1 - 1 + 1, v) * u * (1 - v) + f(u, v + 1) * (1 - u) * v + f(u + 1, v + 1) * u * v;
    out.data[k] = (at(s, x + 1, y) - at(s, x - 1, y)) * 220 + 128;
    out.data[k + 1] = (at(s, x, y + 1) - at(s, x, y - 1)) * 220 + 128;
    out.data[k + 2] = m * 255;
    out.data[k + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  grit = texture(c, { srgb: false, aniso: 4 });
  return grit;
}

type Shader = Parameters<MeshStandardMaterial['onBeforeCompile']>[0];
/** 叠加一段着色器改写，保留已有的 */
function patch(m: MeshStandardMaterial, fn: (s: Shader) => void, key: string) {
  const old = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => { old.call(m, s, r); fn(s); };
  const k0 = m.customProgramCacheKey();
  m.customProgramCacheKey = () => k0 + key;
}
/** 由观察方向还原世界坐标与世界法线，片元里直接可用 */
const WORLD = /* glsl */ `
  vec3 wView = (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
  vec3 wPos = cameraPosition + wView;`;

/** 表面颗粒：近看有砂粒感和起伏，远看有深浅斑驳。gloss 为车轮磨亮的程度。手机上只留斑驳，省掉起伏和涟漪 */
export function weather(m: MeshStandardMaterial, o: { scale?: number; bump?: number; blotch?: number; gloss?: number; /** 积水有多少，0 为只变深不反光 */ pool?: number } = {}) {
  const { scale = 1.4, bump = 0.5, blotch = 0.3, gloss = 0, pool = 0 } = o;
  patch(m, (s) => {
    s.uniforms.uGrit = { value: gritTexture() };
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        ${AIR_PARS}
        uniform sampler2D uGrit;
        vec3 gritN; float wetK = 0.0, poolK = 0.0, rippleK = 0.0; vec2 poolP;
        vec2 rh2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
        // 雨点打出的一圈圈涟漪
        vec2 ripple(vec2 p, float t) {
          vec2 i = floor(p), f = fract(p) - 0.5, h = rh2(i);
          float k = fract(t + h.x);
          vec2 q = f - (rh2(i + floor(t + h.x) * 7.7) - 0.5) * 0.45;
          float d = length(q), w = d - k * 0.42;
          return q / max(d, 1e-3) * sin(w * 46.0) * smoothstep(0.09, 0.0, abs(w)) * (1.0 - k);
        }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          ${WORLD}
          vec3 an = abs(normalize((vec4(vNormal, 0.0) * viewMatrix).xyz));
          vec2 gp = an.y > 0.6 ? wPos.xz : an.x > an.z ? wPos.zy : wPos.xy;
          ${PHONE ? '' : `vec4 g1 = texture2D(uGrit, gp / ${scale.toFixed(2)});`}
          vec4 g2 = texture2D(uGrit, gp / ${(scale * 9).toFixed(2)});
          ${PHONE ? `vec4 g1 = g2; vec4 g3 = g2;
          gritN = vec3(0.0);
          diffuseColor.rgb *= 1.0 + (g2.z - 0.5) * ${(blotch * 1.7).toFixed(2)};` : `vec4 g3 = texture2D(uGrit, gp / 61.0);
          float nearK = 1.0 / (1.0 + length(vViewPosition) * 0.07);
          gritN = vec3((g1.xy - 0.5) * ${(bump * 2).toFixed(2)} * nearK + (g2.xy - 0.5) * ${(bump * 0.7).toFixed(2)} * nearK, 0.0);
          diffuseColor.rgb *= 1.0 + ((g2.z - 0.5) * 0.9 + (g3.z - 0.5) * 1.3) * ${blotch.toFixed(2)} + (g1.x - 0.5) * 0.5 * nearK;`}
          if (airK.x > 0.01) {
            wetK = airK.x * mix(0.4, 1.0, smoothstep(0.2, 0.9, an.y));
            ${pool > 0 ? `
            // 低洼处积水：斑驳贴图当作高低，湿得越久水面越大
            float low = g3.z * 0.62 + g2.z * 0.38 + (g1.z - 0.5) * 0.05;
            float th = mix(0.2, 0.505, airK.x * ${pool.toFixed(2)});
            poolK = smoothstep(th + 0.035, th - 0.03, low) * smoothstep(0.985, 0.999, an.y) * airK.x;
            poolP = wPos.xz;
            rippleK = airK.y * poolK * smoothstep(38.0, 12.0, length(vViewPosition));` : ''}
            diffuseColor.rgb *= mix(1.0, ${pool > 0 ? '0.6' : '0.74'}, wetK) * mix(1.0, 0.7, poolK);
            gritN *= 1.0 - 0.45 * wetK - 0.5 * poolK;
          }
        }`)
      .replace('#include <roughnessmap_fragment>', /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor - ${gloss.toFixed(2)} * (1.0 - clamp(diffuseColor.g * 3.4, 0.0, 1.0)), 0.05, 1.0);
        // 玻璃这类光滑面不该坑坑洼洼
        gritN *= smoothstep(0.1, 0.45, roughnessFactor);
        roughnessFactor = mix(mix(roughnessFactor, ${pool > 0 ? '0.3' : '0.62'}, wetK), 0.035, poolK);`)
      .replace('#include <normal_fragment_maps>', PHONE ? '#include <normal_fragment_maps>' : /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 ax = abs(normal.y) < 0.99 ? normalize(cross(vec3(0.0, 1.0, 0.0), normal)) : vec3(1.0, 0.0, 0.0);
          normal = normalize(normal + ax * gritN.x + cross(normal, ax) * gritN.y);
          if (rippleK > 0.02) {
            vec2 r = (ripple(poolP * 2.1, airT.x * 1.3) + ripple(poolP * 3.4 + 5.3, airT.x * 1.7 + 0.4)) * rippleK * 0.34;
            normal = normalize(normal + (viewMatrix * vec4(r.x, 0.0, r.y, 0.0)).xyz);
          }
        }`);
    // 透明通道记下这里有多像镜子，后期据此补上屏幕里的倒影
    if (pool > 0) s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a = 1.0 - airT.w * clamp(wetK * 0.42 + poolK * 0.55, 0.0, 0.97);');
  }, `weather${scale}${bump}${blotch}${gloss}${pool}`);
  return m;
}

/** 颜色大于 1 的顶点是灯：夜里自己发光，白天和普通塑料一样 */
export function lit(m: MeshStandardMaterial, day = 0, each = false) {
  patch(m, (s) => {
    // each：每个实例各自开关（aOn）
    if (each) s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float aOn;\nvarying float vOn;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOn = aOn;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${AIR_PARS}\nvec3 lampC = vec3(0.0);${each ? '\nvarying float vOn;' : ''}`)
      .replace('#include <color_fragment>', `lampC = max(vColor.rgb - 1.0, 0.0);\n#include <color_fragment>\ndiffuseColor.rgb = min(diffuseColor.rgb, 1.0);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += lampC * max(airT.z, ${day.toFixed(2)})${each ? ' * vOn' : ''};`);
  }, `lit${day}${each}`);
  return m;
}

/**
 * 窗里的房间：沿视线求与“盒子房间”的交点，走动时能看出纵深。
 * 粗糙度贴图的红色通道标出哪里是玻璃。
 */
export function rooms(m: MeshStandardMaterial, kind: 'flat' | 'shop' | 'tower') {
  const shop = kind === 'shop';
  patch(m, (s) => {
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        ${AIR_PARS}
        float rh(vec2 p) { p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }`)
      .replace('#include <emissivemap_fragment>', /* glsl */ `
        vec3 glowTex = texture2D(emissiveMap, vEmissiveMapUv).rgb;
        float pane = texture2D(roughnessMap, vRoughnessMapUv).r;
        float glassK = 0.0;
        if (pane > 0.5) {
          ${WORLD}
          vec3 wn = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
          vec3 vd = normalize(wView);
          vec3 tg = normalize(cross(vec3(0.0, 1.0, 0.0), wn));
          vec3 rd = vec3(dot(vd, tg), vd.y, max(-dot(vd, wn), 0.02));
          vec2 cells = ${shop ? 'vec2(8.0, 2.0)' : 'vec2(8.0, 8.0)'};
          vec2 cuv = vMapUv * cells;
          ${kind === 'tower' ? 'cuv.x *= 0.5;' : ''}
          vec2 id = floor(cuv) + floor(wPos.xz / 37.0) * 3.1;
          vec2 f = fract(cuv);
          vec3 size = ${shop ? 'vec3(4.0, 4.0, 5.2)' : kind === 'tower' ? 'vec3(6.4, 3.3, 6.0)' : 'vec3(3.2, 3.3, 3.8)'};
          vec3 ro = vec3(f * size.xy, 0.0);
          vec3 far = vec3(rd.x > 0.0 ? size.x : 0.0, rd.y > 0.0 ? size.y : 0.0, size.z);
          vec3 tt = (far - ro) / (rd + vec3(1e-5));
          float th = min(tt.x, min(tt.y, tt.z));
          vec3 hp = ro + rd * th;
          float h1 = rh(id), h2 = rh(id + 7.3), h3 = rh(id + 19.1);
          float lit = ${shop ? '0.75 + 0.35 * h2' : 'max(step(0.5, max(glowTex.r, glowTex.g)), step(1.0 - airK.z * ' + (kind === 'tower' ? '0.3' : '0.4') + ', rh(id + 31.7)))'};
          vec3 wall = ${shop ? 'mix(vec3(0.42, 0.31, 0.21), vec3(0.38, 0.41, 0.4), h1)' : 'mix(vec3(0.5, 0.44, 0.36), vec3(0.42, 0.46, 0.48), h1) * mix(0.75, 1.15, h3)'};
          vec3 col = wall;
          float depthK = (1.0 - hp.z / size.z * 0.55) * (0.72 + 0.28 * smoothstep(0.0, 0.5, min(hp.x, size.x - hp.x))) * (0.75 + 0.25 * smoothstep(0.0, 0.6, hp.y));
          if (th == tt.y) {
            if (rd.y > 0.0) { col = vec3(0.6, 0.58, 0.54); vec2 lp = abs(fract(hp.xz / vec2(size.x * 0.5, 1.7)) - 0.5); col += lit * vec3(3.4, 2.9, 2.2) * step(lp.x, 0.28) * step(lp.y, 0.09); }
            else { col = mix(vec3(0.3, 0.2, 0.13), vec3(0.32, 0.31, 0.3), h2) * (0.85 + 0.3 * step(0.5, fract(hp.x * 0.8 + step(0.5, fract(hp.z * 0.8)) * 0.5))); }
          } else if (th == tt.z) {
            ${shop ? `
            // 后墙货架：一格格商品
            vec2 sp = hp.xy * vec2(3.4, 2.1);
            vec2 si = floor(sp); vec2 sf = fract(sp);
            float g = rh(si + id * 3.0);
            vec3 goods = mix(vec3(0.42, 0.36, 0.28), 0.36 + 0.3 * cos(6.283 * (g + h1 * 0.4 + vec3(0.0, 0.33, 0.62))), 0.45) * (0.45 + 0.75 * rh(si + 1.9));
            float item = step(0.1, sf.x) * step(sf.x, 0.9) * step(0.08, sf.y) * step(sf.y, 0.45 + 0.4 * rh(si + 3.7));
            col = mix(wall * 0.55, goods, item * step(hp.y, 2.7) * step(0.4, hp.y));
            col = mix(col, wall * 0.35, step(sf.y, 0.08));` : `
            // 后墙：门、挂画、柜子
            float door = step(abs(hp.x - size.x * (0.25 + 0.5 * h2)), 0.45) * step(hp.y, 2.1);
            float art = step(abs(hp.x - size.x * (0.8 - 0.5 * h2)), 0.38) * step(abs(hp.y - 1.75), 0.3);
            col = mix(col, vec3(0.24, 0.16, 0.1), door);
            col = mix(col, 0.35 + 0.35 * cos(6.283 * (h3 + vec3(0.0, 0.3, 0.6))), art);
            col = mix(col, vec3(0.2, 0.15, 0.11), step(hp.y, 0.85) * step(h2, 0.6) * (1.0 - door));`}
          } else col *= 0.82;
          ${shop ? `
          // 店里靠前的一张柜台
          float ct = (2.1 - ro.z) / rd.z;
          vec3 cp = ro + rd * ct;
          if (ct < th && cp.y < 1.05 && cp.y > 0.0 && abs(cp.x - size.x * 0.5) < 1.3) { col = mix(vec3(0.36, 0.2, 0.1), vec3(0.5, 0.48, 0.44), h3) * (0.7 + 0.3 * step(0.95, cp.y)); depthK = 0.85; }` : ''}
          // 白天从外面看，屋里比街上暗
          vec3 warm = mix(vec3(1.0, 0.82, 0.58), vec3(0.92, 0.96, 1.0), step(0.75, h3) * ${shop ? '1.0' : '0.4'});
          col *= mix(vec3(${kind === 'tower' ? '0.05, 0.07, 0.09' : '0.1, 0.105, 0.11'}) * airSky, warm * ${shop ? '0.95' : '0.85'} * (1.0 + airK.z * ${shop ? '0.5' : '0.35'}), lit) * depthK;
          float cosv = clamp(-dot(vd, wn), 0.0, 1.0);
          float fr = 0.04 + 0.96 * pow(1.0 - cosv, 5.0);
          ${kind === 'tower' ? 'col *= mix(0.25, 1.0, lit); fr = max(fr, 0.55);' : ''}
          // 窗帘盖住一部分
          float curtain = ${shop ? '0.0' : 'step(texture2D(roughnessMap, vRoughnessMapUv).r, 0.8)'};
          totalEmissiveRadiance = mix(col, diffuseColor.rgb * (0.12 * airSky + lit * 0.6 * warm), curtain) * (1.0 - fr) * emissive.r;
          // 玻璃本身只有反射：按金属处理，反射率约两成
          ${kind === 'tower' ? 'diffuseColor.rgb *= vec3(0.62, 0.72, 0.82); totalEmissiveRadiance += vec3(0.03, 0.045, 0.058) * airSky * (0.5 - 0.5 * vd.y);' : 'metalnessFactor = 1.0; diffuseColor.rgb = mix(vec3(0.17, 0.21, 0.26), diffuseColor.rgb * 0.5, curtain);'}
          glassK = 1.0;
        } else totalEmissiveRadiance *= ${shop ? 'glowTex' : '0.0'};`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (texture2D(roughnessMap, vRoughnessMapUv).r > 0.5) normal = normalize(mix(nonPerturbedNormal, normal, 0.18));');
  }, `rooms${kind}`);
  m.emissive = new Color(0xffffff);
  return m;
}
