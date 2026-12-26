import { Group, Vector3 } from 'three';
import type { Obstacle } from '../ai/Driver';
import { t } from '../core/lang';
import { clamp, pick } from '../core/math';
import { STEP_DT } from '../core/physics';
import { Course } from '../race/Course';
import { Race } from '../race/Race';
import { RaceView } from '../race/RaceView';
import { type Entry, Pilot } from '../race/Racer';
import { CREW, EIGHT, GRID_CARS, PAINTS } from '../race/rivals';
import { keep, ratingChange, save, skillOf } from '../race/store';
import { trackOf } from '../race/tracks';
import { yawOf } from '../traffic/Traffic';
import type { Route } from '../ui/map';
import { lapTime, nth } from '../ui/RaceUi';
import { VARIANTS } from '../vehicle/variants';
import type { DriveInput } from '../vehicle/VehiclePhysics';
import type { ViewId } from '../camera/CameraRig';
import type { Game } from './Game';

const HOLD: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** 氮气喷满一罐能用几秒 */
const TANK = 3.4;
const KICK = 1.3;
const _p = new Vector3();
const _q = new Vector3();

/** 赛车模式在游戏里的部分：发车、氮气、警察、名牌、成绩 */
export class Racing {
  readonly group = new Group();
  /** 首页选的是赛车 */
  on = false;
  /** 正在匹配 */
  matching = false;
  race: Race | null = null;
  tank = 0;
  burning = false;
  /** 自动驾驶：录像和测试用 */
  auto = false;
  private view: RaceView | null = null;
  private pilot: Pilot | null = null;
  private field: Entry[] = [];
  private foe: string | null = null;
  private track = save.track;
  private readonly courses = new Map<string, Course>();
  private obstacles: Obstacle[] = [];
  private slow = 0;
  private empty = false;
  private tipped = false;
  private done = 0;
  private gain: number | null = null;
  private extra = '';
  private nag = 0;
  private time = 0;
  private spark = 0;
  private lastView: ViewId | null = null;
  private readonly close = new Map<number, number>();

  constructor(private readonly g: Game) {}

  course(id: string) {
    let c = this.courses.get(id);
    if (!c) this.courses.set(id, (c = new Course(this.g.world.net, trackOf(id), this.g.world.parked)));
    return c;
  }
  route(id: string): Route {
    const c = this.course(id);
    const at = (s: number): [number, number] => { const p = c.spot(s); return [p.x, p.z]; };
    return { x: c.x, z: c.z, closed: c.closed, length: c.closed ? c.length : c.total, start: at(c.start), finish: c.closed ? undefined : at(c.start + c.total) };
  }
  /** 选车时停在哪：赛道的发车格上 */
  get home() { const c = this.course(this.track); return c.spot(c.start - Race.back(1), Math.min(2.4, Math.max(0, c.hi[c.locate(c.spot(c.start).x, c.spot(c.start).z, -1).i]))); }
  choose(id: string) { if (this.track === id) return false; this.track = id; return true; }
  challenge(id: string | null) { this.foe = id; }
  get trackId() { return this.track; }

  // ───────── 匹配与发车 ─────────
  private lineup(): Entry[] {
    const boss = EIGHT.find((b) => b.id === this.foe);
    if (boss) return [{ name: t(boss.name), variant: boss.car, color: boss.color, skill: boss.skill, rating: 1120 + (EIGHT.length - 1 - EIGHT.indexOf(boss)) * 105, boss: true }];
    const names = [...CREW];
    const paints = [...PAINTS];
    const take = <T,>(l: T[]) => l.splice(Math.floor(Math.random() * l.length), 1)[0];
    return Array.from({ length: 5 }, () => {
      const rating = Math.max(700, Math.round(save.rating + (Math.random() + Math.random() - 1) * 170));
      return { name: t(take(names)), variant: pick(Math.random, GRID_CARS), color: take(paints), skill: skillOf(rating) + (Math.random() - 0.5) * 0.02, rating };
    });
  }
  /** 开始匹配；对手到齐后自动发车 */
  match() {
    const { g } = this;
    if (this.matching || g.mode !== 'garage') return;
    this.matching = true;
    this.field = this.lineup();
    g.ui.race.matching(this.field, { name: t('你'), car: t(g.car.spec.name) }, this.track, () => { this.matching = false; g.toGrid(); });
  }
  cancel() { this.matching = false; this.g.ui.race.cancel(); }

