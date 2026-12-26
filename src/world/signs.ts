import { CanvasTexture, SRGBColorSpace } from 'three';

const FONT = '"Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';
/** 码头与喷漆店的招牌。每格：左、下、右、上（贴图坐标） */
export type SignId = 'north' | 'west' | 'south' | 'east' | 'farm' | 'spray' | 'colors' | 'door' | 'price';
const CELL: Record<SignId, readonly [number, number, number, number]> = {
  north: [0, 0.875, 0.5, 1], west: [0.5, 0.875, 1, 1], south: [0, 0.75, 0.5, 0.875], east: [0.5, 0.75, 1, 0.875], farm: [0, 0.625, 0.5, 0.75], price: [0.5, 0.625, 1, 0.75],
  spray: [0, 0.375, 1, 0.625], colors: [0, 0.25, 1, 0.375], door: [0, 0, 1, 0.25],
};
const PIERS: [SignId, string][] = [['north', 'NORTH PIER'], ['west', 'RIVERSIDE MARINA'], ['south', 'OLD TOWN PIER'], ['east', 'EASTSIDE PIER'], ['farm', 'HARVEST PIER']];
/** 四个角的贴图坐标，次序与 Geo.quad 的 a b c d 一致（左下、右下、右上、左上） */
export const signUv = (id: SignId, flip = false) => { const [a, b, c, d] = CELL[id]; const e = 0.002; return flip ? [c - e, b + e, a + e, b + e, a + e, d - e, c - e, d - e] : [a + e, b + e, c - e, b + e, c - e, d - e, a + e, d - e]; };
export const RAINBOW = ['#d4342a', '#f08a1c', '#f3c81f', '#2f9e5b', '#1f7fc4', '#6b4fb0'];

export function signTexture() {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 1024;
  const g = c.getContext('2d')!;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const cell = (id: SignId) => { const [a, b, e, d] = CELL[id]; return [a * 1024, (1 - d) * 1024, (e - a) * 1024, (d - b) * 1024] as const; };
  for (const [id, text] of PIERS) {
    const [x, y, w, h] = cell(id);
    g.fillStyle = '#17405a'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#eef0ea'; g.lineWidth = 6; g.strokeRect(x + 11, y + 11, w - 22, h - 22);
    // 船锚
    const ax = x + 58; const ay = y + h / 2;
    g.strokeStyle = '#f3c81f'; g.lineWidth = 7; g.lineCap = 'round';
    g.beginPath(); g.arc(ax, ay - 27, 7, 0, 7); g.moveTo(ax, ay - 19); g.lineTo(ax, ay + 29); g.moveTo(ax - 14, ay - 9); g.lineTo(ax + 14, ay - 9); g.stroke();
    g.beginPath(); g.arc(ax, ay + 3, 26, Math.PI * 0.1, Math.PI * 0.9); g.stroke();
    g.fillStyle = '#f6f5ef'; g.font = `700 66px ${FONT}`; g.fillText(text, x + 292, y + h / 2 + 4, 392);
  }
  {
    const [x, y, w, h] = cell('price');
    g.fillStyle = '#f3c81f'; g.fillRect(x, y, w, h);
    g.fillStyle = '#15181b'; g.font = `700 78px ${FONT}`; g.fillText('NEW COLOR $300', x + w / 2, y + h / 2 + 4, w - 40);
  }
  {
    // 店招：深色底，字后面喷过六道颜色
    const [x, y, w, h] = cell('spray');
    g.fillStyle = '#15181b'; g.fillRect(x, y, w, h);
    RAINBOW.forEach((p, i) => {
      const cx = x + 90 + i * 169; const cy = y + h * (0.42 + 0.16 * Math.sin(i * 2.1));
      const r = g.createRadialGradient(cx, cy, 6, cx, cy, 150);
      r.addColorStop(0, p); r.addColorStop(0.55, `${p}aa`); r.addColorStop(1, `${p}00`);
      g.fillStyle = r; g.fillRect(x, y, w, h);
      g.fillStyle = p; g.fillRect(cx - 22, cy, 6, 60 + ((i * 47) % 58)); g.fillRect(cx + 26, cy, 5, 40 + ((i * 83) % 70));
    });
    g.lineJoin = 'round';
    g.font = `700 206px ${FONT}`; g.lineWidth = 26; g.strokeStyle = '#15181b'; g.strokeText('SPRAY SHOP', x + w / 2, y + h / 2 + 10, w - 70);
    g.fillStyle = '#ffffff'; g.fillText('SPRAY SHOP', x + w / 2, y + h / 2 + 10, w - 70);
  }
  {
    const [x, y, w, h] = cell('colors');
    RAINBOW.forEach((p, i) => { g.fillStyle = p; g.beginPath(); const s = w / 6; g.moveTo(x + i * s, y); g.lineTo(x + (i + 1) * s + 40, y); g.lineTo(x + (i + 1) * s, y + h); g.lineTo(x + i * s - 40, y + h); g.fill(); });
  }
  {
    // 卷帘门：一条条横纹
    const [x, y, w, h] = cell('door');
    for (let i = 0; i < 16; i++) { const r = g.createLinearGradient(0, y + (i * h) / 16, 0, y + ((i + 1) * h) / 16); r.addColorStop(0, '#d5d8d6'); r.addColorStop(0.7, '#a9adab'); r.addColorStop(1, '#6d7170'); g.fillStyle = r; g.fillRect(x, y + (i * h) / 16, w, h / 16); }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
