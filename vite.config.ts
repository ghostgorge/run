import { defineConfig, type Plugin } from 'vite';

/** 字体只保留 woff2，避免产物里多出一倍的旧格式文件 */
const woff2Only: Plugin = {
  name: 'woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/@fontsource.*\.css/.test(id)) return null;
    return code.replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/g, '');
  },
};

export default defineConfig({
  // 相对路径：放到任何子目录（GitHub Pages、Electron）都能直接运行
  base: './',
  plugins: [woff2Only],
  build: { target: 'es2022', chunkSizeWarningLimit: 6000, assetsInlineLimit: 0 },
});