  /** 在黑场里调用：清场、摆好发车格 */
  begin() {
    const { g } = this;
    this.stop();
    if (!this.field.length) this.field = this.lineup();
    const course = this.course(this.track);
    course.prepare();
    const slot = this.field.length === 1 ? 1 : 3;
    this.race = new Race(g.physics, course, g.car, this.field, slot, {
      count: (n) => { g.ui.race.countdown(n); g.audio.beep(!n); if (!n) g.rig.bump(0.25); },
      lap: (lap, time, best) => { g.audio.alert(true); g.ui.alert(lap === course.track.laps ? t('最后一圈') : t('第 {0} 圈', lap), best ? t('上一圈 {0}，最快', lapTime(time)) : t('上一圈 {0}', lapTime(time))); },
      passed: (_place, up, name) => { g.audio.tick(up); g.ui.toast(up ? t('超过了{0}', name) : t('被{0}超过', name), 1300); },
      home: (r) => g.ui.toast(t('{0}第 {1} 个冲线', r.name, nth(r.place)), 1800),
      finish: (place) => this.finish(place),
    });
    const p = this.race.slot(slot);
    g.placeAt(p);
    for (const r of this.race.runners) if (r.racer) g.traffic.clearAround(r.racer.car.pos.x, r.racer.car.pos.z, 12);
    this.view = new RaceView(course, (x, y, z) => g.physics.groundY(x, y + 2.5, z) ?? y);
    this.group.add(this.view.group);
    this.tank = 0.6;
    this.burning = this.empty = this.tipped = false;
    this.done = this.slow = 0;
    this.gain = null;
    this.extra = '';
    this.obstacles = [];
    this.close.clear();
    this.pilot = this.auto ? this.makePilot() : null;
    g.pursuit.off = !save.police;
    // 比赛是和人比，警察只来搅局：星级封顶，车况再差也能跑完
    g.pursuit.wanted.cap = this.strong ? 4 : 3;
    for (const c of [g.car, ...this.cars]) c.damage.floor = 14;
    g.ui.race.racing(true);
  }
  private makePilot() { const p = new Pilot(this.g.car, 0.94, true, 7, this.race!.course, this.g.car.spec, Math.random); p.driver.follow(p.driver.path); return p; }
  /** 离开比赛：拆掉一切 */
  stop() {
    const { g } = this;
    this.race?.dispose();
    this.race = null;
    this.view?.dispose();
    this.view = null;
    this.pilot = null;
    this.burning = false;
    g.pursuit.off = false;
    g.pursuit.others = [];
    g.pursuit.wanted.cap = 5;
    if (g.car) { g.car.damage.floor = 0; g.car.boost = 1; for (const w of g.car.wheels) w.grip = 1; }
    g.rig.kick = 0;
    if (this.lastView) { g.rig.setView(this.lastView); this.lastView = null; }
    g.ui.race.racing(false);
    g.ui.race.closeResults();
  }
  /** 对手是榜单前四名：警察也更凶 */
  private get strong() { const i = EIGHT.findIndex((b) => b.id === this.foe); return i >= 0 && i < 4; }
  get cars() { return this.race ? this.race.runners.flatMap((r) => (r.racer ? [r.racer.car] : [])) : []; }

