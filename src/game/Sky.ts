import { t } from '../core/lang';
import { AdditiveBlending, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, type PerspectiveCamera, Quaternion, ShaderMaterial, Vector3, type WebGLRenderer } from 'three';
import { SPOT } from '../air/AirUnit';
import { Chopper, Orbit } from '../air/Chopper';
import { buildChopper, type ChopperModel } from '../air/model';
import { clamp, damp, wrapAngle } from '../core/math';
import { GROUPS, STEP_DT } from '../core/physics';
import { frame } from '../core/frame';
import { saveSettings, settings } from '../core/settings';
import { type Beat, Desk, type Facts } from '../news/Desk';
import { LiveView } from '../news/LiveView';
import { heading } from '../police/Pursuit';
import { AIR } from '../world/air';
import { districtAt } from '../world/layout';
import type { Game } from './Game';

export type LiveMode = 'pip' | 'full';
/** 从几星开始有新闻直升机 */
const PRESS_STARS = 2;
const _p = new Vector3();
const _q = new Quaternion();
const _r = new Quaternion();
const _d = new Vector3();
const _z = new Vector3(0, 0, 1);
const ZERO = new Vector3();

/** 天上的事：警用直升机的画面、新闻直升机、直播镜头与播报 */
export class Sky {
  readonly group = new Group();
  readonly desk = new Desk();
  readonly live = new LiveView();
  readonly news: Chopper;
  state: 'base' | 'come' | 'on' | 'home' = 'base';
  mode: LiveMode = 'pip';
  /** 摄影师看得见目标 */
  onCam = false;
  private readonly police: ChopperModel;
  private readonly press: ChopperModel;
  private readonly beam: Mesh<ConeGeometry, ShaderMaterial>;
  private readonly laser: Mesh<CylinderGeometry, MeshBasicMaterial>;
  private readonly orbit: Orbit;
  private readonly eye = new Vector3();
  private readonly away = new Vector3();
  private wait = 6;
  private bye = 0;
  private high = 0;
  private time = 0;
  private look = 0;
  private aimed = false;
  private smoke = 0;
  private lamp = 0;

