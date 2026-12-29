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

/** 在 B 站 Toy 上用的名字；游戏里面仍然叫 RUN */
const TOY_NAME = '全城追我';
/** B 站 Toy 版的网页头：接入官方 SDK（App 里要靠它知道安全区），去掉用不到的图标和标签 */
const toyPage: Plugin = {
  name: 'toy-page',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => ({
      html: html.replace('<title>RUN</title>', `<title>${TOY_NAME}</title>`).replaceAll('content="RUN：', `content="${TOY_NAME}：`).replace(/<link rel="icon"[^>]*>\n/, '').replace(/<meta name="claude:search"[^>]*>\n/, ''),
      tags: [{ tag: 'script', attrs: { src: 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js', defer: true }, injectTo: 'head-prepend' }],
    }),
  },
};

// npm run build        普通网页版，输出到 dist/
// npm run build:toy    B 站 Toy 版：dist-toy/ 把字体和配音并进 css、js，总共只有三个文件；dist-toy-split/ 分开放，开头下载得少
export default defineConfig(({ mode }) => {
  const toy = mode === 'toy' || mode === 'toy-split';
  return {
    // 相对路径：放到任何子目录（GitHub Pages、Electron、Toy）都能直接运行
    base: './',
    define: { __TOY__: JSON.stringify(toy) },
    publicDir: toy ? false : 'public',
    plugins: toy ? [slimFonts, toyPage] : [slimFonts],
    build: { target: 'es2022', outDir: toy ? `dist-${mode}` : 'dist', chunkSizeWarningLimit: 20000, assetsInlineLimit: mode === 'toy' ? 1e9 : 0 },
  };
});
