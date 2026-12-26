import { CanvasTexture, SRGBColorSpace } from 'three';

let cached: CanvasTexture | null = null;
/** 车身上的字：三排两列，自上而下是深字 / 白字 / 出租车 */
export function decalTexture() {
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 384;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 124px "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';
  const put = (s: string, x: number, y: number, color: string) => { g.fillStyle = color; g.fillText(s, x, y, 236); };
  put('POLICE', 128, 68, '#11161b'); put('SWAT', 384, 68, '#16202a');
  put('POLICE', 128, 196, '#ffffff'); put('SWAT', 384, 196, '#ffffff');
  put('TAXI', 128, 324, '#16181a');
  g.fillStyle = '#16181a';
  for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) g.fillRect(256 + i * 16, 288 + j * 16, 16, 16);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  cached = t;
  return t;
}
