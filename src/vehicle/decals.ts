import { CanvasTexture, SRGBColorSpace } from 'three';

let cached: CanvasTexture | null = null;
/** 警车侧面和引擎盖上的字 */
export function decalTexture() {
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '900 104px "PingFang SC","Microsoft YaHei","Noto Sans SC","WenQuanYi Zen Hei",sans-serif';
  const put = (s: string, x: number, y: number, color: string) => { g.fillStyle = color; g.fillText(s, x, y, 236); };
  put('警察', 128, 68, '#1746a2'); put('特警', 384, 68, '#ffffff');
  put('警察', 128, 196, '#ffffff'); put('特警', 384, 196, '#16202a');
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  cached = t;
  return t;
}
