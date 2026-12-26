import { ShaderChunk, Vector3 } from 'three';

/** 傍晚的暖光：太阳在西南方，高度约 27 度 */
export const SUN_DIR = new Vector3(-0.62, 0.5, 0.58).normalize();
const S = SUN_DIR;

/**
 * 带方向的雾：朝太阳方向泛金，背光方向偏冷，越高越稀。
 * 直接改 three 的雾片段，所有材质一起生效；必须在材质编译前执行。
 */
ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogDir;
#endif`;
ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDir = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogDir;
#endif`;
ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  {
    float fd = length(vFogDir);
    vec3 fv = vFogDir / max(fd, 1e-3);
    float fh = cameraPosition.y + vFogDir.y;
    float fk = fd * fogDensity * mix(1.0, 0.5, smoothstep(20.0, 190.0, fh));
    float fs = max(dot(fv, vec3(${S.x.toFixed(4)}, ${S.y.toFixed(4)}, ${S.z.toFixed(4)})), 0.0);
    vec3 fc = mix(fogColor, fogColor * vec3(1.32, 1.08, 0.8), pow(fs, 4.0));
    fc = mix(fc, fogColor * vec3(0.78, 0.9, 1.14), smoothstep(0.25, -0.75, dot(normalize(fv.xz + 1e-4), normalize(vec2(${S.x.toFixed(4)}, ${S.z.toFixed(4)})))));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, 1.0 - exp(-fk * fk));
  }
#endif`;