  constructor(private readonly g: Game) {
    this.news = new Chopper(g.physics, 84, 15);
    this.orbit = new Orbit(78, 56, 2.4);
    this.police = buildChopper('police');
    this.press = buildChopper('news');
    this.beam = new Mesh(new ConeGeometry(1, 1, 40, 1, true).translate(0, -0.5, 0).rotateX(-Math.PI / 2), new ShaderMaterial({
      transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending, uniforms: { uK: { value: 0 } },
      vertexShader: 'varying float vT; varying vec3 vN, vV; void main() { vT = position.z; vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }',
      fragmentShader: `varying float vT; varying vec3 vN, vV; uniform float uK;
        void main() { float f = abs(dot(normalize(vN), normalize(vV))); float a = pow(f, 1.6) * pow(max(0.0, 1.0 - vT), 1.1) * smoothstep(0.0, 0.03, vT); gl_FragColor = vec4(vec3(1.0, 0.97, 0.86) * a * uK, 1.0); }`,
    }));
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 6;
    this.laser = new Mesh(new CylinderGeometry(0.012, 0.012, 1, 5, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: 0xff2a1a, transparent: true, opacity: 0.6, blending: AdditiveBlending, depthWrite: false }));
    this.laser.frustumCulled = false;
    this.group.add(this.police.root, this.press.root, this.beam, this.laser);
    this.desk.onStory = (s, cut) => { g.ui.headline(s.head, s.sub); g.voice.news(s.clip, cut); };
    this.show();
  }
  private show() {
    const { air } = this.g.pursuit;
    this.police.root.visible = air.out;
    this.press.root.visible = this.state !== 'base';
    this.beam.visible = this.laser.visible = false;
  }
  /** 正在播 */
  get airing() { return this.state === 'on' && settings.live && this.desk.on; }
  /** 整个屏幕都是直播画面 */
  get full() { return this.airing && this.mode === 'full' && (this.g.mode === 'drive' || this.g.mode === 'busted'); }
  /** 角上的小窗要画 */
  get inset() { return this.airing && this.mode === 'pip' && this.g.mode !== 'garage' && this.g.mode !== 'loading'; }

  reset() {
    this.state = 'base';
    this.wait = 6;
    this.bye = this.high = 0;
    this.mode = 'pip';
    this.desk.stop();
    this.g.voice.stop('desk');
    this.g.audio.duck = 1;
    this.g.ui.live(null);
    this.show();
  }
  /** N：小窗 → 全屏 → 关 */
  toggle() {
    const { ui } = this.g;
    if (!settings.live) { settings.live = true; this.mode = 'pip'; ui.toast(this.state === 'on' ? t('直播小窗打开') : t('新闻直播打开，直升机到场后开播')); if (this.state === 'on') this.live.cut(); } else if (!this.airing) ui.toast(t('新闻直升机还没到，2 星以上才会来'));
    else if (this.mode === 'pip') { this.mode = 'full'; this.live.cut(); ui.toast(t('直播全屏，按 N 关掉')); } else { this.mode = 'pip'; settings.live = false; this.g.voice.stop('desk'); ui.toast(t('直播关掉了，按 N 再打开')); }
    this.sync();
  }
  /** 触屏上直接选：小窗、全屏，或者关掉 */
  view(mode: 'pip' | 'full' | null) {
    if (!mode) { settings.live = false; saveSettings(); this.mode = 'pip'; this.g.voice.stop('desk'); this.g.ui.toast(t('直播关掉了，按 N 再打开')); } else { if (mode === this.mode) return; this.mode = mode; this.live.cut(); }
    this.sync();
  }
  sync() { this.g.ui.live(this.airing ? this.mode : null); if (!settings.live || !settings.voice) this.g.voice.stop('desk'); }

  // ───────── 播报 ─────────
  facts(): Facts {
    const { g } = this;
    const { me, pursuit } = g;
    const v = me.vel.length();
    const near = pursuit.units.filter((u) => u.role === 'chase' && u.dist < 190).length;
    return {
      who: pursuit.suspect, road: g.place, area: districtAt(me.pos.x, me.pos.z), dir: heading(v > 1 ? me.vel.x : me.fwd.x, v > 1 ? me.vel.z : me.fwd.z), kmh: v * 3.6, stars: pursuit.wanted.stars, units: near,
      foot: !!me.onFoot, onCam: this.onCam, time: pursuit.wanted.stats.time, search: pursuit.wanted.state === 'search', air: pursuit.air.active,
    };
  }
  beat(b: Beat, n = 0) { if (this.desk.on) this.desk.put(b, this.facts(), n); }

  // ───────── 飞行 ─────────
  private clear(from: Vector3) {
    const { pos } = this.g.me;
    // 左右各探一条线，桥塔、招牌挡住半边也算看不清
    const l = Math.hypot(from.x - pos.x, from.z - pos.z) || 1;
    const sx = ((from.z - pos.z) / l) * 2.2;
    const sz = (-(from.x - pos.x) / l) * 2.2;
    for (const k of [-1, 1]) if (this.g.physics.between(from.x, from.y - 0.8, from.z, pos.x + sx * k, pos.y + 1.4, pos.z + sz * k, GROUPS.ray) !== null) return false;
    return true;
  }
  step(dt = STEP_DT) {
    const { g, news } = this;
    const { me, pursuit } = g;
    const w = pursuit.wanted;
    if (this.state === 'base') {
      if (!settings.live || w.stars < PRESS_STARS || pursuit.isBusted || g.racing.race) { this.wait = Math.max(this.wait, 4); return; }
      if (w.state !== 'chase' || (this.wait -= dt) > 0) return;
      const a = Math.random() * Math.PI * 2;
      const x = clamp(me.pos.x + Math.sin(a) * 300, -1070, 1070);
      const z = clamp(me.pos.z + Math.cos(a) * 300, -1070, 1070);
      news.place(x, Math.max(news.roof(x, z), me.pos.y) + 75, z, Math.atan2(me.pos.x - x, me.pos.z - z));
      this.state = 'come';
      return;
    }
    if (this.state === 'home') {
      news.step(dt, this.away, ZERO, this.away, 24);
      if (news.pos.distanceTo(me.pos) > 480) { this.state = 'base'; this.wait = 6; }
      return;
    }
    const flat = Math.hypot(news.pos.x - me.pos.x, news.pos.z - me.pos.z);
    // 传送、复位后被甩得太远，就从附近重新飞来
    if (flat > 700) { this.state = 'base'; this.wait = 1; this.off(); return; }
    this.high = Math.max(0, this.high - dt);
    const goal = this.orbit.step(dt, news, me.pos, me.vel, (from) => this.clear(from));
    if (this.high > 0) goal.y += 42;
    // 两架直升机别挤在一起
    if (pursuit.air.out) { const o = pursuit.air.body.pos; const d = Math.hypot(goal.x - o.x, goal.z - o.z); if (d < 34) { goal.x += ((goal.x - o.x) / (d || 1)) * (34 - d); goal.z += ((goal.z - o.z) / (d || 1)) * (34 - d); goal.y += 14; } }
    news.step(dt, goal, me.vel, me.pos, 15);
    news.shake = damp(news.shake, this.high > 17 ? 0.5 : 0, 2, dt);
    if ((this.look -= dt) <= 0) { this.look = 0.12; this.onCam = this.clear(news.pos); }
    if (this.state === 'come') {
      if (flat < 175 && settings.live) { this.state = 'on'; this.bye = 0; this.live.cut(); this.desk.start(this.facts()); g.audio.jingle(); g.ui.crawl(this.desk.crawl(this.facts())); g.ui.showKeys(false); this.sync(); }
      return;
    }
    if (!settings.live) { this.leave(); return; }
    if (w.stars && !pursuit.isBusted) { this.bye = 0; return; }
    // 追捕结束，再播一会儿就收工
    if ((this.bye += dt) > 11 && !pursuit.isBusted) this.leave();
  }
  private off() { this.desk.stop(); this.g.voice.stop('desk'); this.g.ui.live(null); }
  private leave() {
    const a = Math.atan2(this.news.pos.x - this.g.me.pos.x, this.news.pos.z - this.g.me.pos.z);
    this.away.set(this.news.pos.x + Math.sin(a) * 900, this.news.pos.y + 40, this.news.pos.z + Math.cos(a) * 900);
    this.state = 'home';
    this.off();
  }
  /** 子弹有没有打中直升机；打中返回距离 */
  strike(from: Vector3, dir: Vector3, reach: number, damage: number): number | null {
    const { g } = this;
    const test = (c: Chopper) => {
      _d.copy(c.pos).setY(c.pos.y + 1.7).sub(from);
      const t = _d.dot(dir);
      return t > 0 && t < reach && _d.addScaledVector(dir, -t).lengthSq() < 2.1 ** 2 ? t : null;
    };
    const { air } = g.pursuit;
    if (air.out) {
      const t = test(air.body);
      if (t !== null) {
        g.fx.sparks(_p.copy(from).addScaledVector(dir, t - 1), air.body.vel, 2);
        if (air.hit(damage)) { this.beat('airHit'); g.pursuit.crime('wreckPolice', g.me); } else g.pursuit.crime('hurtPolice', g.me);
        return t;
      }
    }
    if (this.state === 'come' || this.state === 'on') {
      const t = test(this.news);
      if (t !== null) { g.fx.sparks(_p.copy(from).addScaledVector(dir, t - 1), this.news.vel, 2); if (this.high < 5) { this.high = 20; this.live.jolt = 1; this.beat('usHit'); } return t; }
    }
    return null;
  }

  // ───────── 每帧 ─────────
  /** 摆好两架直升机与直播镜头；要在决定用哪个镜头之前调用 */
  frame(dt: number, alpha: number) {
    const { g } = this;
    const { air } = g.pursuit;
    this.time += dt;
    this.show();
    if (air.out) {
      air.body.read(alpha, this.police.root.position, this.police.root.quaternion);
      this.police.root.updateMatrixWorld();
      this.police.spin(dt, 1);
    }
    if (this.state !== 'base') {
      this.news.read(alpha, this.press.root.position, this.press.root.quaternion);
      this.press.root.updateMatrixWorld();
      this.press.spin(dt, 1);
      this.press.gimbal.getWorldPosition(this.eye);
      const me = g.street.on ? _p.lerpVectors(g.street.player.walker.prev, g.street.player.pos, alpha) : _p.copy(g.view.pos);
      this.point(this.press, me);
      // 小窗里抬高一点取景，标题不挡人
      this.live.camera.aspect = this.full ? frame.w / frame.h : 16 / 9;
      if (this.state === 'on') this.live.frame(dt, this.eye.setY(this.eye.y - 0.3), me, g.me.vel, this.onCam, this.full ? (g.me.onFoot ? 0.62 : 1) : g.me.onFoot ? 0.5 : 0.72);
    }
    if (this.airing) {
      this.desk.update(dt, this.facts());
      g.ui.liveClock(g.pursuit.wanted.stats.time);
    }
    g.audio.duck = damp(g.audio.duck, g.voice.onAir ? 0.5 : g.voice.onRadio ? 0.78 : 1, 6, dt);
  }
  /** 云台转向某点 */
  private point(m: ChopperModel, at: Vector3) {
    m.gimbal.parent!.getWorldQuaternion(_r).invert();
    m.gimbal.getWorldPosition(_d);
    _d.subVectors(at, _d).normalize().applyQuaternion(_r);
    m.gimbal.quaternion.copy(_q.setFromUnitVectors(_z, _d));
  }
  /** 灯光：航行灯、探照灯、狙击手的红线。放在 glows.begin 之后 */
  lights(dt: number, cam: PerspectiveCamera) {
    const { g } = this;
    const { glows } = g;
    const { air } = g.pursuit;
    const nav = (m: ChopperModel, phase: number) => {
      const far = m.root.position.distanceTo(cam.position);
      const s = 0.5 + Math.min(3, far * 0.012);
      const put = (x: number, y: number, z: number, k: number, r: number, gr: number, b: number) => { _d.set(x, y, z).applyMatrix4(m.root.matrixWorld); glows.add(_d.x, _d.y, _d.z, s * k, r, gr, b); };
      put(1.42, 2.4, -5.3, 0.8, 1.2, 0.08, 0.05); put(-1.42, 2.4, -5.3, 0.8, 0.05, 1, 0.25);
      const t = (this.time + phase) % 1.1;
      if (t < 0.06 || (t > 0.16 && t < 0.22)) put(0, 3.95, -7.1, 2.1, 1.7, 1.75, 1.9);
      if ((this.time + phase) % 1.5 < 0.16) put(0, 0.5, -0.9, 1.5, 1.6, 0.12, 0.08);
    };
    if (this.press.root.visible) nav(this.press, 0.4);
    if (!air.out) { this.lamp = 0; return; }
    nav(this.police, 0);
    if (air.state === 'hurt' && (this.smoke -= dt) <= 0) { this.smoke = 0.05; g.fx.smolder(_d.set(0, 2.6, -1.6).applyMatrix4(this.police.root.matrixWorld), 1.4); }
    // 探照灯
    const on = air.state === 'track' || air.state === 'search';
    this.lamp = damp(this.lamp, on ? 1 : 0, 4, dt);
    if (this.lamp > 0.02) {
      this.point(this.police, air.spot);
      this.police.gimbal.updateMatrixWorld();
      const from = this.police.gimbal.getWorldPosition(new Vector3());
      const d = from.distanceTo(air.spot);
      this.beam.visible = true;
      this.beam.position.copy(from);
      this.beam.quaternion.setFromUnitVectors(_z, _d.subVectors(air.spot, from).normalize());
      this.beam.scale.set(SPOT * 0.62, SPOT * 0.62, d);
      this.beam.material.uniforms.uK.value = this.lamp * (0.17 - 0.06 * AIR.k.z + 0.2 * Math.min(1, AIR.k.y));
      const facing = Math.max(0, _d.dot(_p.copy(cam.position).sub(from).normalize()));
      glows.add(from.x, from.y, from.z, 1.1 + facing ** 4 * 5 + d * 0.006, 2 * this.lamp, 1.95 * this.lamp, 1.7 * this.lamp);
      // 光斑到地面的亮度与距离无关；白天要更亮才看得出来
      const k = this.lamp * (5.5 - 4.2 * AIR.k.z) * (1 + d * d * 0.0051) * 1.35;
      const half = Math.cos(Math.atan((SPOT * 0.62) / d));
      g.lights.cone(from, _d, 1.05 * k, 1.02 * k, 0.92 * k, d * 2.1, half, 1 - (1 - half) * 0.72, false, 60);
    }
    // 狙击手：先亮红线，再开枪
    if (air.aim > 0.02) {
      const from = _p.set(0.95, 1.2, 0.05).applyMatrix4(this.police.root.matrixWorld).clone();
      const at = _d.copy(g.me.pos).setY(g.me.pos.y + (g.me.onFoot ? g.me.chest ?? 1.1 : 0.7)).clone();
      const d = from.distanceTo(at);
      this.laser.visible = true;
      this.laser.position.copy(from);
      this.laser.quaternion.setFromUnitVectors(_z, _d.subVectors(at, from).divideScalar(d));
      const thick = 1 + cam.position.distanceTo(at) * 0.05;
      this.laser.scale.set(thick, thick, d);
      this.laser.material.opacity = 0.25 + 0.6 * air.aim;
      glows.add(at.x, at.y, at.z, 0.28 + air.aim * 0.25, 2.4, 0.12, 0.08);
      if (!this.aimed) { this.aimed = true; g.ui.alert(t('狙击手瞄准'), g.me.onFoot ? t('躲到遮挡下，或者突然变向') : t('急转弯，或者开进桥下、树荫里')); }
    } else this.aimed = false;
  }
  /** 给声音用：两架直升机的位置 */
  noise(cam: PerspectiveCamera) {
    const { me, pursuit } = this.g;
    const list = [...(pursuit.air.out ? [pursuit.air.body] : []), ...(this.state !== 'base' ? [this.news] : [])];
    const e = cam.matrixWorld.elements;
    return list.map((c) => {
      _p.copy(c.pos).sub(me.pos);
      const distance = _p.length();
      _p.divideScalar(distance || 1);
      const closing = (me.vel.x - c.vel.x) * _p.x + (me.vel.y - c.vel.y) * _p.y + (me.vel.z - c.vel.z) * _p.z;
      return { distance, pan: _p.x * e[0] + _p.y * e[1] + _p.z * e[2], doppler: clamp(1 + closing / 343, 0.75, 1.3) };
    });
  }
  /** 把直播小窗画出来：先隔帧拍一张，再贴到屏幕上 */
  paint(r: WebGLRenderer) {
    if (!this.inset) return;
    const { g } = this;
    if (settings.quality === 'phone' ? this.live.dueIn([8, 11, 15][settings.tier] ?? 11) : this.live.due(settings.quality === 'high' ? 2 : settings.quality === 'low' ? 6 : 3)) {
      const back = g.outside();
      this.live.shoot(r, g.scene, [g.world.grass?.mesh]);
      back();
    }
    this.live.paste(r, g.ui.liveBox, this.high > 16 ? 1 : this.onCam ? 0 : 0.35);
  }
  /** 小地图上的直升机 */
  dots() {
    const { air } = this.g.pursuit;
    return {
      air: air.out ? { x: air.body.pos.x, z: air.body.pos.z, yaw: wrapAngle(air.body.yaw), alert: air.sees, spot: air.state === 'search' ? { x: air.spot.x, z: air.spot.z, r: SPOT } : null } : null,
      press: this.state === 'base' ? null : { x: this.news.pos.x, z: this.news.pos.z },
    };
  }
}