  // ───────── 物理步 ─────────
  /** 玩家这一步的操作：倒数时踩住刹车，冲线后自动滑行 */
  control(input: DriveInput): DriveInput {
    const { g, race } = this;
    if (!race) return input;
    if (!race.going) return HOLD;
    if (this.pilot) {
      const { me } = race;
      this.pilot.home = race.over;
      const boost = this.pilot.steer(true, -20, me.i, me.off, this.around, 0);
      this.burning = this.pilot.burn > 0 && !race.over;
      this.tank = this.pilot.tank;
      g.car.boost = race.over ? 1 : boost;
      return this.pilot.driver.input;
    }
    const want = g.input.nitro && g.mode === 'drive' && input.throttle > 0.1 && g.car.speed > 3;
    if (!want) this.empty = false;
    this.burning = want && !this.empty && this.tank > 0.02;
    const v = g.car.speed;
    if (this.burning) { this.tank = Math.max(0, this.tank - STEP_DT / TANK); if (this.tank <= 0.02) this.empty = true; } else {
      const drift = Math.abs(g.car.sideslip) > 0.2 && v > 12 && g.car.grounded > 2;
      this.tank = Math.min(1, this.tank + STEP_DT * (0.02 + 0.045 * clamp(v / 60, 0, 1) + (drift ? 0.16 : 0)));
    }
    g.car.boost = this.burning ? KICK : this.draft() ? 1.07 : 1;
    return input;
  }
  /** 紧跟在别的车后面：风阻小一些 */
  private draft() {
    const { pos, fwd, speed } = this.g.car;
    if (speed < 28) return false;
    return this.cars.some((c) => { _p.copy(c.pos).sub(pos); const f = _p.dot(fwd); return f > 4 && f < 20 && _p.lengthSq() - f * f < 3.4 && c.speed > 22; });
  }
  /** 给电脑车手看的障碍，包括玩家 */
  private around: Obstacle[] = [];
  pre() {
    const { race, g } = this;
    if (!race) return;
    if (--this.slow <= 0) {
      this.slow = 6;
      const o: Obstacle[] = (this.obstacles = []);
      for (const c of g.traffic.cars) { const y = yawOf(c.nowRot); const v = c.mode === 'drive' ? c.v : 0; o.push({ x: c.nowPos.x, y: c.nowPos.y, z: c.nowPos.z, r: c.spec.width / 2 + 0.1, vx: Math.sin(y) * v, vz: Math.cos(y) * v }); }
      for (const c of g.parked.cars) o.push({ x: c.pos.x, y: c.pos.y, z: c.pos.z, r: 0.95 });
      for (const u of g.pursuit.units) o.push({ x: u.car.pos.x, y: u.car.pos.y, z: u.car.pos.z, r: 1, vx: u.car.vel.x, vz: u.car.vel.z });
      o.push(...g.traffic.obstacles);
      g.pursuit.others = race.runners.flatMap((r) => (r.racer ? [{ x: r.racer.car.pos.x, y: r.racer.car.pos.y, z: r.racer.car.pos.z, r: 1, vx: r.racer.car.vel.x, vz: r.racer.car.vel.z }] : []));
      if (this.pilot) this.around = [...o, ...g.pursuit.others];
    }
    race.pre(this.obstacles);
  }
  post() {
    const { race, g } = this;
    if (!race) return;
    race.post((p) => g.fleet.visible(p), (r, k) => {
      const near = Math.max(0, 1 - r.car.pos.distanceTo(g.car.pos) / 90);
      if (k > 3 && near > 0) { g.audio.crash(k * near * near); g.fx.sparks(_p.copy(r.car.pos).addScaledVector(r.car.up, 0.5).addScaledVector(r.car.impactDir, -0.9), r.car.vel, k); }
    });
    if (!race.going || race.over) return;
    this.misses();
    // 跑出一段之后有人报警
    if (save.police && !this.tipped && race.me.s > race.course.total * 0.24) {
      this.tipped = true;
      g.pursuit.tip(this.strong ? 3 : 2, g.car);
    }
    if (race.strayed > 14 || (race.strayed > 3 && g.car.vel.length() < 1)) this.back();
  }
  /** 擦着车流过去：补一点氮气 */
  private misses() {
    const { g } = this;
    const { car } = g;
    if (car.speed < 20) return;
    for (const c of g.traffic.cars) {
      if (c.mode !== 'drive') continue;
      _p.copy(c.nowPos).sub(car.pos);
      const f = _p.dot(car.fwd); const l = Math.abs(_p.dot(car.left));
      if (Math.abs(_p.y) > 2 || l > (c.spec.width + car.spec.width) / 2 + 0.75 || Math.abs(f) > 2.2) continue;
      if (this.time - (this.close.get(c.id) ?? -9) < 4) continue;
      this.close.set(c.id, this.time);
      this.tank = Math.min(1, this.tank + 0.12);
      g.ui.toast(t('擦身而过，氮气 +12%'), 900);
    }
  }
  /** 放回赛道 */
  back() {
    const { g, race } = this;
    if (!race || race.over) return;
    g.cut(() => {
      if (this.race !== race) return;
      const p = race.back();
      g.car.repair();
      g.car.place(p.x, p.y + 0.06, p.z, p.yaw);
      g.car.launch(7);
      g.car.body.setLinearDamping(0);
      g.settled();
      race.strayed = race.wrong = 0;
    });
  }

