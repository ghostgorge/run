/** 地图上的小图标：白底圆牌，里面是黑色的图形 */
export type PinKind = 'spray' | 'boat';
type G = CanvasRenderingContext2D;

const DRAW: Record<PinKind, (g: G) => void> = {
  // 喷漆罐，边上三点漆雾
  spray: (g) => {
    g.fillRect(-0.3, -0.18, 0.62, 0.82);
    g.beginPath(); g.moveTo(-0.3, -0.22); g.quadraticCurveTo(-0.26, -0.46, -0.08, -0.48); g.lineTo(0.1, -0.48); g.quadraticCurveTo(0.28, -0.46, 0.32, -0.22); g.closePath(); g.fill();
    g.fillRect(-0.11, -0.68, 0.24, 0.17);
    for (const [x, y, r] of [[-0.34, -0.62, 0.075], [-0.56, -0.74, 0.085], [-0.56, -0.5, 0.085]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); }
    const c = g.fillStyle; g.fillStyle = '#e2281c'; g.fillRect(-0.3, 0.06, 0.62, 0.3); g.fillStyle = c;
  },
  // 小船和水纹
  boat: (g) => {
    g.beginPath(); g.moveTo(-0.62, -0.02); g.lineTo(0.7, -0.14); g.quadraticCurveTo(0.52, 0.3, 0.3, 0.34); g.lineTo(-0.5, 0.34); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(-0.24, -0.1); g.lineTo(-0.1, -0.46); g.lineTo(0.12, -0.46); g.lineTo(0.3, -0.15); g.closePath(); g.fill();
    g.lineWidth = 0.1; g.strokeStyle = '#2f7da3'; g.beginPath(); g.moveTo(-0.62, 0.58);
    for (let i = 0; i < 4; i++) g.quadraticCurveTo(-0.62 + (i + 0.5) * 0.31, i % 2 ? 0.7 : 0.46, -0.62 + (i + 1) * 0.31, 0.58);
    g.stroke();
  },
};
export function pin(g: G, kind: PinKind, x: number, y: number, r: number) {
  g.save();
  g.translate(x, y); g.scale(r, r);
  g.fillStyle = '#fff';
  g.beginPath(); g.arc(0, 0, 1, 0, Math.PI * 2); g.fill();
  g.scale(0.86, 0.86); g.fillStyle = '#14181b'; g.strokeStyle = '#14181b'; g.lineJoin = 'round';
  DRAW[kind](g);
  g.restore();
}
