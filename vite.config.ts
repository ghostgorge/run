import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/** 收集源码字符串里出现过的汉字 */
function usedChars(dir: string, out = new Set<number>()) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    if (f.isDirectory()) usedChars(p, out);
    else if (f.name.endsWith('.ts')) {
      for (const m of readFileSync(p, 'utf8').matchAll(/'[^'\n]*'|`[^`]*`/g)) for (const c of m[0]) out.add(c.codePointAt(0)!);
    }
  }
  return out;
}

/** 中文标题字体按字分成了近百个分片：只保留用得到的，并去掉旧的 woff 格式 */
const slimFonts: Plugin = {
  name: 'slim-fonts',
  enforce: 'pre',
  transform(code, id) {
    if (!/@fontsource.*\.css/.test(id)) return null;
    const used = usedChars(join(import.meta.dirname, 'src'));
    return code
      .replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/g, '')
      .replace(/@font-face\s*\{[^}]*\}/g, (face) => {
        const range = /unicode-range:\s*([^;]+);/.exec(face)?.[1];
        if (!range) return face;
        const hit = range.split(',').some((r) => {
          const [a, b = a] = r.trim().slice(2).split('-').map((x) => parseInt(x, 16));
          for (const c of used) if (c >= a && c <= b) return true;
          return false;
        });
        return hit ? face : '';
      });
  },
};

export default defineConfig({
  // 相对路径：放到任何子目录（GitHub Pages、Electron）都能直接运行
  base: './',
  plugins: [slimFonts],
  build: { target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
});