  // ───────── 冲线 ─────────
  private finish(place: number) {
    const { g } = this;
    const race = this.race!;
    const { me, course } = race;
    g.mode = 'result';
    g.release();
    this.done = 0.001;
    this.pilot = this.pilot ?? this.makePilot();
    this.pilot.home = true;
    g.pursuit.off = true;
    g.pursuit.wanted.clear();
    this.lastView = g.rig.view;
    g.rig.setView('cinema');
    g.audio.jingle();
    g.ui.banner(place === 1 ? t('第一名') : t('第 {0} 名', nth(place)), lapTime(me.time));
    this.settle(place, me.time, course.closed ? me.best : 0);
  }
  /** 记成绩、算积分；没跑完按最后一名 */
  private settle(place: number, time: number, lap: number) {
    const race = this.race!;
    const others = race.order.filter((r) => !r.me).map((r) => ({ rating: r.entry!.rating, place: time ? r.place : 0 }));
    this.gain = ratingChange(save.rating, place, others);
    save.rating = Math.max(600, save.rating + this.gain);
    save.raced++;
    const notes: string[] = [];
    if (time) {
      const id = race.course.track.id;
      const old = save.best[id];
      if (!old || time < old.time) { save.best[id] = { time, lap: old?.lap ? Math.min(old.lap, lap || old.lap) : lap }; notes.push(t('新纪录')); } else if (lap && lap < (old.lap || Infinity)) old.lap = lap;
      const boss = EIGHT.find((b) => b.id === this.foe);
      if (place === 1) {
        save.won++;
        if (boss && !save.beaten.includes(boss.id)) { save.beaten.push(boss.id); notes.push(t('你拿下了八人榜第 {0} 名，“{1}”车漆归你了', EIGHT.indexOf(boss) + 1, t(boss.paint))); }
      }
    }
    this.extra = notes.join(t('。'));
    keep();
  }
  /** 被捕：成绩作废 */
  busted() { if (this.race && !this.race.over) { this.race.over = true; this.settle(this.race.runners.length, 0, 0); this.g.ui.race.racing(false); } }
  private report() {
    const race = this.race!;
    const rows = race.results().map((r) => ({ place: r.place, name: r.me ? t('你') : r.name, me: r.me, car: t(r.entry ? VARIANTS[r.entry.variant].name : this.g.car.spec.name), time: r.time ? (r.done ? '' : '~') + lapTime(r.time) : '—' }));
    const { place } = race.me;
    this.g.ui.race.results(place === 1 ? t('第一名') : t('第 {0} 名', nth(place)), t(race.course.track.name), rows, this.gain, this.extra);
  }

