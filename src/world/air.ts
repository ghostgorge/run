import { type DataTexture, ShaderChunk, ShaderLib, Vector3 } from 'three';
import { PHONE, VIEW } from '../core/device';
import { WORLD_HALF } from './layout';

/** 画面基准（傍晚暖光）的太阳方向；烘在顶点里的明暗按它来 */
export const BASE_SUN = new Vector3(-0.62, 0.5, 0.58).normalize();

/** 同一次渲染里最多几盏活动的灯：车灯、警灯、枪口火光、探照灯 */
export const LIGHTS = 10;
interface V3 { x: number; y: number; z: number }
interface V4 extends V3 { w: number }
const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });

/**
 * 所有材质共用的“空气”：光向、雾色、雨、夜色、灯光。
 * three 编译材质时会复制参数，但普通对象只复制引用，所以改这里，全场立刻生效。
 */
export const AIR = {
  /** 主光方向（指向光源） */
  sun: v3(BASE_SUN.x, BASE_SUN.y, BASE_SUN.z),
  /** 直射光、环境光相对画面基准的倍率 */
  beam: v3(1, 1, 1),
  sky: v3(1, 1, 1),
  /** 雾：朝光一侧与背光一侧的偏色 */
  warm: v3(1.32, 1.08, 0.8),
  cool: v3(0.78, 0.9, 1.14),
  /** 湿润、雨势、夜色、活动灯的数量 */
  k: { x: 0, y: 0, z: 0, w: 0 } as V4,
  /** 时间、闪电、路灯亮度、是否输出反光遮罩（有后期时） */
  t: { x: 0, y: 0, z: 0, w: 0 } as V4,
  /** 活动的灯，每盏三个 vec4：位置与距离、朝向与外圈、颜色与内圈 */
  lamps: new Float32Array(LIGHTS * 12),
  /** 路灯照亮的地面：颜色与高度、方向 */
  maps: { length: 2 } as { length: number; 0?: DataTexture; 1?: DataTexture },
};
const uniforms = {
  airSun: { value: AIR.sun }, airBeam: { value: AIR.beam }, airSky: { value: AIR.sky }, airWarm: { value: AIR.warm }, airCool: { value: AIR.cool },
  airK: { value: AIR.k }, airT: { value: AIR.t }, airLamp: { value: AIR.lamps }, airMap: { value: AIR.maps },
};
/** 自定义材质要用时，把它展开进 uniforms */
export const airUniforms = () => ({ ...uniforms });
for (const s of Object.values(ShaderLib) as { uniforms: Record<string, { value: unknown }> }[]) for (const [k, u] of Object.entries(uniforms)) s.uniforms[k] = { value: u.value };

/** 着色器里的声明，重复包含也没关系 */
export const AIR_PARS = /* glsl */ `
#ifndef AIR_PARS
#define AIR_PARS
  uniform vec3 airSun, airBeam, airSky, airWarm, airCool;
  uniform vec4 airK, airT;
  uniform vec4 airLamp[${LIGHTS * 3}];
  uniform sampler2D airMap[2];
#endif`;

/** 带方向的雾：朝光一侧偏暖，背光一侧偏冷，越高越稀 */
ShaderChunk.fog_pars_vertex = /* glsl */ `
${AIR_PARS}
#ifdef USE_FOG
  varying vec3 vFogDir;
#endif`;
ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
ShaderChunk.fog_pars_fragment = /* glsl */ `
${AIR_PARS}
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogDir;
#endif`;
/** 手机上雾更浓：晴天给个上限，远处的山坡还留着本色，不会糊成一片；真起雾时照常全白 */
const HAZE = `min(1.0 - exp(-fk * fk), mix(0.76, 1.0, smoothstep(${VIEW.fog.toFixed(4)}, ${(VIEW.fog * 1.5).toFixed(4)}, fogDensity)))`;
ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  {
    float fd = length(vFogDir);
    vec3 fv = vFogDir / max(fd, 1e-3);
    float fh = cameraPosition.y + vFogDir.y;
    float fk = fd * fogDensity * mix(1.0, 0.5, smoothstep(20.0, 190.0, fh));
    float fs = max(dot(fv, airSun), 0.0);
    vec3 fc = mix(fogColor, fogColor * airWarm, pow(fs, 4.0));
    fc = mix(fc, fogColor * airCool, smoothstep(0.25, -0.75, dot(normalize(fv.xz + 1e-4), normalize(airSun.xz + 1e-4))));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fc * (1.0 + airT.y * 1.6), ${PHONE ? HAZE : '1.0 - exp(-fk * fk)'});
  }
