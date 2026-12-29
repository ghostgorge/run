import { Vector3 } from 'three';
import { t } from '../core/lang';
import { clamp } from '../core/math';
import { STEP_DT } from '../core/physics';
import { keep, money, save } from '../race/store';
import type { VehicleSpec } from '../vehicle/specs';
import type { DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import { SHOP, type Shop, shopPoint } from '../world/sprayShops';
import type { Game } from './Game';

export const SPRAY_PRICE = 300;
/** 每家店都有的漆 */
const STOCK = [0xc8221a, 0xe8731c, 0xf2c21a, 0x2f8f4e, 0x1f7fa8, 0x2348a8, 0x6b3fa0, 0xe9e7e1, 0x8b9196, 0x17191c];
/** 店里能选的颜色：这辆车自带的配色，加上店里的漆；太像的只留一个 */
export function stock(spec: Pick<VehicleSpec, 'colors'>) {
  const out: number[] = [];
  const far = (a: number, b: number) => Math.hypot((a >> 16) - (b >> 16), ((a >> 8) & 255) - ((b >> 8) & 255), (a & 255) - (b & 255));
  for (const c of [...STOCK, ...spec.colors]) if (out.every((q) => far(q, c) > 46)) out.push(c);
  return out.slice(0, 14);
}
/** 停稳在哪家店里 */
export function inShop(shops: readonly Shop[], car: Pick<VehiclePhysics, 'pos' | 'spec'>): Shop | null {
  for (const s of shops) {
    const dx = car.pos.x - s.x; const dz = car.pos.z - s.z;
    if (Math.abs(dx) + Math.abs(dz) > 14 || Math.abs(car.pos.y - s.y) > 1.5) continue;
    const c = Math.cos(s.yaw); const n = Math.sin(s.yaw);
    const a = dx * c - dz * n; const b = dx * n + dz * c;
    // 整辆车都得进门
    if (Math.abs(a) < SHOP.w / 2 && b > -SHOP.d / 2 && b < SHOP.d / 2 - Math.min(car.spec.length * 0.5, 3.4) + 0.35) return s;
  }
  return null;
}

/** 喷漆店：开进去停稳，选个颜色；没人看见的话，警察就认不出这辆车了 */
export class SprayBooth {
  /** 正在选颜色 */
  open: { shop: Shop; colors: number[]; i: number; was: number } | null = null;
  /** 这一趟已经谈过了，开出去再进来才会重新问 */
  private spoken = false;
  private armed = { steer: false, go: false, pay: false };
  private hold = 0;
  private quiet = 0;
  /** 喷好时通知委托 */
  painted: (() => void) | null = null;
  constructor(private readonly g: Game) {}
  /** 委托里要喷的漆由委托人付钱 */
  private get price() { return this.g.jobs?.treat ? 0 : SPRAY_PRICE; }
  private get shops() { return this.g.world.shops; }

  step() {
    const { g } = this;
    this.quiet = Math.max(0, this.quiet - STEP_DT);
    const { car, street, ride } = g;
    const shop = street.on || car.hull || g.racing.race ? null : inShop(this.shops, car);
    if (!shop) { this.shut(); this.spoken = false; return; }
    if (this.open) { this.choose(); return; }
    if (this.spoken || car.vel.length() > 0.9 || car.damage.dead) return;
    const no = (s: string) => { if (!this.quiet) { this.quiet = 4; g.ui.toast(s, 2600); } };
    if (ride.view.model.beacon) { no(t('警车不接，换一辆再来')); return; }
    if (car.damage.fire > 0) { no(t('车还着着火，别开进来')); return; }
    if (g.pursuit.wanted.stars && g.pursuit.watched) { no(t('警察正盯着你，先甩开再来喷漆')); return; }
    const colors = stock(car.spec);
    const i = Math.max(0, colors.findIndex((c) => c !== ride.color));
    this.open = { shop, colors, i, was: ride.color };
    this.armed = { steer: false, go: false, pay: false };
    this.preview();
    g.audio.tick(true);
    g.blendFrom(0.6);
  }
  private preview() {
    const { g, open } = this;
    if (!open) return;
    g.ride.view.model.setColor(open.colors[open.i]);
    g.ui.paint({ colors: open.colors, i: open.i, was: open.was, cash: save.cash, price: this.price });
  }
  /** 选颜色时车停着不动：左右选，E 或空格付钱，前进后退就是不喷了 */
  private choose() {
    const { g, armed } = this;
    const i = g.input;
    const steer = Math.abs(i.steer) > 0.5 ? Math.sign(i.steer) : 0;
    if (!steer) { armed.steer = true; this.hold = 0; } else if (armed.steer || (this.hold += STEP_DT) > 0.32) { this.hold = armed.steer ? 0 : 0.16; armed.steer = false; this.pick(-steer); }
    const go = i.throttle > 0.5 || i.brake > 0.5;
    if (!go) armed.go = true; else if (armed.go) { this.spoken = true; this.shut(); g.audio.tick(); return; }
    if (!i.handbrake) armed.pay = true; else if (armed.pay) { armed.pay = false; this.pay(); }
  }
  pick(d: number) {
    const o = this.open;
    if (!o) return;
    o.i = (o.i + d + o.colors.length) % o.colors.length;
    this.g.audio.tick();
    this.preview();
  }
  /** 触屏：直接点某个颜色；null 是不喷了 */
  tap(i: number | null) {
    if (!this.open) return;
    if (i === null) { this.spoken = true; this.shut(); this.g.audio.tick(); } else this.pick(i - this.open.i);
  }
  pay() {
    const { g, open } = this;
    if (!open) return;
    const color = open.colors[open.i];
    if (color === open.was) { g.ui.toast(t('就是现在这个颜色，换一个吧'), 2000); return; }
    if (g.pursuit.wanted.stars && g.pursuit.watched) { g.ui.toast(t('警察正盯着你，先甩开再来喷漆'), 2600); this.spoken = true; this.shut(); return; }
    const { price } = this;
    if (save.cash < price) { g.ui.toast(t('钱不够，喷一次要 {0}', money(price)), 2400); return; }
    save.cash -= price;
    keep();
    this.open = null;
    this.spoken = true;
    g.ui.paint(null);
    g.cut(() => this.done(open.shop, color));
  }
  /** 喷好了：车停在店门外，车头朝街 */
  private done(shop: Shop, color: number) {
    const { g } = this;
    const { car, ride, pursuit } = g;
    ride.color = color;
    car.repair();
    ride.view.model.setColor(color);
    const p = shopPoint(shop, SHOP.door, SHOP.d / 2 + 0.6);
    g.traffic.clearAround(p.x, p.z, 9);
    car.place(p.x, (g.physics.groundY(p.x, shop.y + 2, p.z) ?? shop.y) + 0.04, p.z, shop.yaw);
    g.settled();
    g.audio.fixed();
    const hot = pursuit.wanted.stars > 0;
    const known = hot && !pursuit.repainted(car);
    if (hot && !known) pursuit.suspect = g.describe();
    g.ui.banner(t('喷好了'), hot && !known ? t('车身换了颜色，警察一时认不出来') : t('新颜色，车也顺手修好了'));
    this.painted?.();
  }
  /** 没喷就走：颜色变回来 */
  shut() {
    const { open, g } = this;
    if (!open) return;
    this.open = null;
    g.ride.view.model.setColor(open.was);
    g.ui.paint(null);
    g.blendFrom(0.5);
  }
  /** 选颜色时拉住车 */
  get brake(): DriveInput | null { return this.open ? { throttle: 0, brake: 0, steer: 0, handbrake: true } : null; }

  private readonly look = new Vector3();
  /** 选颜色时的镜头：从店里空着的那一侧看车 */
  camera(time: number) {
    const { open, g } = this;
    if (!open) return false;
    const { car } = g; const c = g.rig.camera; const s = open.shop;
    const cs = Math.cos(s.yaw); const sn = Math.sin(s.yaw);
    const dx = car.pos.x - s.x; const dz = car.pos.z - s.z;
    const a = dx * cs - dz * sn; const b = dx * sn + dz * cs;
    const turn = Math.sin(time * 0.35) * 0.35;
    const face = Math.sign(car.fwd.x * sn + car.fwd.z * cs) || 1;
    // 站在车头那一侧的斜前方
    const p = shopPoint(s, clamp(a + 6.2 - Math.abs(turn), -5.6, 5), clamp(b + face * (2.7 + turn * 2.4), -5.1, 5.1));
    c.position.set(p.x, car.pos.y + 1.75 + turn * 0.4, p.z);
    c.up.set(0, 1, 0);
    c.lookAt(this.look.copy(car.pos).setY(car.pos.y + car.spec.height * 0.42));
    c.fov = 52;
    c.updateProjectionMatrix();
    return true;
  }
}
