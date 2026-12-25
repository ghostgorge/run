import type { GunShape } from '../foot/figure';

export type WeaponId = 'pistol' | 'smg' | 'shotgun';
export interface Weapon {
  id: WeaponId;
  name: string;
  shape: GunShape;
  damage: number;
  /** 每分钟射速 */
  rate: number;
  auto: boolean;
  /** 一次打出的弹丸数 */
  pellets: number;
  /** 站定举枪时的散布（弧度） */
  spread: number;
  /** 连射时每发增加的散布 */
  bloom: number;
  mag: number;
  /** 备弹上限 */
  max: number;
  reload: number;
  range: number;
  /** 镜头后坐 */
  recoil: number;
  /** 传得多远会惊动人 */
  loud: number;
  sound: { crack: number; body: number; tail: number };
}
export const WEAPONS: Record<WeaponId, Weapon> = {
  pistol: { id: 'pistol', name: '手枪', shape: 'pistol', damage: 34, rate: 400, auto: false, pellets: 1, spread: 0.006, bloom: 0.014, mag: 15, max: 120, reload: 1.25, range: 110, recoil: 0.014, loud: 95, sound: { crack: 2600, body: 190, tail: 0.24 } },
  smg: { id: 'smg', name: '冲锋枪', shape: 'smg', damage: 22, rate: 760, auto: true, pellets: 1, spread: 0.012, bloom: 0.0085, mag: 32, max: 224, reload: 1.7, range: 95, recoil: 0.0085, loud: 95, sound: { crack: 2100, body: 230, tail: 0.16 } },
  shotgun: { id: 'shotgun', name: '霰弹枪', shape: 'shotgun', damage: 15, rate: 76, auto: false, pellets: 9, spread: 0.034, bloom: 0.02, mag: 6, max: 42, reload: 2.1, range: 45, recoil: 0.042, loud: 115, sound: { crack: 1300, body: 120, tail: 0.42 } },
};
export const ORDER: WeaponId[] = ['pistol', 'smg', 'shotgun'];

/** 玩家身上的枪和子弹 */
export class Arsenal {
  readonly ammo = new Map<WeaponId, { mag: number; spare: number }>();
  current: WeaponId = 'pistol';
  /** 换弹剩余时间 */
  reloading = 0;
  private cool = 0;
  /** 连射累积的散布 */
  bloom = 0;
  private released = true;

  constructor() { this.reset(); }
  reset() {
    this.ammo.clear();
    this.ammo.set('pistol', { mag: WEAPONS.pistol.mag, spare: 60 });
    this.current = 'pistol';
    this.reloading = this.cool = this.bloom = 0;
  }
  get weapon() { return WEAPONS[this.current]; }
  get mag() { return this.ammo.get(this.current)!.mag; }
  get spare() { return this.ammo.get(this.current)!.spare; }
  has(id: WeaponId) { return this.ammo.has(id); }
  /** 捡到武器或弹药，返回是否有用 */
  give(id: WeaponId, rounds: number) {
    const w = WEAPONS[id];
    const a = this.ammo.get(id);
    if (!a) { this.ammo.set(id, { mag: Math.min(w.mag, rounds), spare: Math.max(0, rounds - w.mag) }); return true; }
    if (a.spare >= w.max) return false;
    a.spare = Math.min(w.max, a.spare + rounds);
    return true;
  }
  select(id: WeaponId) {
    if (!this.has(id) || id === this.current) return false;
    this.current = id;
    this.reloading = this.bloom = 0;
    this.cool = 0.28;
    return true;
  }
  /** 滚轮或按键切到下一把 */
  next(step: 1 | -1) {
    const own = ORDER.filter((k) => this.has(k));
    return this.select(own[(own.indexOf(this.current) + step + own.length) % own.length]);
  }
  reload() {
    const a = this.ammo.get(this.current)!;
    if (this.reloading > 0 || a.mag >= this.weapon.mag || a.spare <= 0) return false;
    this.reloading = this.weapon.reload;
    return true;
  }
  /** 每步推进；trigger 为扣住扳机。返回 'fire' 表示这一步要打出子弹 */
  step(dt: number, trigger: boolean): 'fire' | 'empty' | 'loaded' | null {
    this.cool = Math.max(0, this.cool - dt);
    this.bloom = Math.max(0, this.bloom - dt * 0.09);
    const w = this.weapon;
    const a = this.ammo.get(this.current)!;
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading > 0) return null;
      this.reloading = 0;
      const n = Math.min(w.mag - a.mag, a.spare);
      a.mag += n;
      a.spare -= n;
      return 'loaded';
    }
    const pulled = trigger && (w.auto || this.released);
    this.released = !trigger;
    if (!pulled || this.cool > 0) { if (pulled && !w.auto) this.released = this.cool > 0.12 ? this.released : true; return null; }
    if (a.mag <= 0) { this.cool = 0.25; return 'empty'; }
    a.mag--;
    this.cool = 60 / w.rate;
    this.bloom = Math.min(0.07, this.bloom + w.bloom);
    return 'fire';
  }
}