  // ───────── 每帧 ─────────
  update(dt: number, alpha: number) {
    const { race, g } = this;
    this.time += dt;
    if (!race) return;
    this.view?.update(this.time);
    for (const r of race.runners) if (r.racer) g.fleet.add(r.racer.pose(alpha));
    if (this.done > 0) {
      const was = this.done;
      this.done += dt;
      if (was < 3 && this.done >= 3) { this.report(); g.ui.screen('result'); }
    }
    g.rig.kick = this.burning ? 1 : 0;
    this.flames(dt);
  }
  /** 尾喷口的火 */
  private flames(dt: number) {
    const { g, race } = this;
    this.spark = (this.spark + dt * 47) % 1;
    const jet = (pos: Vector3, rot: typeof g.view.rot, w: number, l: number, c: number, k: number) => {
      for (const s of [1, -1]) for (let i = 0; i < 4; i++) {
        _p.set(w * 0.27 * s, c + 0.17, -l / 2 - 0.1 - i * 0.24).applyQuaternion(rot).add(pos);
        const f = k * (0.8 + 0.4 * ((this.spark * (i + 2) * 3.7) % 1));
        g.glows.add(_p.x, _p.y, _p.z, (0.42 - i * 0.075) * f, (0.5 + i * 0.3) * f, (0.95 - i * 0.05) * f, (3 - i * 0.55) * f);
      }
      _q.set(0, c + 0.4, -l / 2 - 0.6).applyQuaternion(rot).add(pos);
      g.lights.point(_q.x, _q.y, _q.z, 0.4 * k, 0.9 * k, 2.6 * k, 7);
    };
    if (this.burning && !g.rig.inside) { const s = g.car.spec; jet(g.view.pos, g.view.rot, s.width * (s.bike ? 0.3 : 1), s.length, s.clearance, 1); }
    for (const r of race!.runners) if (r.racer && r.racer.burn > 0) { const s = r.racer.car.spec; jet(r.racer.item.pos, r.racer.item.rot, s.width, s.length, s.clearance, r.racer.flame); }
  }

  /** 成绩单已经出来了 */
  get reported() { return this.done >= 3; }

  hud(dt: number) {
    const { g, race } = this;
    if (!race) return;
    const { me, course } = race;
    const v = Math.max(9, g.car.vel.length());
    const gap = (s: number) => { const d = (s - me.s) / v; return `${d >= 0 ? '▲' : '▼'} ${Math.abs(d) > 99 ? '99+' : Math.abs(d).toFixed(1)}`; };
    const { ui } = g;
    ui.race.status(me.place, race.runners.length, course.closed ? t('圈 {0} / {1}', race.lapNow, course.track.laps) : t('剩 {0} 公里', (race.left / 1000).toFixed(1)), race.time,
      race.order.map((r) => ({ place: r.place, name: r.me ? t('你') : r.name, me: r.me, gap: r.me ? '' : r.time ? lapTime(r.time) : race.going ? gap(r.s) : '', burn: !!r.racer && r.racer.burn > 0 })));
    ui.race.tank(this.tank, this.burning);
    // 名牌
    const cam = g.rig.camera;
    const tags: { x: number; y: number; name: string; place: number; k: number }[] = [];
    for (const r of race.runners) {
      if (!r.racer) continue;
      const { pos } = r.racer.item;
      const d = pos.distanceTo(cam.position);
      if (d > 120 || d < 4) continue;
      _p.copy(pos).setY(pos.y + r.racer.car.spec.height + 0.55).project(cam);
      if (_p.z > 1 || Math.abs(_p.x) > 1.05 || Math.abs(_p.y) > 1.05) continue;
      tags.push({ x: (_p.x * 0.5 + 0.5) * innerWidth, y: (0.5 - _p.y * 0.5) * innerHeight, name: r.name, place: r.place, k: clamp((120 - d) / 40, 0, 1) });
    }
    ui.race.tag(tags);
    // 前方弯道
    const next = race.going ? course.nextBend(course.start + me.s, clamp(v * 3.4, 70, 230)) : null;
    if (next && next.gap > 4) ui.race.turn(next.bend.dir, next.bend.sweep, next.gap); else ui.race.turn(0, 0, 0);
    this.nag -= dt;
    if (this.nag <= 0 && race.strayed > 0.8) { this.nag = 4; ui.alert(t('离开赛道了'), t('按 R 回到赛道')); }
    else if (this.nag <= 0 && race.wrong > 0.9) { this.nag = 3; ui.alert(t('方向反了'), t('掉头')); }
  }
  /** 小地图上的路线与对手 */
  intel() {
    const { race } = this;
    if (!race) return null;
    this.routeCache ??= new Map();
    let r = this.routeCache.get(this.track);
    if (!r) this.routeCache.set(this.track, (r = this.route(this.track)));
    return { route: r, rivals: race.runners.filter((q) => q.racer).map((q) => ({ x: q.racer!.car.pos.x, z: q.racer!.car.pos.z, place: q.place })) };
  }
  private routeCache?: Map<string, Route>;
}
