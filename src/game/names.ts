/** 车漆颜色的叫法，用于警用电台 */
export function colorName(hex: number) {
  const r = (hex >> 16) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const s = max ? (max - min) / max : 0;
  if (max < 0.2) return '黑色';
  if (s < 0.16) return max > 0.75 ? '白色' : max > 0.35 ? '灰色' : '黑色';
  const d = max - min;
  const h = (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) * 60;
  if (h < 14 || h > 340) return '红色';
  if (h < 40) return max < 0.65 ? '棕色' : '橙色';
  if (h < 68) return s < 0.35 ? '米色' : '黄色';
  if (h < 165) return '绿色';
  if (h < 195) return '青色';
  return h < 262 ? '蓝色' : '紫色';
}
