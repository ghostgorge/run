import type { VariantId } from '../vehicle/variants';

/** 八人榜：从第八名一路挑战到第一名。名字和涂装都是原创的 */
export interface Boss { id: string; name: string; line: string; car: VariantId; color: number; track: string; /** 车手水平，1 约等于把车开到极限 */ skill: number; /** 赢了送的漆 */ paint: string }
export const EIGHT: Boss[] = [
  { id: 'king', name: '老国王', line: '这座城的每个路口我都记得。你呢？', car: 'hyper', color: 0xc9a227, track: 'crossing', skill: 1.02, paint: '鎏金' },
  { id: 'ice', name: '黑冰', line: '时速二百八，方向盘只用两根手指。', car: 'sport', color: 0x0d1216, track: 'beltway', skill: 1, paint: '黑曜石' },
  { id: 'static', name: '静电', line: '路口就那么宽，看谁先松脚。', car: 'coupe', color: 0x5a3fd6, track: 'midtown', skill: 0.98, paint: '电光紫' },
  { id: 'switchback', name: '回头弯', line: '山上没有直线，也没有第二次机会。', car: 'coupe', color: 0x0f8f7f, track: 'ridge', skill: 0.96, paint: '深松石' },
  { id: 'magpie', name: '喜鹊', line: '我只收两样东西：车钥匙，和你的名次。', car: 'sport', color: 0xf0eee6, track: 'riverside', skill: 0.94, paint: '珍珠白' },
  { id: 'toll', name: '收费员', line: '从我旁边过，是要交钱的。', car: 'muscle', color: 0xd96a1a, track: 'beltway', skill: 0.92, paint: '警示橙' },
  { id: 'haystack', name: '草垛', line: '柏油路是给城里人开的。', car: 'pickup', color: 0x7c8f2a, track: 'greenfield', skill: 0.9, paint: '苔绿' },
  { id: 'night', name: '夜班', line: '下了班才是我的上班时间。', car: 'sedan', color: 0x27496d, track: 'midtown', skill: 0.87, paint: '午夜蓝' },
];
/** 匹配赛里的普通车手，名字按界面语言显示 */
export const CREW = ['拐角', '胶带', '四号泵', '慢炖', '红绿灯', '跳线', '雨刷', '单行道', '半箱油', '后视镜', '小数点', '旧地图', '铁皮', '两点半', '左舵', '纸杯', '火花塞', '安静', '加长版', '第七档', '空挡', '路肩', '短梯', '夜宵'];
export const GRID_CARS: VariantId[] = ['sport', 'hyper', 'coupe', 'coupe', 'muscle', 'hatch', 'hatch', 'sedan', 'suv', 'pickup'];
export const PAINTS = [0xd4241c, 0xf2b807, 0x12324a, 0xe9e7e2, 0x16181b, 0x1d7f6e, 0xc8551b, 0x6b2a86, 0x2f77c8, 0x8a9a3a, 0xb0b6ba, 0x7f1d1d];
