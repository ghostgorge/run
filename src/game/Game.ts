import { t } from '../core/lang';
import { ACESFilmicToneMapping, Frustum, type InstancedMesh, Matrix4, type Mesh, PCFShadowMap, type PerspectiveCamera, Quaternion, Scene, type SkinnedMesh, type Sprite, Vector3, WebGLRenderer } from 'three';
import { LaneGraph } from '../ai/LaneGraph';
import { CameraRig } from '../camera/CameraRig';
import { GameAudio } from '../core/audio';
import { Input } from '../core/input';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';
import { Physics, STEP_DT } from '../core/physics';
import { saveSettings, settings } from '../core/settings';
import { Effects } from '../fx/Effects';
import { Post } from '../render/Post';
import { RearView } from '../render/RearView';
import { PHONE } from '../core/device';
import { frame } from '../core/frame';
import { landscape } from '../core/toy';
import { Blobs } from '../fx/Blobs';
import { mark, score, Trial } from './Trial';
import { Glows } from '../fx/Glows';
import { BlockView } from '../police/BlockView';
import { BLOCK_NAME, Pursuit } from '../police/Pursuit';
import { RESPONSE } from '../police/response';
import { Traffic } from '../traffic/Traffic';
import { show } from '../ui/dom';
import { drawBaseMap, type Intel, toMap } from '../ui/map';
import type { TouchUi } from '../ui/TouchUi';
import { Lights } from '../fx/Lights';
import { Rain } from '../fx/Rain';
import { COND, seenInDark } from '../core/conditions';
import { AIR } from '../world/air';
import { Climate, type SkyKind, TIMES, WEATHER } from '../world/climate';
import { BROKEN } from '../vehicle/damage';
import { Ui } from '../ui/Ui';
import { Chatter } from '../voice/Chatter';
import { Player as VoicePlayer } from '../voice/Player';
import { caption, type Cue, URGENT } from '../voice/script';
import { dashInfo } from '../vehicle/cockpit';
import { EIGHT } from '../race/rivals';
import { keep, money, save } from '../race/store';
import { policeboat, speedboat } from '../vehicle/boats';
import { createVehicleModel } from '../vehicle/models';
import { VEHICLES, type VehicleSpec } from '../vehicle/specs';
import { tuned } from '../vehicle/tuning';
import type { DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import type { VehicleView } from '../vehicle/VehicleView';
import { warmFigures } from '../foot/figure';
import { CIVIL, PLAYER, POLICE } from '../foot/outfits';
import { waterAt } from '../foot/water';
import { Environment } from '../world/environment';
import { districtAt, dockPoint, DOCKS, riverMask, riverX, SPAWNS, WATER_Y } from '../world/layout';
import { tide } from '../vehicle/Hull';
import { lanePose } from '../world/lanes';
import { PARK_LAKE } from '../world/textures';
import { World } from '../world/World';
import { Breakables } from './Breakables';
import { Fleet } from './Fleet';
import { colorName } from './names';
import { ParkedCars } from './ParkedCars';
import { BAY_L, BAY_W, bayIcon, pickBays, RepairBays } from './RepairBays';
import { Jobs } from './Jobs';
import { SprayBooth } from './SprayBooth';
import { pin } from '../ui/pins';
import { Wrecks } from './Wrecks';
import { Racing } from './Racing';
import { Harbor } from './Harbor';
import { PARKED, type Ride, Rides } from './Rides';
import { Sky } from './Sky';
import { Street } from './Street';
import type { Suspect } from '../police/suspect';

export type Mode = 'loading' | 'garage' | 'drive' | 'pause' | 'map' | 'busted' | 'result';
const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
/** 手机画面三档：流畅、均衡、清晰。倍率上限与下限、多慢就降（毫秒）、多快才升 */
const TIER = { ratio: [1.3, 1.6, 2], floor: [1, 1.15, 1.3], slow: [22.5, 23.5, 34], fast: [17.6, 17.6, 24], reach: [0.32, 0.4, 0.46] };
const QUALITY = { phone: { ratio: 2, shadow: 0, far: 0, cars: 11, grass: [0, 0], lamps: 3, rain: 0.35 }, low: { ratio: 1, shadow: 1024, far: 200, cars: 16, grass: [0, 0], lamps: 5, rain: 0.45 }, medium: { ratio: 1.5, shadow: 2048, far: 360, cars: 24, grass: [14, 120], lamps: 8, rain: 0.75 }, high: { ratio: 2, shadow: 3072, far: 460, cars: 30, grass: [20, 150], lamps: 10, rain: 1 } } as const;
const CHIPS: Record<string, [number, number, number]> = { bench: [0.36, 0.2, 0.1], crate: [0.42, 0.28, 0.14], bale: [0.62, 0.45, 0.16], hydrant: [0.6, 0.1, 0.06], bin: [0.12, 0.3, 0.18], cone: [0.8, 0.2, 0.05] };
const _m = new Matrix4();
const _v = new Vector3();
const WILD = new Set(['云岭', '绿野镇', '麦田', '河东', '环城高速', '银水河']);

export class Game {
  readonly renderer: WebGLRenderer;
  /** 后期处理；低画质时没有 */
  private post: Post | null = null;
  private rear!: RearView;
  private grassFor = '';
  readonly scene = new Scene();
  readonly world = new World();
  readonly input: Input;
  readonly audio = new GameAudio();
  readonly voice = new VoicePlayer();
  readonly chatter = new Chatter(this.voice, (p) => this.hear(p));
  readonly fx = new Effects();
  ui: Ui;
  readonly racing = new Racing(this);
  physics!: Physics;
  rig!: CameraRig;
  car!: VehiclePhysics;
  view!: VehicleView;
  /** 玩家当前（或刚下来）的车 */
  ride!: Ride;
  rides!: Rides;
  harbor!: Harbor;
  street!: Street;
  sky!: Sky;
  /** 玩家所在的路名 */
  place = '野地';
  breakables!: Breakables;
  parked!: ParkedCars;
  traffic!: Traffic;
  pursuit!: Pursuit;
  readonly glows = new Glows();
  readonly lights = new Lights();
  readonly climate = new Climate();
  rain!: Rain;
  readonly wrecks = new Wrecks(this);
  bays!: RepairBays;
  readonly booth = new SprayBooth(this);
  jobs!: Jobs;
  readonly fleet = new Fleet(this.glows);
  readonly blocks = new BlockView();
  /** 开局星级 */
  stars = 2;
  private env!: Environment;
  mode: Mode = 'loading';

  private vehicle = 0;
  private readonly colors = VEHICLES.map(() => 0);
  /** 现在开的是选车时选的那辆 */
  private mine = true;
  private spawn = 0;
  private spawns: { x: number; y: number; z: number; yaw: number }[] = [];
  private acc = 0;
  private time = 0;
  private last = 0;
  private orbit = 0;
  private orbitTilt = 0;
  private idle = 0;
  private readonly blend = { t: 1, pos: new Vector3(), rot: new Quaternion(), fov: 60 };
  private whereTimer = 0;
  private driven = 0;
  /** 屏幕上显示的警方行动对象：步行时是人，否则是车 */
  get me(): Suspect { return this.street?.on ? this.street.player : this.car; }
  private stuck = 0;
  private sinking = 0;
  private busy = false;
  private lockPauseAt = -1e9;
  private wantLock = false;
  private scrape = 0;
  /** 动态分辨率 */
  private scale = 1;
  private frames = 0;
  private frameTime = 0;
  private tier = -1;
  /** 上次降分辨率以后稳了几秒 */
  private calm = 0;
  private strain = 0;
  /** 自动化测试可以直接写入操作 */
  override: DriveInput | null = null;
  /** 为真时停掉自动循环，由测试逐帧推进 */
  manual = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.audio.onReady = (c, end, street) => this.voice.attach(c, end, street, () => this.audio.squelch());
    this.input = new Input(canvas);
    this.ui = this.face();
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    // 逐个查编译错误会让显卡停下来等，正式版不查
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    if (!PHONE) return;
    // 手机上静态模型传给显卡后就没有备份了，显卡被系统收回只能重新载入
    canvas.addEventListener('webglcontextlost', () => { this.manual = true; mark.clear(); this.ui.trial.lost(); });
    addEventListener('pagehide', () => mark.clear());
  }

  /** 建一套界面；换语言时整套重建 */
  private face() {
    return new Ui({
      vehicle: (i) => this.pickVehicle(i),
      color: (i) => { this.colors[this.vehicle] = i; this.ride.color = this.palette(this.car.spec)[i]; this.view.model.setColor(this.ride.color); this.ui.showVehicle(this.car.spec, this.vehicle, i, this.palette(this.car.spec)); this.audio.tick(); },
      spawn: (i) => this.pickSpawn(i),
      stars: (n) => this.pickStars(n),
      retry: () => this.retry(),
      start: () => this.start(),
      resume: () => this.resume(),
      garage: () => this.toGarage(),
      reset: () => { this.resume(); this.recover(); },
      closeMap: () => this.resume(),
      teleport: (i) => {
        if (this.pursuit.wanted.stars || this.racing.race || this.jobs.active) return;
        this.spawn = i;
        this.ui.showSpawn(i);
        this.resume();
        this.cut(() => { this.placeAt(this.spawns[i]); this.restock(); });
      },
      track: (i) => { this.jobs.track(i); this.resume(); },
      quitJob: () => { this.jobs.quit(); this.resume(); this.ui.toast(t('这一单不做了')); },
      settings: () => this.applySettings(),
      climate: () => this.resetClimate(),
      sound: (high) => this.audio.tick(high),
      lang: () => this.relang(),
      race: (on) => this.pickMode(on),
      trial: (on) => { if (on) this.startTrial(); else this.endTrial(false); },
      restart: () => { if (this.racing.race) { this.mode = 'drive'; this.toGrid(); } },
      tuning: (on) => { this.closeup = on; this.idle = 0; },
      tuned: () => this.refit(),
      press: (a) => this.input.press(a),
      can: (i) => this.booth.tap(i),
      air: (mode) => { this.audio.tick(mode === 'full'); this.sky.view(mode); },
    }, {
      track: (id) => { if (this.racing.choose(id) && this.racing.on) this.cut(() => { this.placeAt(this.home); this.restock(); }); },
      foe: (id) => this.racing.challenge(id),
      ghost: (o) => this.racing.haunt(o),
      toast: (s) => this.ui.toast(s, 2600),
      begin: () => this.start(),
      cancel: () => { this.audio.tick(); this.racing.cancel(); },
      again: () => this.toGrid(),
      garage: () => this.toGarage(),
      sound: (high) => this.audio.tick(high),
    }, this.input);
  }
  private base!: HTMLCanvasElement;
  /** 换界面语言：重建界面，恢复到眼下的画面 */
  private relang() {
    settings.lang = settings.lang === 'en' ? 'zh' : 'en';
    saveSettings();
    this.ui.dispose();
    this.ui = this.face();
    this.dress();
    this.ui.screen(this.mode === 'pause' ? 'pause' : 'garage');
    this.audio.tick(true);
  }
  /** 界面建好后，把当前的选择填进去 */
  private dress() {
    this.ui.ready(this.base);
    this.ui.race.bind((id) => this.racing.route(id));
    this.ui.setSpawnPoints(this.spawns);
    this.ui.showSpawn(this.spawn);
    this.ui.showStars(this.stars);
    this.ui.setMode(this.racing.on);
    this.ui.race.racing(!!this.racing.race);
    const own = VEHICLES[this.vehicle];
    if (this.view) this.ui.showVehicle(tuned(own, save.kits[own.id]), this.vehicle, this.colors[this.vehicle], this.palette(own));
  }
  /** 能选的车漆：自带的，加上从八人榜赢来的 */
  private palette(spec: VehicleSpec) { return [...spec.colors, ...EIGHT.filter((b) => save.beaten.includes(b.id)).map((b) => b.color).reverse()]; }
  private pickMode(on: boolean) {
    if (this.racing.on === on || this.mode !== 'garage' || this.racing.matching) return;
    this.racing.on = on;
    this.audio.tick(on);
    this.ui.setMode(on);
    this.cut(() => { this.placeAt(this.home); this.restock(); });
  }
  /** 选车时停在哪 */
  private get home() { return this.racing.on ? this.racing.home : this.spawns[this.spawn]; }

  async load() {
    const died = PHONE ? mark.get() : null;
    if (PHONE) mark.set('load');
    this.resetClimate();
    this.fleet.lights = this.lights;
    this.env = new Environment(this.scene, this.renderer, this.climate);
    // 招牌、路牌和车身上的字都画在贴图里，字体得先到位
    await Promise.race([Promise.all(['600 40px', '700 40px'].map((f) => document.fonts.load(`${f} "Barlow Condensed"`, 'POLICE'))), new Promise((r) => setTimeout(r, 4000))]).catch(() => {});
    await this.world.build((p, l) => this.ui.progress(p, l));
    this.scene.add(this.world.group, this.fx.group);
    this.world.setAnisotropy(Math.min(PHONE ? 4 : 8, this.renderer.capabilities.getMaxAnisotropy()));
    this.ui.progress(0.82, t('装上物理'));
    await new Promise((r) => setTimeout(r, 0));
    this.physics = await Physics.create();
    const c = this.world.colliders;
    this.physics.addTerrain(this.world.terrain);
    this.physics.addSoup(c.roads.asphalt, 'asphalt');
    this.physics.addSoup(c.roads.dirt, 'dirt');
    this.physics.addBoxes(c.boxes);
    this.physics.addCylinders(c.cyls);
    this.breakables = new Breakables(this.physics, this.world.props, this.world.field);
    this.breakables.onBreak = (p, v, at, by) => {
      this.world.lampSwitch(p, false);
      const chips = CHIPS[p.type];
      if (chips) this.fx.shards(at, by.vel, chips);
      else this.fx.sparks(at, by.vel, v * 0.5);
      if (by !== this.car) { this.audio.clank((v / 22) * Math.max(0, 1 - at.distanceTo(this.me.pos) / 70)); return; }
      if (v > 8) this.pursuit.crime('property', this.car);
      this.audio.clank(v / 22);
      this.rig.bump(Math.min(0.5, v / 60));
      this.input.rumble(0.4, 0.5, 120);
    };
    this.climate.onFlash = (far) => this.audio.thunder(far);
    this.breakables.onRestore = (p) => this.world.lampSwitch(p, true);
    this.rain = new Rain(this.physics);
    this.scene.add(this.rain.group);
    // 先更新一次碰撞查询，才能量路肩的高低
    this.physics.world.step();
    this.bays = new RepairBays(pickBays(this.world.parked, this.world.net, this.physics));
    this.scene.add(this.bays.group);
    // 画了线的地方不长草
    for (const b of this.bays.bays) this.world.feet.add(b.x, b.z, BAY_W + 0.6, BAY_L + 0.8, b.yaw);
    this.parked = new ParkedCars(this.physics, this.world.parked);
    this.scene.add(this.fleet.group, this.blocks.group, this.glows.mesh);
    if (PHONE) { this.fleet.blobs = this.blobs; this.scene.add(this.blobs.mesh); }
    this.rides = new Rides(this.physics, this.scene);
    this.harbor = new Harbor(this.physics, this.rides, this.scene, this.world.barges);
    this.police();
    this.street = new Street(this);
    this.scene.add(this.street.group);
    this.jobs = new Jobs(this);
    this.scene.add(this.jobs.group);
    this.pursuit.air.canopies = this.world.canopies;
    this.sky = new Sky(this);
    this.scene.add(this.sky.group, this.racing.group);
    this.physics.world.step();
    this.rig = new CameraRig(this.physics);
    this.rear = new RearView();
    this.spawns = SPAWNS.map((s) => {
      const road = this.world.net.road(s.road);
      let at = s.t * road.length;
      let p = lanePose(this.world.net, road, at, s.lane, s.reverse ? -1 : 1);
      for (let k = 0; k < 12 && this.world.parked.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 9); k++) p = lanePose(this.world.net, road, (at += 6), s.lane, s.reverse ? -1 : 1);
      return p;
    });
    // 先把人雕好，免得出场时卡一下
    const cast = [PLAYER, ...Object.values(POLICE).flat(), ...CIVIL];
    let made = 0;
    for (const _ of warmFigures(cast)) if (++made % 4 === 0) { this.ui.progress(0.84 + (0.1 * made) / (cast.length * 2), t('叫人就位')); await new Promise((r) => setTimeout(r, 0)); }
    this.ui.progress(0.95, t('编译画面'));
    await new Promise((r) => setTimeout(r, 0));
    const base = drawBaseMap(this.world);
    { const g = base.getContext('2d')!; for (const b of this.bays.bays) bayIcon(g, toMap(b.x), toMap(b.z), 13); for (const q of this.world.shops) pin(g, 'spray', toMap(q.x), toMap(q.z), 14); for (const d of DOCKS) { const q = dockPoint(d, 0, 26); pin(g, 'boat', toMap(q.x), toMap(q.z), 14); } }
    dashInfo.map = base;
    this.base = base;
    this.dress();
    this.applySettings();
    this.bind();
    this.pickVehicle(Math.max(0, VEHICLES.findIndex((v) => v.id === save.car)), true);
    this.restock();
    this.ui.showSpawn(this.spawn);
    this.ui.showStars(this.stars);
    this.fleet.warm(['sedan', 'suv', 'pickup', 'sport', 'hyper', 'coupe', 'muscle', 'hatch', 'wagon', 'van', 'truck', 'taxi', 'patrol', 'interceptor', 'swat', 'armor']);
    await this.compile();
    this.mode = 'garage';
    this.ui.screen('garage');
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    if (!PHONE) return;
    this.world.release(this.renderer);
    mark.clear();
    if (died) this.ui.trial.died(died);
  }

  // ───────── 自动试驾 ─────────
  private trial: Trial | null = null;
  /** 手机上没法开车，就让车自己开一段，看看流不流畅 */
  private startTrial() {
    if (this.mode !== 'garage' || this.busy || this.racing.matching) return;
    if (this.racing.on) { this.racing.on = false; this.ui.setMode(false); }
    void landscape();
    this.spawn = 0;
    this.ui.showSpawn(0);
    this.pickStars(3);
    this.placeAt(this.home);
    this.restock();
    this.scale = 1;
    this.resize();
    this.trial = new Trial(this.car, this.traffic.graph, () => [...this.traffic.cars.map((c) => c.nowPos), ...this.pursuit.units.map((u) => u.car.pos)], () => this.recover(true));
    this.start();
    this.ui.showKeys(false);
    mark.set('drive');
  }
  private trying(ms: number) {
    const { trial } = this;
    if (!trial || this.mode !== 'drive') return;
    trial.frame(ms);
    this.ui.trial.going(trial.left);
    // 只看流不流畅，车别真的撞坏
    if (this.car.damage.hp < 60) { this.car.repair(); this.broken = 0; }
    if (trial.done) this.endTrial(true);
  }
  private endTrial(finished: boolean) {
    const { trial } = this;
    if (!trial) return;
    this.trial = null;
    mark.clear();
    this.ui.trial.going(null);
    this.toGarage();
    if (!finished) return;
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
    const k = devicePixelRatio || 1;
    this.ui.trial.result({ ...score(trial.frames), size: [this.canvas.width, this.canvas.height], screen: [Math.round(innerWidth * k), Math.round(innerHeight * k)], scale: this.scale, gpu, software: /swiftshader|llvmpipe|software|basic render/i.test(gpu) });
  }

  /**
   * 手机：载入时把每样东西都真画一遍（只画两个像素）。
   * 模型、贴图、着色器都先交给显卡，开车时就不会边开边传、一下一下地卡。
   */
  private async prewarm() {
    const { renderer: r, scene, rig, world } = this;
    // 车内视角的内饰也先造好
    const cabin = this.view.model.enter?.();
    if (cabin) cabin.group.visible = false;
    // 路边的摩托、岸边的船平时靠近了才造，这里先各造一份
    const extra = [speedboat, policeboat, ...VEHICLES.filter((v) => v.bike)].map((s) => createVehicleModel(s, 0xffffff).root);
    scene.add(...extra);
    const undo: (() => void)[] = [];
    const list: Mesh[] = [];
    scene.traverse((o) => {
      const { visible, frustumCulled } = o;
      const { mask } = o.layers;
      const m = o as InstancedMesh;
      const count = m.isInstancedMesh ? m.count : 0;
      undo.push(() => { o.visible = visible; o.frustumCulled = frustumCulled; o.layers.mask = mask; if (m.isInstancedMesh) m.count = count; });
      o.visible = true;
      if (!(o as Mesh).isMesh && !(o as Sprite).isSprite) return;
      o.frustumCulled = false;
      if (m.isInstancedMesh && !m.count) m.count = 1;
      o.layers.set(30);
      list.push(o as Mesh);
    });
    const cam = rig.camera;
    const draw = (some: Mesh[]) => {
      for (const o of some) o.layers.set(0);
      r.setViewport(0, 0, 2, 2);
      r.render(scene, cam);
      for (const o of some) o.layers.set(30);
    };
    const pause = () => new Promise((ok) => requestAnimationFrame(ok));
    try {
      const step = 28;
      for (let i = 0; i < list.length; i += step) { draw(list.slice(i, i + step)); this.ui.progress(0.95 + (0.045 * i) / list.length, t('编译画面')); await pause(); }
      const swap = [...world.spares()];
      for (let i = 0; i < swap.length; i += step) {
        const some = swap.slice(i, i + step);
        const old = some.map(([m]) => m.geometry);
        // 同一块地有远近两份，分两次画
        for (const k of [0, 1]) { const half = some.filter((_, j) => j % 2 === k); for (const [m, g] of half) m.geometry = g; draw(half.map(([m]) => m)); }
        some.forEach(([m], j) => { m.geometry = old[j]; });
        await pause();
      }
      // 直播小窗画在另一块画布上，每种材质也先过一遍
      const kinds = new Map<string, Mesh>();
      for (const m of list) if (!Array.isArray(m.material)) kinds.set(`${m.material.uuid}|${(m as InstancedMesh).isInstancedMesh}|${(m as SkinnedMesh).isSkinnedMesh}|${Object.keys(m.geometry.attributes).join()}`, m);
      const { live } = this.sky;
      r.setRenderTarget(live.target);
      draw([...kinds.values()]);
      r.setRenderTarget(null);
      live.paste(r, { x: 0, y: 0, w: 2, h: 2 }, 0);
    } finally {
      for (const f of undo) f();
      // 只拿出场景，不主动清材质，着色器才会留着
      for (const o of extra) o.removeFromParent();
      this.resize();
    }
  }
  /** 让显卡在后台并行编译所有着色器，免得开局时一个一个地卡 */
  private async compile() {
    const { renderer: r, scene, rig } = this;
    this.env.update(rig.camera.position, 0, true);
    r.setRenderTarget(this.post?.target ?? null);
    const done = r.extensions.has('KHR_parallel_shader_compile') ? r.compileAsync(scene, rig.camera) : r.compile(scene, rig.camera);
    r.setRenderTarget(null);
    await Promise.race([done, new Promise((ok) => setTimeout(ok, 12000))]);
    if (PHONE) await this.prewarm();
  }

  // ───────── 车流与警方 ─────────
  private police() {
    const graph = new LaneGraph(this.world.net);
    graph.settle((x, y, z) => this.physics.groundY(x, y, z));
    this.traffic = new Traffic(this.physics, graph);
    this.traffic.occupied = (p) => (this.car && this.car.pos.distanceTo(p) < 16) || this.rides.left.some((r) => r.car.pos.distanceTo(p) < 10) || (this.street?.on && this.street.player.pos.distanceTo(p) < 14) || this.racing.cars.some((c) => c.pos.distanceTo(p) < 16) || this.pursuit.units.some((u) => u.car.pos.distanceTo(p) < 13);
    const see = (p: Vector3) => this.fleet.visible(p);
    this.traffic.onHit = (_c, by, v) => { if (by === this.car && v > 4) { this.pursuit.crime('hitCar', this.car, clamp(v / 12, 0.4, 1.6)); if (v < 14) this.chatter.rude(_c.pos, _c.id); } };
    this.pursuit = new Pursuit(this.physics, graph, this.world.net, this.traffic, this.parked.cars, {
      radio: (t, c) => this.radio(t, c),
      stars: (now, before) => {
        if (now > before) {
          this.ui.starPop();
          this.audio.alert(true);
          this.ui.alert(t('{0} 星', now), t(RESPONSE[now].title));
          if (now > 1) this.sky.beat('stars');
          const c = this.racing.race && before === 0 ? 'dRace' : (['dStar1', 'dStar2', 'dStar3', 'dStar4', 'dStar5'] as const)[now - 1];
          this.radio(caption(c), c);
        }
      },
      lost: () => this.sky.beat('lost'),
      spotted: () => { this.audio.alert(true); this.sky.beat('found'); },
      escaped: (s) => { this.sky.beat('escaped'); this.audio.alert(false); const cash = this.racing.escaped(s.top, s.distance); this.ui.banner(t('甩掉了'), Ui.summary(s) + (cash ? t('。') + t('奖金 +{0}', money(cash)) : '') + (this.car.flats && !this.street.on ? t('。按 R 换轮胎、修车') : '')); },
      busted: () => this.fail(true),
      marine: () => { this.ui.alert(t('巡逻艇来了'), t('河上也有警察，靠岸换车或者甩开它')); this.audio.tick(true); },
      snipe: (from, dir) => this.street.snipe(from, dir),
      sky: (t, c) => { this.radio(t, c); if (c === 'dAir') this.sky.beat('air'); },
      shoot: (o, from, dir) => this.street.enemyFire(o, from, dir),
      ran: (o, v, box) => {
        const near = Math.max(0, 1 - o.pos.distanceTo(this.me.pos) / 60);
        this.audio.thud(near * Math.min(1, v / 14));
        if (!this.street.on && Math.hypot(box.x - this.car.pos.x, box.z - this.car.pos.z) < 1) { this.rig.bump(0.2); this.pursuit.crime('hurtPolice', this.car, 1.6); if (v > 13 && this.pursuit.wound(o, v * 4, this.car.fwd, this.car)) this.fx.puff(o.pos, 0.5); }
      },
      popped: (n) => { this.sky.beat('popped'); this.audio.pop(); this.rig.bump(0.35); this.input.rumble(0.8, 0.6, 260); this.ui.alert(t('爆胎'), n > 1 ? t('{0} 个轮胎被地刺扎破，车会跑偏、跑不快', n) : t('一个轮胎被地刺扎破')); },
      unitHit: (u, k) => {
        const near = Math.max(0, 1 - u.car.pos.distanceTo(this.me.pos) / 90);
        if (k > 3 && near > 0) { this.audio.crash(k * near * near); this.fx.sparks(_v.copy(u.car.pos).addScaledVector(u.car.up, 0.5).addScaledVector(u.car.impactDir, -0.9), u.car.vel, k); }
      },
      unitWrecked: (u) => { if (u.dist < 120) { this.sky.beat('wreck'); this.radio(caption('uWreck'), 'uWreck'); } this.fx.shards(_v.copy(u.car.pos).setY(u.car.pos.y + 0.8), u.car.vel, [0.1, 0.1, 0.11], 14); },
      ranBlock: () => { this.sky.beat('runBlock'); this.radio(caption('uThrough'), 'uThrough'); },
      block: (k) => { this.sky.beat(k); this.ui.alert(t('前方{0}', t(BLOCK_NAME[k])), { check: t('从缺口冲过去，或者绕道'), spikes: t('靠边躲开，压上去会爆胎'), wall: t('撞开缝隙，或者绕道'), fortress: t('装甲车封路，最好掉头') }[k]); this.audio.tick(true); },
    }, see);
  }
  private bustedTime = 0;
  /** 电台：字幕加录音；没有录音的设备至少有一声电流音 */
  radio(text: string, cue: Cue) {
    this.ui.radio(text);
    if (!settings.voice) this.audio.squelch();
    else if (typeof cue === 'string') this.voice.radio(cue, URGENT.has(cue));
    else this.voice.report(cue.road, cue.dir);
  }
  private chat() {
    const { pursuit, me } = this;
    this.chatter.step(STEP_DT, { onFoot: !!me.onFoot, speed: me.vel.length(), stars: pursuit.wanted.stars, chase: pursuit.wanted.state === 'chase' && !pursuit.isBusted, officers: pursuit.squad.officers, units: pursuit.units });
  }
  /** 声音从哪边来、有多远 */
  readonly hear = (p: Vector3) => {
    const cam = this.rig.camera;
    _v.copy(p).sub(cam.position);
    const distance = _v.length();
    const e = cam.matrixWorld.elements;
    return { distance, pan: (_v.x * e[0] + _v.y * e[1] + _v.z * e[2]) / (distance || 1) };
  };
  /** 一局结束：被捕或被击倒 */
  fail(caught: boolean) {
    if (this.mode === 'busted' || this.mode === 'result' || this.trial) return;
    this.booth.shut();
    this.jobs.busted();
    this.racing.busted();
    this.mode = 'busted';
    this.bustedTime = 0;
    this.wantLock = false;
    this.input.unlock();
    this.ui.busted({ ...this.pursuit.wanted.stats }, caught);
    this.sky.beat(caught ? 'busted' : 'dropped');
    if (caught) this.voice.shout('aBust', { distance: 3, pan: 0 });
    this.audio.alert(false);
  }
  /** 换成另一辆车；原来那辆留在原地 */
  setRide(r: Ride) {
    this.rides.leave(this.ride);
    if (this.ride.view.model.rider) this.ride.view.model.rider.visible = false;
    this.seat(r);
    this.mine = false;
  }
  private seat(r: Ride) {
    this.ride = r;
    this.car = r.car;
    this.view = r.view;
    this.audio.setVehicle(r.car.spec);
    this.sinking = this.stuck = 0;
  }
  /** 回到选车时选的那辆，清掉路上丢下的车 */
  private fresh() {
    this.booth.shut();
    this.jobs.reset();
    this.street.reset();
    this.rides.clear();
    this.harbor.clear();
    if (!this.mine) { this.pickVehicle(this.vehicle, true); return; }
    this.placeAt(this.home);
  }
  /** 电台里怎么称呼玩家 */
  describe() {
    if (this.street.on) return t('一名穿红夹克的人');
    const { spec } = this.car;
    return t(spec.boat ? '一艘{0}{1}' : '一辆{0}{1}', this.ride.siren ? t('被抢的') : t(colorName(this.ride.color)), t(spec.kind));
  }
  /** 重新铺满车流；选车时避开玩家停的那条车道 */
  private restock() {
    const { car, traffic, pursuit } = this;
    const parked = this.mode === 'garage' || this.mode === 'loading';
    traffic.closed = parked ? pursuit.graph.locate(car.pos.x, car.pos.z, car.pos.y, Math.atan2(car.fwd.x, car.fwd.z))?.link ?? null : null;
    traffic.refill(car.pos);
  }
  private pickStars(n: number) { this.stars = n; this.ui.showStars(n); this.audio.tick(n > 0); }
  /** 开始一局：按开局星级出警 */
  private engage() {
    this.resetClimate();
    this.view.lights = null;
    this.ui.hush();
    this.sky.reset();
    this.voice.silence();
    this.chatter.reset();
    this.car.repair();
    this.pursuit.begin(this.racing.race ? 0 : this.stars, this.car);
  }
  private retry() {
    if (this.mode !== 'busted') return;
    if (this.racing.race) { this.toGrid(); return; }
    this.cut(() => {
      this.pursuit.reset();
      this.fresh();
      this.mode = 'drive';
      this.restock();
      this.ui.screen('drive');
      this.engage();
      this.wantLock = true;
      this.input.lock();
    });
  }
  private intel(): Intel | null {
    const w = this.pursuit.wanted;
    const race = this.racing.intel();
    const jobs = this.jobs.intel();
    if (!w.stars && !race && !jobs) return null;
    return {
      ...race,
      jobs, free: !w.stars && !race && !this.jobs.active,
      units: this.pursuit.fleet.filter((u) => u.active).map((u) => ({ x: u.car.pos.x, z: u.car.pos.z, yaw: Math.atan2(u.car.fwd.x, u.car.fwd.z), alert: w.state === 'chase' })),
      blocks: this.pursuit.blocks.filter((b) => b.warned || b.age > 1.5).map((b) => ({ x: b.center.x, z: b.center.z, yaw: b.plan.center.yaw, half: (b.plan.to - b.plan.from) / 2, spikes: b.plan.kind === 'spikes' })),
      search: w.state === 'search' ? { x: w.last.x, z: w.last.z, r: w.radius } : null,
      feet: this.street.dots(),
      ...this.sky.dots(),
      beat: (this.time * 1.6) % 1,
    };
  }

  private bind() {
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'drive') this.pause(); });
    document.addEventListener('pointerlockchange', () => {
      // 锁定是异步的：等它生效时可能已经不需要了
      if (document.pointerLockElement && !this.wantLock) { this.input.unlock(); return; }
      if (document.pointerLockElement || !this.wantLock || this.mode !== 'drive') return;
      this.lockPauseAt = performance.now();
      this.pause();
    });
    this.canvas.addEventListener('click', () => { if (this.mode === 'drive') { this.wantLock = true; this.input.lock(); } });
    this.input.on((a) => {
      if (this.mode === 'garage' && this.racing.matching) { if (a === 'pause') this.racing.cancel(); return; }
      if (this.mode === 'result') { if (a === 'confirm' && this.racing.reported) this.toGrid(); return; }
      if (this.mode === 'garage') {
        const n = VEHICLES.length;
        if (a === 'pause') { if (this.ui.tuning) this.ui.setTune(false); return; }
        if (a === 'left') this.pickVehicle((this.vehicle + n - 1) % n);
        else if (a === 'right') this.pickVehicle((this.vehicle + 1) % n);
        else if (this.racing.on && (a === 'up' || a === 'down')) this.ui.race.step(a === 'up' ? -1 : 1);
        else if (a === 'up') this.pickSpawn((this.spawn + SPAWNS.length - 1) % SPAWNS.length);
        else if (a === 'down') this.pickSpawn((this.spawn + 1) % SPAWNS.length);
        else if (a === 'confirm') this.start();
        else if (this.racing.on) return;
        else if (a.startsWith('star')) this.pickStars(Number(a[4]));
        else if (a === 'view') this.pickStars((this.stars + 1) % 6);
        return;
      }
      if (this.mode === 'busted') { if (a === 'confirm' && this.bustedTime > 1) this.retry(); return; }
      if (a === 'pause') {
        if (performance.now() - this.lockPauseAt < 300) return;
        if (this.mode === 'drive') this.pause(); else this.resume();
      } else if (a === 'map') {
        if (this.mode === 'drive') this.openMap(); else if (this.mode === 'map') this.resume();
      } else if (this.mode === 'pause' && a === 'confirm') this.resume();
      else if (this.mode === 'drive') {
        if (this.racing.race && (a === 'live' || a === 'door')) this.ui.toast(a === 'live' ? t('比赛中没有新闻直播') : t('比赛中不能下车')); else if (a === 'live') this.sky.toggle(); else if (a === 'door') { if (!this.busy && this.sinking === 0) this.street.door(); } else if (this.street.on) { if (a !== 'lights') this.street.action(a); } else if (a === 'view') this.ui.toast(t('视角：{0}', t(this.rig.cycle())));
        else if (a === 'shove' || a === 'confirm') { if (this.booth.open) this.booth.pay(); else this.jobs.press(); }
        else if (a === 'reset') this.recover();
        else if (a === 'horn') { if (this.ride.view.model.beacon) { this.ride.siren = !this.ride.siren; this.ui.toast(this.ride.siren ? t('警笛开') : t('警笛关'), 900); } } else if (a === 'lights') { this.view.lights = !this.view.lit; this.audio.tick(); if (COND.dark > 0.5) this.ui.toast(this.view.lights ? t('车灯开') : t('关了车灯，警察更难发现你'), 1500); }
      }
    });
  }

  // ───────── 选车 ─────────
  private pickVehicle(i: number, silent = false) {
    this.vehicle = i;
    const spec = tuned(VEHICLES[i], save.kits[VEHICLES[i].id]);
    if (!silent) this.audio.tick();
    if (save.car !== spec.id) { save.car = spec.id; keep(); }
    this.view?.dispose();
    this.car?.dispose();
    this.seat(this.rides.make(spec, this.palette(spec)[this.colors[i]] ?? spec.colors[0]));
    this.mine = true;
    this.idle = 0;
    this.placeAt(this.home);
    this.ui.showVehicle(spec, i, this.colors[i], this.palette(spec));
  }
  /** 装了新零件：原地换成改好的车 */
  private refit() {
    if (this.mode !== 'garage') return;
    this.pickVehicle(this.vehicle, true);
  }
  /** 改装时镜头凑近一些 */
  private closeup = false;
  private zoom = 1;
  private pickSpawn(i: number) {
    if (i === this.spawn) return;
    this.spawn = i;
    this.audio.tick();
    this.ui.showSpawn(i);
    this.cut(() => { this.placeAt(this.spawns[i]); this.restock(); });
  }
  placeAt(p: { x: number; y: number; z: number; yaw: number }) {
    if (this.street.on) this.street.reset();
    if (this.car.hull) this.ashore();
    const y = this.physics.groundY(p.x, p.y + 3, p.z) ?? p.y;
    this.car.place(p.x, y + 0.04, p.z, p.yaw);
    this.car.body.setLinearDamping(0);
    if (!this.pursuit.wanted.stars || this.car.damage.dead) { this.car.repair(); this.broken = 0; this.view.model.setColor(this.ride.color); }
    this.pursuit.trail.clear();
    this.traffic.clearAround(p.x, p.z, 15);
    this.fx.reset();
    this.sinking = this.stuck = 0;
    this.rig.snap(this.car);
    this.acc = 0;
    // 让悬挂先落稳
    for (let k = 0; k < 24; k++) { this.car.pre(IDLE); this.physics.world.step(); this.car.post(); }
    this.car.prevPos.copy(this.car.pos);
    this.car.prevRot.copy(this.car.rot);
  }
  /** 换回选车时选的那辆，停在原地 */
  own() {
    const { pos, fwd } = this.car;
    const at = { x: pos.x, y: pos.y, z: pos.z, yaw: Math.atan2(fwd.x, fwd.z) };
    this.ashore();
    this.car.place(at.x, at.y + 0.04, at.z, at.yaw);
    this.settled();
  }
  /** 开着船却要回到路上：船留在水里，换回自己的车 */
  private ashore() {
    this.rides.leave(this.ride);
    if (this.ride.view.model.rider) this.ride.view.model.rider.visible = false;
    const own = VEHICLES[this.vehicle];
    const spec = tuned(own, save.kits[own.id]);
    this.seat(this.rides.make(spec, this.palette(spec)[this.colors[this.vehicle]] ?? spec.colors[0]));
    this.mine = true;
  }
  /** 船回到河中间，船头顺着河 */
  private refloat() {
    const { car } = this;
    const z = clamp(this.me.pos.z, -1000, 1000);
    const slope = (riverX(z + 2) - riverX(z - 2)) / 4;
    const k = car.fwd.z < 0 ? -1 : 1;
    if (this.street.on) this.street.reset();
    car.place(riverX(z) + 6, WATER_Y, z, Math.atan2(slope * k, k));
    car.body.setLinearDamping(0);
    if (!this.pursuit.wanted.stars || car.damage.dead) { car.repair(); this.broken = 0; this.view.model.setColor(this.ride.color); }
    this.fx.reset();
    this.settled();
    this.acc = 0;
  }
  start() {
    if (this.mode !== 'garage' || this.busy || this.racing.matching) return;
    this.audio.start();
    void this.voice.preload();
    this.audio.tick(true);
    void landscape();
    if (this.racing.on) { this.racing.match(); return; }
    this.blendFrom(1.25);
    this.rig.camera.clearViewOffset();
    this.rig.snap(this.car);
    this.mode = 'drive';
    this.traffic.closed = null;
    this.driven = 0;
    this.whereTimer = 0;
    this.ui.showKeys(true);
    this.ui.screen('drive');
    this.engage();
    this.wantLock = true;
    this.input.lock();
  }
  /** 上发车格：匹配完、再来一次、重新开始都走这里 */
  toGrid() {
    this.cut(() => {
      this.jobs.forget();
      this.pursuit.reset();
      this.street.reset();
      this.rides.clear();
      if (!this.mine) this.pickVehicle(this.vehicle, true);
      this.rig.camera.clearViewOffset();
      this.traffic.closed = null;
      this.placeAt(this.home);
      this.restock();
      this.racing.begin();
      this.mode = 'drive';
      this.driven = 0;
      this.whereTimer = 0;
      this.ui.showKeys(true);
      this.ui.screen('drive');
      this.engage();
      this.wantLock = true;
      this.input.lock();
    });
  }
  /** 直接挪了车之后：镜头跟上，清掉旧状态 */
  settled() {
    this.sinking = this.stuck = 0;
    this.broken = 0;
    this.pursuit.trail.clear();
    this.rig.snap(this.car);
    this.car.prevPos.copy(this.car.pos);
    this.car.prevRot.copy(this.car.rot);
  }
  release() { this.wantLock = false; this.input.unlock(); this.input.held.clear(); }
  private toGarage() {
    this.wantLock = false;
    this.input.unlock();
    this.cut(() => { this.jobs.forget(); this.racing.stop(); this.mode = 'garage'; this.orbit = this.orbitTilt = 0; this.ui.setMode(this.racing.on); this.ui.screen('garage'); this.pursuit.reset(); this.sky.reset(); this.ui.hush(); this.fresh(); this.restock(); });
  }
  blendFrom(seconds: number) {
    const c = this.rig.camera;
    this.blend.t = 0;
    this.blend.pos.copy(c.position);
    this.blend.rot.copy(c.quaternion);
    this.blend.fov = c.fov;
    this.blendTime = seconds;
  }
  private blendTime = 1;

  // ───────── 暂停 / 地图 / 复位 ─────────
  pause() { if (this.trial) { this.endTrial(false); return; } this.ui.working(this.jobs.active); this.mode = 'pause'; this.voice.silence(); this.wantLock = false; this.input.unlock(); this.input.held.clear(); this.ui.screen('pause'); }
  openMap() {
    this.mode = 'map';
    this.wantLock = false;
    this.input.unlock();
    this.input.held.clear();
    this.ui.screen('map');
    const { pos, fwd } = this.me;
    this.ui.openMap({ x: pos.x, z: pos.z, yaw: Math.atan2(fwd.x, fwd.z) }, this.intel(), this.jobs.active ? [] : this.jobs.board);
  }
  resume() {
    if (this.mode !== 'pause' && this.mode !== 'map') return;
    this.mode = 'drive';
    this.ui.screen('drive');
    this.last = performance.now();
    this.wantLock = true;
    this.input.lock();
  }
  /** 黑场切换 */
  cut(fn: () => void) {
    // 黑场期间又有新的切换时，以最后一次为准
    this.pending = fn;
    if (this.busy) return;
    this.busy = true;
    this.ui.fade(true);
    setTimeout(() => {
      const run = this.pending;
      this.pending = null;
      try { run?.(); } finally { this.busy = false; this.ui.fade(false); }
    }, 300);
  }
  private pending: (() => void) | null = null;
  /** 回到最近的路上，车头朝向尽量与当前一致 */
  private probe = 0;
  /** 万一被挤进实心路基里：头顶是没有架空的路面 */
  private buried(p: Vector3) {
    return this.world.net.query(p.x, p.z, 16).some((h) => { const s = h.road.samples[h.index]; return !s.bridge && h.y - p.y > 1.2 && h.dist - Math.abs(h.lateral) < 0.5 && h.lateral > s.clipL + 0.5 && h.lateral < s.clipR - 0.5 && this.world.terrain.height(p.x, p.z) < h.y - 1; });
  }
  recover(forced = false) {
    if (this.racing.race) { this.racing.back(); return; }
    if (this.street.on && this.pursuit.wanted.stars) { this.ui.toast(t('被追捕时，得自己找车')); return; }
    if (!forced && this.pursuit.wanted.stars && this.car.vel.length() > 4) { this.ui.toast(t('被追捕时，先停下来才能回到路上')); return; }
    if (this.car.hull && (!this.street.on || waterAt(this.me.pos.x, this.me.pos.z) !== null)) { this.cut(() => this.refloat()); return; }
    this.cut(() => {
      const { net } = this.world;
      const p = this.me.pos.clone();
      let hit = null;
      for (const r of [40, 120, 300, 900]) if ((hit = net.nearest(p.x, p.z, r, r < 100 ? p.y : undefined))) break;
      if (!hit) return this.placeAt(this.spawns[this.spawn]);
      const yaw = Math.atan2(this.car.fwd.x, this.car.fwd.z);
      const s = clamp(hit.s, 5, hit.road.length - 5);
      const a = lanePose(net, hit.road, s, 0, 1);
      const dir = Math.abs(wrapAngle(a.yaw - yaw)) < Math.PI / 2 ? 1 : -1;
      this.placeAt(dir > 0 ? a : lanePose(net, hit.road, s, 0, -1));
    });
  }

  // ───────── 设置 ─────────
  private applySettings() {
    const q = QUALITY[settings.quality];
    this.env.setShadowQuality(q.shadow, q.far);
    if (!settings.autoScale || this.tier !== settings.tier) this.scale = 1;
    this.tier = settings.tier;
    this.cars = q.cars;
    this.lights.max = q.lamps;
    if (this.rain) this.rain.density = q.rain;
    if (this.grassFor !== settings.quality) { this.grassFor = settings.quality; this.world.setGrass(q.grass[0], q.grass[1]); }
    this.world.reach = settings.quality === 'phone' ? TIER.reach[settings.tier] : settings.quality === 'low' ? 0.5 : settings.quality === 'high' ? 1.4 : 1;
    this.post?.dispose();
    this.post = settings.quality === 'low' || settings.quality === 'phone' ? null : new Post({ ao: true, rays: true, samples: settings.quality === 'high' ? 4 : 2 });
    this.resize();
    this.sky.sync();
  }
  private resize() {
    const { w, h } = frame;
    const q = QUALITY[settings.quality];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, PHONE ? TIER.ratio[settings.tier] : q.ratio) * this.scale);
    this.renderer.setSize(w, h, false);
    this.ui.layout();
    if (this.rig) { this.rig.camera.aspect = w / h; this.rig.camera.updateProjectionMatrix(); }
  }
  /** 连续偏慢就降分辨率，富余时再慢慢升回来 */
  private adapt(ms: number) {
    this.frames++;
    this.frameTime += ms;
    if (this.frameTime < 1000) return;
    const avg = this.frameTime / this.frames;
    if (settings.fps) this.ui.fps(PHONE ? `${Math.round(1000 / avg)} FPS　${this.canvas.width}×${this.canvas.height}` : `${Math.round(1000 / avg)} FPS　${Math.round(this.renderer.getPixelRatio() * 100)}%`);
    this.frames = this.frameTime = 0;
    if (!settings.autoScale) return;
    const old = this.scale;
    if (PHONE) {
      // “清晰”有 30 帧就不再降分辨率；另外两档以跟手为先，尽量守住 45 帧
      const top = Math.min(devicePixelRatio || 1, TIER.ratio[settings.tier]);
      const floor = Math.min(1, TIER.floor[settings.tier] / top);
      this.calm++;
      if (avg > TIER.slow[settings.tier]) { this.scale = Math.max(floor, this.scale - (avg > 33 ? 0.12 : 0.06)); this.calm = 0; } else if (avg < TIER.fast[settings.tier] && this.scale < 1 && this.calm > 12) this.scale = Math.min(1, this.scale + 0.04);
      if (old !== this.scale) this.resize();
      return;
    }
    if (avg > 22) this.scale = Math.max(0.5, this.scale - 0.12);
    else if (avg < 17.2 && this.scale < 1) this.scale = Math.min(1, this.scale + 0.04);
    if (old !== this.scale) this.resize();
    // 分辨率降到底还是卡：换低一档画质
    this.strain = avg > 25 && this.scale <= 0.5 ? this.strain + 1 : 0;
    if (this.strain < 4 || settings.chosen || settings.quality === 'low') return;
    this.strain = 0;
    this.scale = 0.75;
    settings.quality = settings.quality === 'high' ? 'medium' : 'low';
    saveSettings();
    this.applySettings();
    this.ui.showQuality();
    this.ui.toast(t('有点卡，画质已调到“{0}”，可以在暂停菜单里改', settings.quality === 'low' ? t('低') : t('中')));
  }

  // ───────── 主循环 ─────────
  private readonly frame = (now: number) => {
    requestAnimationFrame(this.frame);
    if (this.manual) return;
    const raw = now - this.last;
    this.last = now;
    if (raw > 0 && raw < 400) this.adapt(raw);
    if (this.trial) this.trying(raw);
    this.tick(clamp(raw / 1000, 0, 0.1));
  };

  /** 推进一帧；自动化测试也走这里 */
  tick(dt: number, draw = true) {
    this.input.poll();
    const driving = this.mode === 'drive';
    const busted = this.mode === 'busted';
    const ended = this.mode === 'result';
    if (busted) {
      // 被捕后慢动作收尾，再停住
      this.bustedTime += dt;
      if (this.bustedTime >= 1.1 && this.bustedTime - dt < 1.1) this.ui.screen('busted');
      dt *= this.bustedTime < 5 ? 0.3 : 0;
    }
    const live = driving || busted || ended || this.mode === 'garage';
    if (live) {
      this.time += dt;
      this.climate.step(dt, driving && settings.flow);
      this.acc += dt;
      let n = 0;
      while (this.acc >= STEP_DT && n++ < 6) { this.step(driving); this.acc -= STEP_DT; }
      if (n >= 6) this.acc = 0;
    }
    const alpha = clamp(this.acc / STEP_DT, 0, 1);
    this.view.first = driving && !this.street.on && this.rig.inside && !this.sky.full && !this.booth.open;
    this.view.update(alpha, live ? dt : 0);
    this.input.scene = !driving ? 'menu' : this.street.on ? 'foot' : 'car';
    // 停在选车画面时，趁空把内饰造好
    if (this.mode === 'garage' && (this.idle += dt) > 1.2) { this.idle = -1e9; if (!this.view.model.cockpit) { const c = this.view.model.enter?.(); if (c) c.group.visible = false; } }
    if (this.mode === 'garage') this.garageCamera(dt);
    else if (this.street.on && (driving || busted)) { this.street.controls(dt, driving); this.street.camera(dt, alpha); this.blendCamera(dt); } else if (driving || busted || ended) this.driveCamera(dt);
    if (this.mode !== 'garage') this.sky.frame(live ? dt : 0, alpha);
    if (this.sky.full) this.outside();
    const cam = this.eye;
    if (live) {
      this.fx.update(dt, driving || busted || ended ? [this.car, ...this.racing.cars.filter((c) => c.pos.distanceTo(this.car.pos) < 90), ...this.pursuit.units.filter((u) => u.dist < 90).map((u) => u.car), ...this.pursuit.boats.filter((u) => u.dist < 170).map((u) => u.car), ...this.rides.left.filter((r) => r.car.hull).map((r) => r.car)] : [], cam.position);
      this.smoke(dt);
      this.breakables.update(dt, cam.position);
      this.world.update(cam.position, this.time, dt);
    }
    cam.updateMatrixWorld();
    this.others(dt, alpha, live);
    this.env.update(cam.position, this.time, !!this.post);
    this.world.night.update(this.climate.mood.dense);
    this.rain.update(cam.position, this.sky.full ? _v.set(0, 0, 0) : this.me.vel, this.rig.inside && !this.street.on && !this.sky.full && this.mode === 'drive' ? (this.car.spec.bike || this.car.spec.boat ? 0.9 : 2.6) : 0.6, dt);
    this.expose(dt);
    this.sound(driving, dt);
    if (this.pursuit.known) this.pursuit.suspect = this.describe();
    if (driving || busted) this.hud(dt);
    if (draw) { this.paint(cam); this.fx.afterRender(); }
  }

  private readonly frustum = new Frustum();
  private cars = 24;
  /** 回到出发时选的时刻与天气 */
  private resetClimate() {
    const kind = (settings.sky in WEATHER ? settings.sky : 'clear') as SkyKind;
    this.climate.set((TIMES[settings.time] ?? TIMES[2]).hour, kind);
  }
  private readonly blobs = new Blobs();
  private exposure = 0;
  /** 曝光跟着天色走；从亮处进到暗处时慢慢适应 */
  private expose(dt: number) {
    const want = this.climate.mood.expo * (1 + 0.25 * this.climate.flash ** 2);
    this.exposure = this.exposure ? damp(this.exposure, want, 2.5, dt) : want;
    this.renderer.toneMappingExposure = this.exposure;
  }
  /** 夜色和雨雾里有多显眼：开着灯、站在路灯下一眼就能看见 */
  private conceal() {
    const { x, y, z } = this.me.pos;
    const lamp = this.world.night.at(x, z, y) * COND.dark;
    if (this.street.on) this.street.player.shade = COND.haze * seenInDark(lamp);
    else this.car.exposure = COND.haze * seenInDark(this.view.lit || this.ride.siren ? 1 : lamp * 0.8);
  }

  /** 正在从车里往外看，镜子要有画面 */
  private get mirrors() { return !!this.post && this.mode === 'drive' && !this.street.on && this.rig.inside && !this.sky.full && !this.car.spec.boat; }
  /** 当前画面用的镜头：平时是玩家的，全屏直播时是新闻机的 */
  get eye(): PerspectiveCamera { return this.sky.full ? this.sky.live.camera : this.rig.camera; }
  /** 从车外看：露出完整的车和人；返回一个函数恢复原样 */
  outside() {
    const m = this.view.model;
    const cockpit = m.cockpit?.group;
    const was = [m.cabin.visible, cockpit?.visible] as const;
    m.cabin.visible = m.under.visible = true;
    if (cockpit) cockpit.visible = false;
    m.kit?.man.whole(true);
    this.street.figure?.whole(true);
    return () => { m.cabin.visible = m.under.visible = was[0]; if (cockpit) cockpit.visible = !!was[1]; m.kit?.man.whole(false); this.street.figure?.whole(false); };
  }
  private paint(cam: PerspectiveCamera) {
    if (this.mirrors) this.rear.draw(this.renderer, this.scene, [this.view.model.root, this.world.grass?.mesh], settings.quality === 'high' ? 2 : 3);
    else if (!this.post) this.rear.off();
    if (!this.post) { this.renderer.render(this.scene, cam); this.sky.paint(this.renderer); return; }
    const fast = this.mode === 'drive' && !this.street.on && !this.sky.full && settings.shake ? smoothstep(30, 75, this.car.vel.length()) + (this.racing.burning ? 0.35 : 0) : 0;
    this.post.render(this.renderer, this.scene, cam, { speed: fast, hurt: this.street.on ? clamp(0.45 - this.street.player.hp / 100, 0, 0.45) * 2 : 0, time: this.time, tone: settings.amber ? 1 : 0, night: AIR.k.z, rays: this.climate.mood.rays, solar: this.climate.mood.solar });
    this.sky.paint(this.renderer);
  }
  /** 停放车、车流、警车、路障：更新并绘制 */
  private others(dt: number, alpha: number, live: boolean) {
    const cam = this.eye;
    const { fleet, glows, pursuit, traffic } = this;
    glows.begin();
    this.blobs.begin();
    if (PHONE && this.mode !== 'loading' && !(this.car.hull)) this.blobs.add(this.view.pos, this.view.rot, this.car.spec.width, this.car.spec.length);
    this.lights.begin(cam.position, this.frustum.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)));
    this.sky.lights(live ? dt : 0, cam);
    if (this.mirrors) this.rear.aim(this.view.pos, this.view.rot, this.view.model.eye.y + 0.08, this.car.spec.bike ? -0.9 : -this.car.spec.length * 0.46);
    fleet.begin(cam.position, _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), live ? dt : 0, [...(this.mirrors ? [this.rear.viewProj] : []), ...(this.sky.inset ? [this.sky.live.viewProj] : [])]);
    if (live) {
      const { pos } = this.me;
      this.parked.update(dt, pos);
      traffic.update(dt, pos, (p) => fleet.visible(p));
      pursuit.update(dt, this.me);
    }
    this.rides.update(alpha, live ? dt : 0, this.me.pos, (p) => fleet.visible(p));
    this.harbor.update(alpha, live ? dt : 0, this.me.pos, (p) => fleet.visible(p));
    this.harbor.police(pursuit.boats, alpha, live ? dt : 0, this.time, cam.position, glows, this.lights);
    if (this.view.model.rider) this.view.model.rider.visible = !this.street.on;
    this.view.driven = !this.street.on;
    for (const r of [this.ride, ...this.rides.left]) { r.view.flash(this.time, r.siren, glows, this.lights); if (r !== this.ride) r.view.driven = false; }
    this.view.beams(glows, this.lights, cam.position);
    this.parked.draw(fleet);
    traffic.draw(fleet, alpha);
    for (const u of pursuit.units) fleet.add(u.pose(alpha));
    this.racing.update(live ? dt : 0, alpha);
    fleet.end();
    if (this.mode !== 'garage' && this.mode !== 'loading') this.street.draw(live ? dt : 0, alpha, live);
    if (live && this.mode !== 'garage') this.wrecks.update(dt);
    this.jobs.frame(this.time, this.mode !== 'garage' && this.mode !== 'loading');
    this.bays.light();
    glows.end();
    this.blobs.end();
    this.lights.end(live ? dt : 0);
    this.blocks.update(pursuit.blocks);
  }
  private smokeTimer = 0;
  private smoke(dt: number) {
    if ((this.smokeTimer += dt) < 0.09) return;
    this.smokeTimer = 0;
    for (const u of this.pursuit.units) if (u.role === 'dead' && u.dist < 120 && u.car.pos.y > 0 && u.car.damage.fire <= 0) this.fx.smolder(_v.copy(u.car.pos).addScaledVector(u.car.up, u.car.spec.height * 0.6).addScaledVector(u.car.fwd, u.car.spec.axleF));
  }

  private controls(): DriveInput {
    if (this.street.on) return PARKED;
    if (this.sinking > 0) return IDLE;
    if (this.booth.brake) return this.booth.brake;
    if (this.trial) return this.trial.drive();
    if (this.override) return this.override;
    const i = this.input;
    return { throttle: i.throttle, brake: i.brake, steer: i.steer, handbrake: i.handbrake };
  }

  private step(driving: boolean) {
    const { car } = this;
    const { pursuit, traffic } = this;
    const { racing } = this;
    const ended = this.mode === 'result';
    const input = (racing.race && (driving || ended)) || (driving && racing.armed) ? racing.control(this.controls()) : driving ? this.controls() : IDLE;
    const { street, rides } = this;
    tide();
    if (driving && !street.on) this.breakables.pre(car);
    const chase = this.mode !== 'garage';
    if (chase) { street.pre(); pursuit.pre(this.me, street.boxes); }
    const rivals = racing.cars;
    const units = [...pursuit.units.map((u) => u.car), ...rides.left.map((r) => r.car), ...rivals];
    for (const c of rivals) if (c.pos.distanceTo(car.pos) < 140) this.breakables.pre(c, false);
    if (chase) racing.pre();
    for (const u of pursuit.units) if (u.dist < 140) this.breakables.pre(u.car, false);
    const sirens = pursuit.units.filter((u) => u.siren).map((u) => u.car.pos);
    if (chase && !street.on && (this.ride.siren || (pursuit.wanted.state === 'chase' && car.vel.length() > 14))) sirens.push(car.pos);
    traffic.pre([car, ...units], sirens);
    car.pre(input);
    rides.pre();
    if (chase || this.harbor.boats.length) this.harbor.pre();
    this.physics.world.step();
    car.post();
    rides.post();
    this.harbor.post();
    traffic.post();
    if (chase) { racing.post(); pursuit.post(this.me); street.step(driving); this.sky.step(); this.chat(); }
    if (this.mode === 'garage') return;
    for (const u of pursuit.units) if (u.dist < 110) { this.fx.step(u.car); this.wrecks.rub(u.car, false); }
    for (const c of rivals) if (c.pos.distanceTo(car.pos) < 110) { this.fx.step(c); this.wrecks.rub(c, false); }
    if (!car.hull) this.fx.step(car);
    this.wrecks.rub(car, true);
    this.wrecks.step();
    this.scrape = Math.max(0, this.scrape - STEP_DT);
    if (car.impact > 0.9 && !street.on) {
      const landing = car.impactDir.y > 0.8;
      const k = landing ? car.impact * 0.45 : car.impact;
      if (k > 1.1) {
        this.audio.crash(k);
        this.rig.bump(Math.min(1, k / 9));
        this.input.rumble(k / 10, k / 14, 90 + k * 14);
        if (k > 8) this.sky.beat(landing ? 'jump' : 'crash');
      }
      if (!landing && car.impact > 0.9 && this.scrape <= 0) {
        this.scrape = 0.05;
        const at = car.pos.clone().addScaledVector(car.up, car.spec.height * 0.35).addScaledVector(car.impactDir, -car.spec.width * 0.55);
        if (car.hitAt.lengthSq() > 0.01) at.copy(car.hitAt).applyQuaternion(car.rot).add(car.pos);
        this.fx.sparks(at, car.vel, car.impact);
        if (car.impact > 6) this.fx.shards(at, car.vel, [0.12, 0.12, 0.13], Math.min(10, car.impact | 0));
        // 刚碎的灯和玻璃
        const { corner: a, side: b } = car.damage.dents;
        const now = [a.x, a.y, a.z, a.w].filter((v) => v >= BROKEN).length + (b.w > 0.62 ? 1 : 0);
        if (now > this.broken) { this.fx.glass(at, car.vel, 22); this.audio.glass(); }
        this.broken = now;
      }
    }
    if (driving) { this.fixing(); this.booth.step(); this.jobs.step(); }
    this.hazards();
  }
  private broken = 0;
  /** 停进快修点 */
  private fixing() {
    const { car, bays, pursuit, street, ui } = this;
    if (street.on || car.hull) { if (bays.progress) { bays.progress = 0; ui.fixing(0); } return; }
    const { damage } = car;
    const worth = !damage.dead && damage.fire <= 0 && (damage.hp < 99 || damage.dents.any || car.flats > 0);
    const r = bays.step(car, STEP_DT, pursuit.wanted.stars > 0 && pursuit.watched, worth);
    if (r === 'seen') { if (this.time > this.nagged) { this.nagged = this.time + 5; ui.toast(t('警察正盯着你，先甩开再来修车'), 2400); } }
    if (r === 'done') {
      car.repair();
      this.broken = 0;
      this.audio.fixed();
      ui.banner(t('修好了'), pursuit.wanted.stars ? t('车况恢复如新。想让警察认不出来，得去喷漆店') : t('车况恢复如新'));
    }
    ui.fixing(r === 'fixing' ? bays.progress : 0);
    // 头一回撞得不轻，告诉玩家去哪儿修
    if (!this.told && damage.hp < 55 && damage.fire <= 0 && !damage.dead) { this.told = true; ui.toast(t('车况不好了，开到地图上有扳手的地方能修'), 4200); }
  }
  private nagged = 0;
  private told = false;

  /** 落水与翻车 */
  private hazards() {
    if (this.street.on) return;
    const { car } = this;
    const p = car.pos;
    if (car.hull) { this.afloat(car); return; }
    const lake = ((p.x - PARK_LAKE.x) / PARK_LAKE.rx) ** 2 + ((p.z - PARK_LAKE.z) / PARK_LAKE.rz) ** 2 < 1 && p.y < 8.7 && p.y > 4;
    if (this.sinking === 0 && (p.y < WATER_Y - 0.35 || lake)) {
      this.sinking = STEP_DT;
      this.audio.splash();
      this.sky.beat('water');
      this.fx.splash(p, car.vel.length());
      this.ui.toast(t('车掉进水里了'));
    } else if (this.sinking > 0) {
      this.sinking += STEP_DT;
      car.body.setLinearDamping(2.4);
      if (this.sinking > 1.3 && !this.busy) {
        if (waterAt(p.x, p.z) === null || this.racing.race) this.recover(true);
        else { this.sinking = 0; this.street.swimOut(); this.ui.toast(t('车沉了，先游上岸'), 2600); }
        return;
      }
    }
    if (car.up.y < 0.35 && car.vel.length() < 2.5) {
      this.stuck += STEP_DT;
      // 被追捕时翻了车，只能爬出来跑
      if (this.pursuit.wanted.stars && !this.racing.race) { if (this.stuck > 0.7 && this.stuck - STEP_DT <= 0.7) this.ui.toast(t('车翻了，按 F 爬出来'), 2600); } else if (this.stuck > 2.4 && !this.busy) { this.stuck = 0; this.recover(true); }
    } else this.stuck = 0;
    if ((this.probe += STEP_DT) > 0.5) { this.probe = 0; if (!this.busy && !this.street.on && this.buried(p)) this.recover(true); }
  }

  private beached = 0;
  /** 船：炸坏了会沉，搁浅了提醒怎么脱身 */
  private afloat(car: VehiclePhysics) {
    const hull = car.hull!;
    if (hull.slap > 2.4) { this.audio.splash(); this.rig.bump(Math.min(0.5, hull.slap / 14)); this.input.rumble(0.3, 0.4, 120); }
    if (hull.flood > 0.75 && !this.busy) { this.audio.splash(); this.street.swimOut(); this.ui.toast(t('船沉了，先游上岸'), 2600); return; }
    this.beached = hull.aground && car.vel.length() < 0.6 && car.throttle > 0.4 ? this.beached + STEP_DT : 0;
    if (this.beached > 1.6 && this.beached - STEP_DT <= 1.6) this.ui.toast(t('搁浅了，倒车退回水里，或者按 R'), 2800);
  }

  private driveCamera(dt: number) {
    const look = this.input.takeLook(dt);
    if (this.ui.pads?.looking) this.rig.hold();
    this.rig.look(look.x, look.y);
    this.rig.update(dt, this.car, this.view.model, this.view.pos, this.view.rot, this.input.lookBack);
    if (this.booth.open) { this.outside(); this.booth.camera(this.time); }
    this.blendCamera(dt);
  }
  /** 镜头切换时的过渡 */
  private blendCamera(dt: number) {
    const b = this.blend;
    if (b.t < 1) {
      b.t = Math.min(1, b.t + dt / this.blendTime);
      const e = smoothstep(0, 1, b.t);
      const c = this.rig.camera;
      c.position.lerpVectors(b.pos, c.position.clone(), e);
      c.quaternion.slerpQuaternions(b.rot, c.quaternion.clone(), e);
      c.fov = b.fov + (c.fov - b.fov) * e;
      c.updateProjectionMatrix();
    }
  }

  private garageCamera(dt: number) {
    const look = this.input.takeLook(dt);
    this.orbit -= look.x * 0.006;
    this.orbitTilt = clamp(this.orbitTilt + look.y * 0.004, -0.12, 0.6);
    const { car, rig } = this;
    const s = car.spec;
    const heading = Math.atan2(car.fwd.x, car.fwd.z);
    // 镜头在靠马路的一侧，人行道上的树和箱子不会挡住车
    const yaw = heading + 0.7 + Math.sin(this.time * 0.16) * 0.28 + this.orbit;
    const pitch = 0.13 + this.orbitTilt;
    const target = new Vector3(this.view.pos.x, this.view.pos.y + s.height * 0.42, this.view.pos.z);
    const dir = new Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    const c = rig.camera;
    this.zoom = damp(this.zoom, this.closeup ? 0.8 : 1, 5, dt);
    const want = (s.bike ? 5.4 : s.length * 1.5 + 3.4) * this.zoom;
    const dist = rig.reach(target, dir, want);
    c.position.copy(target).addScaledVector(dir, dist);
    c.up.set(0, 1, 0);
    c.lookAt(target);
    c.fov = 40;
    c.near = 0.2;
    // 主体让开左侧文字
    const { w, h } = frame;
    const wide = frame.uw > 1080;
    // 手机上：车在正中偏上，下面一排按钮不挡它
    if (PHONE) c.setViewOffset(w, h, 0, h * (frame.uw < 640 ? 0.1 : 0.07), w, h);
    else c.setViewOffset(w, h, wide ? -w * 0.02 : 0, wide ? h * 0.03 : h * 0.1, w, h);
    c.updateProjectionMatrix();
    this.view.model.cabin.visible = this.view.model.under.visible = true;
    if (this.view.model.cockpit) this.view.model.cockpit.group.visible = false;
  }

  /** 离得最近的三辆鸣笛警车 */
  private sirens() {
    const cam = this.rig.camera;
    return this.pursuit.fleet.filter((u) => u.siren && u.role === 'chase').map((u) => {
      _v.copy(u.car.pos).sub(cam.position);
      const distance = _v.length();
      _v.divideScalar(distance || 1);
      const { vel } = this.me;
      const closing = (vel.x - u.car.vel.x) * _v.x + (vel.y - u.car.vel.y) * _v.y + (vel.z - u.car.vel.z) * _v.z;
      const e = cam.matrixWorld.elements;
      return { distance, pan: _v.x * e[0] + _v.y * e[1] + _v.z * e[2], doppler: clamp(1 + closing / 343, 0.75, 1.3), phase: u.id * 0.37 };
    }).sort((a, b) => a.distance - b.distance).slice(0, 3);
  }

  private slipLevel = 0;
  private offLevel = 0;
  private sound(active: boolean, dt: number) {
    const { car } = this;
    let slip = 0;
    let off = 0;
    let n = 0;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      n++;
      slip = Math.max(slip, w.slip);
      if (w.surface === 'grass' || w.surface === 'dirt') off++;
    }
    this.slipLevel = damp(this.slipLevel, slip, 20, 1 / 60);
    this.offLevel = damp(this.offLevel, n ? off / n : 0, 10, 1 / 60);
    const walk = this.street.on;
    const inside = this.rig.inside && !walk;
    this.voice.step(dt, active || this.mode === 'busted');
    this.audio.nitro(active && this.racing.burning);
    this.audio.wash(active && !walk && car.hull ? clamp(car.vel.length() / 24, 0, 1) * (0.35 + 0.65 * clamp(car.hull.wet * 2, 0, 1)) : 0);
    const own = this.ride.siren && !walk ? [{ distance: 14, pan: 0, doppler: 1, phase: 0.3 }] : [];
    this.audio.rotor(active ? this.sky.noise(this.eye) : [], inside);
    this.audio.siren(active ? [...own, ...this.sirens()] : [], inside);
    this.surround(active, inside, walk);
    this.audio.update({ rpm: car.rpm, throttle: car.throttle, speed: walk ? 0 : car.vel.length(), slip: walk ? 0 : this.slipLevel, offroad: walk ? 0 : this.offLevel, inside, horn: active && !walk && !this.ride.view.model.beacon && this.input.horn, active: active && this.sinking < 0.3, engine: !walk });
  }

  private echo = 0;
  private wild = 0;
  private grind = 0;
  /** 周围的声音：雨、街道、回声、擦身而过的车、火 */
  private surround(active: boolean, inside: boolean, walk: boolean) {
    const { pos, vel } = this.me;
    const { climate, car } = this;
    this.listen -= 1;
    if (this.listen <= 0) {
      this.listen = 24;
      this.wild = WILD.has(districtAt(pos.x, pos.z)) ? 1 : 0;
      // 头顶有桥，或两边都是墙，就有回声
      const y = pos.y + 1.6;
      let walls = 0;
      const e = this.eye.matrixWorld.elements;
      for (const s of [1, -1]) { const d = this.physics.between(pos.x, y, pos.z, pos.x + e[0] * 26 * s, y, pos.z + e[2] * 26 * s); if (d !== null) walls += 1 - d / 30; }
      const over = this.physics.between(pos.x, y, pos.z, pos.x, y + 16, pos.z);
      this.echo = clamp((over !== null ? 0.75 : 0) + walls * 0.22, 0, 1);
    }
    // 贴着墙蹭
    const rub = !walk && car.impact > 0.12 && car.impact < 4 && car.impactDir.y < 0.6 ? clamp(car.vel.length() / 16, 0, 1) : 0;
    this.grind = damp(this.grind, rub, rub > this.grind ? 30 : 9, 1 / 60);
    let k = 0; let pan = 0;
    const e = this.eye.matrixWorld.elements;
    for (const c of this.traffic.cars) {
      const dx = c.pos.x - pos.x; const dz = c.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 26) continue;
      _v.set(0, 0, c.v).applyQuaternion(c.rot).sub(vel);
      const rel = _v.length();
      const q = clamp(rel / 32, 0, 1) * (1 - d / 26) ** 1.6;
      if (q > k) { k = q; pan = clamp((dx * e[0] + dz * e[2]) / Math.max(3, d), -0.85, 0.85); }
    }
    this.audio.around({ rain: active ? climate.rain : 0, cover: this.rain.cover, inside, night: COND.dark, wild: this.wild, wet: climate.wet, speed: walk ? 0 : car.vel.length(), echo: this.echo, fire: Math.max(0, this.wrecks.near), scrape: this.grind, pass: { k, pan }, health: walk ? 1 : car.damage.power }, 1 / 60);
  }
  private listen = 0;

  /** 触屏按键跟着眼下的情况换 */
  private pads(pads: TouchUi) {
    const { street, racing, car } = this;
    const p = street.player;
    show(pads.root, !this.trial);
    pads.sync({
      walk: street.on, boat: !!car.hull, nitro: !street.on && (racing.race ? true : racing.armed), race: !!racing.race, siren: !street.on && !!this.ride.view.model.beacon, lit: !!this.view.lit,
      live: this.sky.airing, aiming: street.on && this.input.touch.aim, paint: !!this.booth.open, cover: street.on && !!p.cover, crouched: street.on && p.crouched,
    });
  }
  private hud(dt: number) {
    const { car, ui } = this;
    const { pos, vel, fwd } = this.me;
    const walk = this.street.on;
    this.street.hud(dt);
    if (ui.pads) this.pads(ui.pads);
    if (!walk) this.driven += car.vel.length() * dt;
    if (this.driven > 260) ui.showKeys(false);
    const gear = car.reversing ? 'R' : car.kmh < 1 && car.throttle < 0.05 ? 'N' : car.hull ? 'D' : String(car.gear);
    ui.drive(car.kmh, gear, car.rpm);
    ui.mini.draw(pos.x, pos.z, walk ? this.street.cam.yaw : Math.atan2(fwd.x, fwd.z), vel.length(), dt, this.intel(), walk);
    const w = this.pursuit.wanted;
    const { air } = this.pursuit;
    ui.wanted(w.stars, w.state, w.hidden, w.inside, this.pursuit.known, air.sees && !this.pursuit.eyes && !this.pursuit.squad.seen);
    ui.arrest(this.pursuit.arrest);
    ui.condition(walk ? [false, false, false, false] : car.wheels.map((q) => q.flat), walk ? 100 : car.damage.hp, !walk && car.damage.fire > 0, !walk && !!car.hull);
    this.racing.hud(dt);
    this.jobs.hud(dt);
    this.whereTimer -= dt;
    if (this.whereTimer <= 0) {
      this.whereTimer = 0.3;
      const hit = this.world.net.nearest(pos.x, pos.z, 26, pos.y);
      const area = districtAt(pos.x, pos.z);
      dashInfo.clock = this.climate.clock;
      ui.where((dashInfo.place = this.place = hit ? hit.road.name : riverMask(pos.x, pos.z) > 0.4 ? '河面' : '野地'), area, this.climate.clock);
      // 夜里和坏天气路上车少
      this.traffic.target = Math.round(this.cars * (this.racing.race ? (this.racing.solo ? 0 : 0.6) : 1) * (1 - 0.35 * COND.dark - 0.15 * this.climate.rain));
      this.conceal();
    }
  }
}
