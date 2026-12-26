import type { Vector3 } from 'three';
import type { Civilian } from '../foot/Crowd';
import type { Officer } from '../police/Officer';
import type { PoliceUnit } from '../police/PoliceUnit';
import type { Player, Where } from './Player';
import type { Clip } from './script';

/** 现场情况，由 Game 每次提供 */
export interface Scene {
  onFoot: boolean;
  speed: number;
  stars: number;
  chase: boolean;
  officers: readonly Officer[];
  units: readonly PoliceUnit[];
}
const pair = (o: { id: number }, a: Clip, b: Clip) => (o.id % 2 ? a : b);

/** 现场的人声：警车喇叭、警察喊话、路人惊叫。每秒看几次，挑最该开口的那一个 */
export class Chatter {
  private wait = 0;
  private hail = 3;
  private seek = 6;
  private readonly duty = new Map<number, string>();
  constructor(private readonly v: Player, private readonly where: (p: Vector3) => Where, private readonly rand: () => number = Math.random) {}
  reset() { this.duty.clear(); this.hail = 3; this.seek = 6; }

  step(dt: number, s: Scene) {
    this.hail -= dt;
    this.seek -= dt;
    if ((this.wait -= dt) > 0) return;
    this.wait = 0.2;
    if (s.chase && !s.onFoot && this.hail <= 0) this.loud(s);
    for (const o of s.officers) if (!o.dead) this.cop(o, s); else this.duty.delete(o.id);
  }
  /** 追在后面的警车用喇叭喊停 */
  private loud(s: Scene) {
    const u = s.units.filter((q) => q.siren && q.role === 'chase' && q.dist < 42).sort((a, b) => a.dist - b.dist)[0];
    if (!u) return;
    this.hail = 13 + this.rand() * 9;
    this.v.hail(s.speed < 4 ? 'paOut' : s.stars >= 3 && this.rand() < 0.55 ? 'paRam' : 'paStop', this.where(u.car.pos));
  }
  /** 警察换了动作、第一次看见人时开口 */
  private cop(o: Officer, s: Scene) {
    const now = o.grabbing ? 'grab' : !o.able ? 'down' : o.duty === 'search' ? 'search' : !o.sees ? 'blind' : o.duty;
    const was = this.duty.get(o.id);
    this.duty.set(o.id, now);
    const say = (c: Clip, rest?: number) => this.v.shout(c, this.where(o.pos), o.id, rest);
    if (now === 'search') { if (this.seek <= 0 && o.dist < 32) { this.seek = 9 + this.rand() * 8; say(pair(o, 'aSeek', 'bSeek')); } return; }
    if (now === was || was === undefined && now === 'blind') return;
    if (now === 'grab') say(pair(o, 'aGrab', 'bGrab'), 3);
    else if (now === 'chase') { if (o.dist < 40) say(o.dist < 9 ? pair(o, 'aHands', 'bHands') : pair(o, 'aHalt', 'bHalt')); } else if (now === 'fight') { if (s.onFoot) say(was === 'blind' ? pair(o, 'aCover', 'bCover') : pair(o, 'aGun', 'bGun')); }
  }
  /** 警察中弹 */
  hurt(o: Officer) { this.v.shout(pair(o, 'aHurt', 'bHurt'), this.where(o.pos), o.id, 1); }
  /** 枪响时，附近的一个路人叫出来 */
  scare(list: readonly Civilian[]) {
    const near = list.map((c) => ({ c, at: this.where(c.walker.pos) })).filter((q) => q.at.distance < 34).sort((a, b) => a.at.distance - b.at.distance)[0];
    if (near && this.rand() < 0.5) this.cry(near.c, this.rand() < 0.5 ? ['wScream', 'mScream'] : ['wHelp', 'mHelp'], 4);
  }
  /** 司机被拉下车 */
  robbed(c: Civilian) { this.cry(c, ['wCar', 'mCar'], 1); }
  /** 被撞的司机骂一句 */
  rude(at: Vector3, id: number) { this.v.shout(id % 2 ? 'mRude' : 'wRude', this.where(at), id, 4); }
  private cry(c: Civilian, [w, m]: [Clip, Clip], rest: number) { this.v.shout(c.outfit.face === 'f' ? w : m, this.where(c.walker.pos), c.outfit.top % 11, rest); }
}
