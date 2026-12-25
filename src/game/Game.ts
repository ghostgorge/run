import { ACESFilmicToneMapping, Matrix4, PCFShadowMap, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';
import { CameraRig } from '../camera/CameraRig';
import { GameAudio } from '../core/audio';
import { Input } from '../core/input';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';
import { Physics, STEP_DT } from '../core/physics';
import { settings } from '../core/settings';
import { Effects } from '../fx/Effects';
import { drawBaseMap } from '../ui/map';
import { Ui } from '../ui/Ui';
import { VEHICLES } from '../vehicle/specs';
import { type DriveInput, VehiclePhysics } from '../vehicle/VehiclePhysics';
import { VehicleView } from '../vehicle/VehicleView';
import { Environment } from '../world/environment';
import { districtAt, SPAWNS, WATER_Y } from '../world/layout';
import { lanePose } from '../world/lanes';
import { PARK_LAKE } from '../world/textures';
import { World } from '../world/World';
import { Breakables } from './Breakables';
import { ParkedCars } from './ParkedCars';

export type Mode = 'loading' | 'garage' | 'drive' | 'pause' | 'map';
const IDLE: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const QUALITY = { low: { ratio: 1, shadow: 1024, far: 200 }, medium: { ratio: 1.5, shadow: 2048, far: 360 }, high: { ratio: 2, shadow: 3072, far: 460 } } as const;
const CHIPS: Record<string, [number, number, number]> = { bench: [0.36, 0.2, 0.1], crate: [0.42, 0.28, 0.14], bale: [0.62, 0.45, 0.16], hydrant: [0.6, 0.1, 0.06], bin: [0.12, 0.3, 0.18], cone: [0.8, 0.2, 0.05] };
const _m = new Matrix4();

export class Game {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly world = new World();
  readonly input: Input;
  readonly audio = new GameAudio();
  readonly fx = new Effects();
  readonly ui: Ui;
  physics!: Physics;
  rig!: CameraRig;
  car!: VehiclePhysics;
  view!: VehicleView;
  breakables!: Breakables;
  parked!: ParkedCars;
  private env!: Environment;
  mode: Mode = 'loading';

  private vehicle = 0;
  private readonly colors = VEHICLES.map(() => 0);
  private spawn = 0;
  private spawns: { x: number; y: number; z: number; yaw: number }[] = [];
  private acc = 0;
  private time = 0;
  private last = 0;
  private orbit = 0;
  private orbitTilt = 0;
  private readonly blend = { t: 1, pos: new Vector3(), rot: new Quaternion(), fov: 60 };
  private whereTimer = 0;
  private driven = 0;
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
  /** 自动化测试可以直接写入操作 */
  override: DriveInput | null = null;
  /** 为真时停掉自动循环，由测试逐帧推进 */
  manual = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.input = new Input(canvas);
    this.ui = new Ui({
      vehicle: (i) => this.pickVehicle(i),
      color: (i) => { this.colors[this.vehicle] = i; this.view.model.setColor(this.car.spec.colors[i]); this.ui.showVehicle(this.car.spec, this.vehicle, i); this.audio.tick(); },
      spawn: (i) => this.pickSpawn(i),
      start: () => this.start(),
      resume: () => this.resume(),
      garage: () => this.toGarage(),
      reset: () => { this.resume(); this.recover(); },
      closeMap: () => this.resume(),
      teleport: (i) => { this.spawn = i; this.ui.showSpawn(i); this.resume(); this.cut(() => this.placeAt(this.spawns[i])); },
      settings: () => this.applySettings(),
      sound: (high) => this.audio.tick(high),
    });
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
  }

  async load() {
    this.env = new Environment(this.scene, this.renderer);
    await this.world.build((p, l) => this.ui.progress(p, l));
    this.scene.add(this.world.group, this.fx.group);
    this.world.setAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    this.ui.progress(0.82, '装上物理');
    await new Promise((r) => setTimeout(r, 0));
    this.physics = await Physics.create();
    const c = this.world.colliders;
    this.physics.addTerrain(this.world.terrain);
    this.physics.addSoup(c.roads.asphalt, 'asphalt');
    this.physics.addSoup(c.roads.dirt, 'dirt');
    this.physics.addBoxes(c.boxes);
    this.physics.addCylinders(c.cyls);
    this.breakables = new Breakables(this.physics, this.world.props);
    this.breakables.onBreak = (p, v, at) => {
      this.audio.clank(v / 22);
      this.rig.bump(Math.min(0.5, v / 60));
      this.input.rumble(0.4, 0.5, 120);
      const chips = CHIPS[p.type];
      if (chips) this.fx.shards(at, this.car.vel, chips);
      else this.fx.sparks(at, this.car.vel, v * 0.5);
    };
    this.parked = new ParkedCars(this.physics, this.world.parked);
    this.scene.add(this.parked.group);
    this.physics.world.step();
    this.rig = new CameraRig(this.physics);
    this.spawns = SPAWNS.map((s) => {
      const road = this.world.net.road(s.road);
      let at = s.t * road.length;
      let p = lanePose(this.world.net, road, at, s.lane, s.reverse ? -1 : 1);
      for (let k = 0; k < 12 && this.world.parked.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 9); k++) p = lanePose(this.world.net, road, (at += 6), s.lane, s.reverse ? -1 : 1);
      return p;
    });
    this.ui.progress(0.94, '编译画面');
    await new Promise((r) => setTimeout(r, 0));
    this.ui.ready(drawBaseMap(this.world));
    this.ui.setSpawnPoints(this.spawns);
    this.applySettings();
    this.bind();
    this.pickVehicle(0, true);
    this.ui.showSpawn(this.spawn);
    this.mode = 'garage';
    this.ui.screen('garage');
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  private bind() {
    addEventListener('resize', () => this.resize());
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.mode === 'drive') this.pause(); });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement || !this.wantLock || this.mode !== 'drive') return;
      this.lockPauseAt = performance.now();
      this.pause();
    });
    this.canvas.addEventListener('click', () => { if (this.mode === 'drive') { this.wantLock = true; this.input.lock(); } });
    this.input.on((a) => {
      if (this.mode === 'garage') {
        const n = VEHICLES.length;
        if (a === 'left') this.pickVehicle((this.vehicle + n - 1) % n);
        else if (a === 'right') this.pickVehicle((this.vehicle + 1) % n);
        else if (a === 'up') this.pickSpawn((this.spawn + SPAWNS.length - 1) % SPAWNS.length);
        else if (a === 'down') this.pickSpawn((this.spawn + 1) % SPAWNS.length);
        else if (a === 'confirm') this.start();
        return;
      }
      if (a === 'pause') {
        if (performance.now() - this.lockPauseAt < 300) return;
        if (this.mode === 'drive') this.pause(); else this.resume();
      } else if (a === 'map') {
        if (this.mode === 'drive') this.openMap(); else if (this.mode === 'map') this.resume();
      } else if (this.mode === 'pause' && a === 'confirm') this.resume();
      else if (this.mode === 'drive') {
        if (a === 'view') this.ui.toast(`视角：${this.rig.cycle()}`);
        else if (a === 'reset') this.recover();
        else if (a === 'lights') { this.view.lights = !this.view.lights; this.audio.tick(); }
      }
    });
  }

  // ───────── 选车 ─────────
  private pickVehicle(i: number, silent = false) {
    this.vehicle = i;
    const spec = VEHICLES[i];
    if (!silent) this.audio.tick();
    this.view?.dispose();
    this.car?.dispose();
    this.car = new VehiclePhysics(this.physics, spec);
    this.view = new VehicleView(this.car, spec.colors[this.colors[i]]);
    this.scene.add(this.view.model.root);
    this.audio.setVehicle(spec);
    this.placeAt(this.spawns[this.spawn]);
    this.ui.showVehicle(spec, i, this.colors[i]);
  }
  private pickSpawn(i: number) {
    if (i === this.spawn) return;
    this.spawn = i;
    this.audio.tick();
    this.ui.showSpawn(i);
    this.cut(() => this.placeAt(this.spawns[i]));
  }
  private placeAt(p: { x: number; y: number; z: number; yaw: number }) {
    const y = this.physics.groundY(p.x, p.y + 3, p.z) ?? p.y;
    this.car.place(p.x, y + 0.04, p.z, p.yaw);
    this.car.body.setLinearDamping(0);
    this.fx.reset();
    this.sinking = this.stuck = 0;
    this.rig.snap(this.car);
    this.acc = 0;
    // 让悬挂先落稳
    for (let k = 0; k < 24; k++) { this.car.pre(IDLE); this.physics.world.step(); this.car.post(); }
    this.car.prevPos.copy(this.car.pos);
    this.car.prevRot.copy(this.car.rot);
  }
  start() {
    if (this.mode !== 'garage' || this.busy) return;
    this.audio.start();
    this.audio.tick(true);
    this.blendFrom(1.25);
    this.rig.camera.clearViewOffset();
    this.rig.snap(this.car);
    this.mode = 'drive';
    this.driven = 0;
    this.whereTimer = 0;
    this.ui.showKeys(true);
    this.ui.screen('drive');
    this.wantLock = true;
    this.input.lock();
  }
  private toGarage() {
    this.wantLock = false;
    this.input.unlock();
    this.cut(() => { this.mode = 'garage'; this.orbit = this.orbitTilt = 0; this.ui.screen('garage'); this.placeAt(this.spawns[this.spawn]); });
  }
  private blendFrom(seconds: number) {
    const c = this.rig.camera;
    this.blend.t = 0;
    this.blend.pos.copy(c.position);
    this.blend.rot.copy(c.quaternion);
    this.blend.fov = c.fov;
    this.blendTime = seconds;
  }
  private blendTime = 1;

  // ───────── 暂停 / 地图 / 复位 ─────────
  pause() { this.mode = 'pause'; this.wantLock = false; this.input.unlock(); this.input.held.clear(); this.ui.screen('pause'); }
  openMap() {
    this.mode = 'map';
    this.wantLock = false;
    this.input.unlock();
    this.input.held.clear();
    this.ui.screen('map');
    this.ui.openMap({ x: this.car.pos.x, z: this.car.pos.z, yaw: Math.atan2(this.car.fwd.x, this.car.fwd.z) });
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
  private cut(fn: () => void) {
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
  recover() {
    this.cut(() => {
      const { net } = this.world;
      const p = this.car.pos;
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
    if (!settings.autoScale) this.scale = 1;
    this.resize();
  }
  private resize() {
    const w = innerWidth;
    const h = innerHeight;
    const q = QUALITY[settings.quality];
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, q.ratio) * this.scale);
    this.renderer.setSize(w, h, false);
    if (this.rig) { this.rig.camera.aspect = w / h; this.rig.camera.updateProjectionMatrix(); }
  }
  /** 连续偏慢就降分辨率，富余时再慢慢升回来 */
  private adapt(ms: number) {
    this.frames++;
    this.frameTime += ms;
    if (this.frameTime < 1000) return;
    const avg = this.frameTime / this.frames;
    if (settings.fps) this.ui.fps(`${Math.round(1000 / avg)} FPS　${Math.round(this.renderer.getPixelRatio() * 100)}%`);
    this.frames = this.frameTime = 0;
    if (!settings.autoScale) return;
    const old = this.scale;
    if (avg > 22) this.scale = Math.max(0.5, this.scale - 0.12);
    else if (avg < 17.2 && this.scale < 1) this.scale = Math.min(1, this.scale + 0.04);
    if (old !== this.scale) this.resize();
  }

  // ───────── 主循环 ─────────
  private readonly frame = (now: number) => {
    requestAnimationFrame(this.frame);
    if (this.manual) return;
    const raw = now - this.last;
    this.last = now;
    if (raw > 0 && raw < 400) this.adapt(raw);
    this.tick(clamp(raw / 1000, 0, 0.1));
  };

  /** 推进一帧；自动化测试也走这里 */
  tick(dt: number, draw = true) {
    this.input.poll();
    const driving = this.mode === 'drive';
    const live = driving || this.mode === 'garage';
    if (live) {
      this.time += dt;
      this.acc += dt;
      let n = 0;
      while (this.acc >= STEP_DT && n++ < 6) { this.step(driving); this.acc -= STEP_DT; }
      if (n >= 6) this.acc = 0;
    }
    const alpha = clamp(this.acc / STEP_DT, 0, 1);
    this.view.update(alpha, live ? dt : 0);
    if (this.mode === 'garage') this.garageCamera(dt);
    else if (driving) this.driveCamera(dt);
    const cam = this.rig.camera;
    if (live) {
      this.fx.update(dt, driving ? this.car : null, cam.position);
      this.breakables.update(dt, cam.position);
      this.world.update(cam.position, this.time, dt);
    }
    cam.updateMatrixWorld();
    this.parked.update(dt, cam.position, _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), this.car.pos);
    this.env.update(cam.position, this.time);
    this.sound(driving);
    if (driving) this.hud(dt);
    if (draw) { this.renderer.render(this.scene, cam); this.fx.afterRender(); }
  }

  private controls(): DriveInput {
    if (this.sinking > 0) return IDLE;
    if (this.override) return this.override;
    const i = this.input;
    return { throttle: i.throttle, brake: i.brake, steer: i.steer, handbrake: i.handbrake };
  }

  private step(driving: boolean) {
    const { car } = this;
    const input = driving ? this.controls() : IDLE;
    if (driving) this.breakables.pre(car);
    car.pre(input);
    this.physics.world.step();
    car.post();
    if (!driving) return;
    this.fx.step(car);
    this.scrape = Math.max(0, this.scrape - STEP_DT);
    if (car.impact > 0.9) {
      const landing = car.impactDir.y > 0.8;
      const k = landing ? car.impact * 0.45 : car.impact;
      if (k > 1.1) {
        this.audio.crash(k);
        this.rig.bump(Math.min(1, k / 9));
        this.input.rumble(k / 10, k / 14, 90 + k * 14);
      }
      if (!landing && car.impact > 0.9 && this.scrape <= 0) {
        this.scrape = 0.05;
        const at = car.pos.clone().addScaledVector(car.up, car.spec.height * 0.35).addScaledVector(car.impactDir, -car.spec.width * 0.55);
        this.fx.sparks(at, car.vel, car.impact);
      }
    }
    this.hazards();
  }

  /** 落水与翻车 */
  private hazards() {
    const { car } = this;
    const p = car.pos;
    const lake = ((p.x - PARK_LAKE.x) / PARK_LAKE.rx) ** 2 + ((p.z - PARK_LAKE.z) / PARK_LAKE.rz) ** 2 < 1 && p.y < 8.7 && p.y > 4;
    if (this.sinking === 0 && (p.y < WATER_Y - 0.35 || lake)) {
      this.sinking = STEP_DT;
      this.audio.splash();
      this.fx.splash(p, car.vel.length());
      this.ui.toast('车掉进水里了');
    } else if (this.sinking > 0) {
      this.sinking += STEP_DT;
      car.body.setLinearDamping(2.4);
      if (this.sinking > 1.5 && !this.busy) this.recover();
    }
    if (car.up.y < 0.35 && car.vel.length() < 2.5) {
      this.stuck += STEP_DT;
      if (this.stuck > 2.4 && !this.busy) { this.stuck = 0; this.recover(); }
    } else this.stuck = 0;
  }

  private driveCamera(dt: number) {
    const look = this.input.takeLook(dt);
    this.rig.look(look.x, look.y);
    this.rig.update(dt, this.car, this.view.model, this.view.pos, this.view.rot, this.input.lookBack);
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
    const want = s.bike ? 5.4 : s.length * 1.5 + 3.4;
    const dist = rig.reach(target, dir, want);
    c.position.copy(target).addScaledVector(dir, dist);
    c.up.set(0, 1, 0);
    c.lookAt(target);
    c.fov = 40;
    c.near = 0.2;
    // 主体让开左侧文字
    const wide = innerWidth > 1080;
    c.setViewOffset(innerWidth, innerHeight, wide ? -innerWidth * 0.02 : 0, wide ? innerHeight * 0.03 : innerHeight * 0.1, innerWidth, innerHeight);
    c.updateProjectionMatrix();
    this.view.model.cabin.visible = true;
    if (this.view.model.cockpit) this.view.model.cockpit.group.visible = false;
  }

  private slipLevel = 0;
  private offLevel = 0;
  private sound(active: boolean) {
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
    this.audio.update({ rpm: car.rpm, throttle: car.throttle, speed: car.vel.length(), slip: this.slipLevel, offroad: this.offLevel, inside: this.rig.inside, horn: active && this.input.horn, active: active && this.sinking < 0.3 });
  }

  private hud(dt: number) {
    const { car, ui } = this;
    this.driven += car.vel.length() * dt;
    if (this.driven > 260) ui.showKeys(false);
    const gear = car.reversing ? 'R' : car.kmh < 1 && car.throttle < 0.05 ? 'N' : String(car.gear);
    ui.drive(car.kmh, gear, car.rpm);
    ui.mini.draw(car.pos.x, car.pos.z, Math.atan2(car.fwd.x, car.fwd.z), car.vel.length(), dt);
    this.whereTimer -= dt;
    if (this.whereTimer <= 0) {
      this.whereTimer = 0.3;
      const hit = this.world.net.nearest(car.pos.x, car.pos.z, 26, car.pos.y);
      const area = districtAt(car.pos.x, car.pos.z);
      ui.where(hit ? hit.road.name : '野地', area);
    }
  }
}