#endif`;

/** 路灯与活动的灯：接在内置光照之后、环境光结算之前 */
ShaderChunk.lights_pars_begin = `${AIR_PARS}\n${ShaderChunk.lights_pars_begin}`;
ShaderChunk.lights_fragment_end = /* glsl */ `
#if defined( RE_Direct ) && defined( RE_IndirectDiffuse )
  if (airK.w + airT.z > 0.0) {
    vec3 aw = cameraPosition + (vec4(geometryPosition, 0.0) * viewMatrix).xyz;
    vec3 an = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
    IncidentLight al;
    al.visible = true;
    if (airT.z > 0.0) {
      vec2 auv = aw.xz * ${(1 / (WORLD_HALF * 2)).toFixed(9)} + 0.5;
      vec4 ac = texture2D(airMap[0], auv);
      if (ac.r + ac.g + ac.b > 0.01) {
        vec4 ad = texture2D(airMap[1], auv);
        float ah = aw.y - (ac.a * 160.0 - 20.0);
        float aH = ad.z * 16.0;
        // 只照灯下这一层：桥面上的灯照不到桥底
        float ak = smoothstep(-3.2, -1.0, ah) * (1.0 - smoothstep(aH - 1.5, aH + 5.0, ah));
        vec3 aE = ac.rgb * ac.rgb * (4.0 * airT.z * ak);
        #ifdef INDOOR
          aE *= INDOOR;
        #endif
        al.direction = normalize((viewMatrix * vec4((ad.x - 0.5) * 48.0, max(aH - ah, 0.8), (ad.y - 0.5) * 48.0, 0.0)).xyz);
        al.color = aE;
        RE_Direct( al, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
        irradiance += aE * (0.14 + 0.1 * an.y);
      }
    }
    for (int i = 0; i < ${LIGHTS}; i++) {
      if (float(i) >= airK.w) break;
      vec4 lp = airLamp[i * 3];
      vec4 ld = airLamp[i * 3 + 1];
      vec4 lc = airLamp[i * 3 + 2];
      vec3 v = lp.xyz - aw;
      float q = length(v);
      if (q > lp.w) continue;
      v /= q;
      float w = 1.0 - q / lp.w;
      float a = w * (2.0 - w) / (1.0 + q * q * 0.0051);
      float cut = step(1.5, lc.w), nl = dot(an, v);
      if (ld.w > -1.5) {
        // 光锥；内圈值加 2 表示车灯，近光有一条水平截止线
        a *= smoothstep(ld.w, lc.w - 2.0 * cut, dot(-v, ld.xyz));
        a *= 1.0 - cut * 0.9 * smoothstep(-0.02, 0.09, -v.y - ld.y);
      }
      #ifdef INDOOR
        a *= INDOOR;
      #endif
      if (a < 0.002) continue;
      al.direction = normalize((viewMatrix * vec4(v, 0.0)).xyz);
      al.color = lc.rgb * a;
      RE_Direct( al, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
      // 贴地的光入射角太小，补一点漫射，路面才亮得起来
      irradiance += al.color * mix(smoothstep(-0.1, 0.25, nl) * 0.34, smoothstep(-0.1, 0.1, nl) * max(0.3, 2.9 - 5.0 * nl), cut);
    }
  }
#endif
${ShaderChunk.lights_fragment_end}`;
