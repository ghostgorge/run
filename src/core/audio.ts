import { clamp, clamp01, lerp } from './math';
import { settings } from './settings';
import type { VehicleSpec } from '../vehicle/specs';

/** 一直在响的环境底声 */
type Bed = 'rain' | 'roof' | 'city' | 'spray' | 'pass' | 'fire' | 'scrape' | 'leaves';
export interface Around {
  rain: number; /** 头顶有没有遮挡 */ cover: number; inside: boolean; night: number;
  /** 0 城里 .. 1 野外 */ wild: number; wet: number; speed: number;
  /** 回声多重 */ echo: number; fire: number; scrape: number;
  /** 身边最近驶过的车 */ pass: { k: number; pan: number };
  /** 发动机状况 0..1 */ health: number;
}
/** 音效全部实时合成，不需要音频文件；人声在 src/voice */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private outdoor!: GainNode;
  private muffle!: BiquadFilterNode;
  private space!: GainNode;
  private readonly beds: Partial<Record<Bed, { g: GainNode; f: BiquadFilterNode }>> = {};
  private noise!: AudioBuffer;
  private engine: { osc: OscillatorNode[]; mix: GainNode[]; filter: BiquadFilterNode; gain: GainNode; hiss: GainNode; hissF: BiquadFilterNode } | null = null;
  private skid!: GainNode; private skidF!: BiquadFilterNode;
  private wind!: GainNode; private windF!: BiquadFilterNode;
  private rumble!: GainNode;
  private horn!: GainNode;
  private lastCrash = 0;
  private sirens: { osc: OscillatorNode; gain: GainNode; pan: StereoPannerNode }[] = [];
  private rotors: { whup: GainNode; low: BiquadFilterNode; out: GainNode; pan: StereoPannerNode; lfo: OscillatorNode; whine: GainNode }[] = [];
  private miss = 1;
  private gas = 0;
  /** 播音员说话时把别的声音压低一点 */
  duck = 1;
  private spec: VehicleSpec | null = null;
  /** 声音系统起来后，把配音接进来：末端的限幅器、户外总线 */
  onReady: (ctx: AudioContext, end: AudioNode, street: AudioNode) => void = () => undefined;

  /** 必须在用户操作后调用 */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const c = this.ctx;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    this.master = c.createGain();
    this.master.gain.value = 0;
    // 两级压限：先整体收一收，再兜住爆炸和撞击的尖峰
    const limit = c.createDynamicsCompressor();
    limit.threshold.value = -3; limit.ratio.value = 20; limit.attack.value = 0.001; limit.release.value = 0.12; limit.knee.value = 0;
    this.master.connect(comp).connect(limit).connect(c.destination);
    // 户外的声音：坐在车里会变闷；桥洞、楼群之间带回声
    this.outdoor = c.createGain();
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass'; this.muffle.frequency.value = 20000; this.muffle.Q.value = 0.3;
    this.outdoor.connect(this.muffle).connect(this.master);
    const hall = c.createConvolver();
    hall.buffer = this.echo(1.5);
    this.space = c.createGain();
    this.space.gain.value = 0;
    this.outdoor.connect(this.space).connect(hall).connect(this.muffle);
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    const loop = (type: BiquadFilterType, freq: number, q: number) => {
      const src = c.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.outdoor);
      src.start(0, Math.random() * 1.5);
      return { f, g };
    };
    ({ f: this.skidF, g: this.skid } = loop('bandpass', 1050, 5));
    ({ f: this.windF, g: this.wind } = loop('lowpass', 400, 0.4));
    ({ g: this.rumble } = loop('lowpass', 110, 0.8));
    for (const [k, type, freq, q] of [['rain', 'highpass', 1900, 0.3], ['roof', 'bandpass', 620, 0.7], ['city', 'lowpass', 150, 0.5], ['spray', 'bandpass', 3300, 0.6], ['pass', 'bandpass', 700, 0.5], ['fire', 'bandpass', 480, 0.5], ['scrape', 'bandpass', 2300, 2.4], ['leaves', 'bandpass', 2600, 0.35]] as const) this.beds[k] = loop(type, freq, q);
    this.horn = c.createGain();
    this.horn.gain.value = 0;
    const hf = c.createBiquadFilter();
    hf.type = 'lowpass';
    hf.frequency.value = 1900;
    this.horn.connect(hf).connect(this.outdoor);
    for (const f of [415, 523]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(this.horn); o.start(); }
    for (let i = 0; i < 3; i++) {
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = 1250;
      f.Q.value = 0.8;
      const gain = c.createGain();
      gain.gain.value = 0;
      const pan = c.createStereoPanner();
      osc.connect(f).connect(gain).connect(pan).connect(this.outdoor);
      osc.start();
      this.sirens.push({ osc, gain, pan });
    }
    // 直升机：噪声按桨叶频率一下一下地鼓，外加涡轮的尖啸
    for (let i = 0; i < 2; i++) {
      const src = c.createBufferSource(); src.buffer = this.noise; src.loop = true;
      const low = c.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 420; low.Q.value = 0.9;
      const whup = c.createGain(); whup.gain.value = 0.45;
      const lfo = c.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 15 + i * 1.3;
      const depth = c.createGain(); depth.gain.value = 0.42;
      const soft = c.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 70;
      lfo.connect(soft).connect(depth).connect(whup.gain);
      const thud = c.createOscillator(); thud.type = 'triangle'; thud.frequency.value = 46 + i * 5;
      const thudG = c.createGain(); thudG.gain.value = 0.5;
      const out = c.createGain(); out.gain.value = 0;
      const pan = c.createStereoPanner();
      const hiss = c.createBiquadFilter(); hiss.type = 'bandpass'; hiss.frequency.value = 2900; hiss.Q.value = 7;
      const whine = c.createGain(); whine.gain.value = 0;
      src.connect(low).connect(whup).connect(out);
      thud.connect(thudG).connect(whup);
      src.connect(hiss).connect(whine).connect(out);
      out.connect(pan).connect(this.outdoor);
      src.start(0, Math.random()); lfo.start(); thud.start();
      this.rotors.push({ whup, low, out, pan, lfo, whine });
    }
    if (this.spec) this.setVehicle(this.spec);
    this.onReady(c, limit, this.outdoor);
  }
  /** 头顶的直升机，最多两架 */
  rotor(list: { distance: number; pan: number; doppler: number }[], inside: boolean) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    this.rotors.forEach((r, i) => {
      const q = list[i];
      const near = q ? 1 / (1 + (q.distance / 62) ** 1.8) : 0;
      r.out.gain.setTargetAtTime(near * (inside ? 0.62 : 1.05), t, 0.1);
      if (!q) return;
      r.low.frequency.setTargetAtTime((inside ? 190 : 260) + near * (inside ? 260 : 760), t, 0.1);
      r.whine.gain.setTargetAtTime(near * near * (inside ? 0.05 : 0.2), t, 0.1);
      r.lfo.frequency.setTargetAtTime((15 + i * 1.3) * q.doppler, t, 0.05);
      r.pan.pan.setTargetAtTime(clamp(q.pan, -0.8, 0.8), t, 0.08);
    });
  }
  /** 发车倒数：三短一长 */
  beep(go: boolean) {
    const c = this.ctx;
    if (!c) return;
    for (const [type, k, amp] of [['square', 1, 0.06], ['sine', 1, 0.16]] as const) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = (go ? 880 : 440) * k;
      const g = c.createGain(); const t = c.currentTime;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.008); g.gain.setValueAtTime(amp, t + (go ? 0.42 : 0.12)); g.gain.exponentialRampToValueAtTime(0.0006, t + (go ? 0.8 : 0.24));
      o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.85);
    }
  }
  private jet: { gain: GainNode; tone: BiquadFilterNode } | null = null;
  /** 氮气喷射声，每帧调用 */
  nitro(on: boolean) {
    const c = this.ctx;
    if (!c || (!on && !this.jet)) return;
    if (!this.jet) {
      const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const tone = c.createBiquadFilter(); tone.type = 'bandpass'; tone.frequency.value = 900; tone.Q.value = 0.7;
      const gain = c.createGain(); gain.gain.value = 0;
      s.connect(tone).connect(gain).connect(this.outdoor); s.start();
      this.jet = { gain, tone };
    }
    const { gain, tone } = this.jet;
    gain.gain.setTargetAtTime(on ? 0.34 : 0, c.currentTime, on ? 0.05 : 0.12);
    tone.frequency.setTargetAtTime(on ? 1900 : 700, c.currentTime, on ? 0.35 : 0.1);
  }
  private flow: { gain: GainNode; tone: BiquadFilterNode } | null = null;
  /** 船身劈开水面的声音 */
  wash(k: number) {
    const c = this.ctx;
    if (!c || (k <= 0 && !this.flow)) return;
    if (!this.flow) {
      const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true;
      const tone = c.createBiquadFilter(); tone.type = 'bandpass'; tone.frequency.value = 500; tone.Q.value = 0.45;
      const gain = c.createGain(); gain.gain.value = 0;
      s.connect(tone).connect(gain).connect(this.outdoor); s.start();
      this.flow = { gain, tone };
    }
    this.flow.gain.gain.setTargetAtTime(k * 0.3, c.currentTime, 0.09);
    this.flow.tone.frequency.setTargetAtTime(420 + 1500 * k, c.currentTime, 0.15);
  }
  /** 新闻片头的三声短音 */
  jingle() {
    const c = this.ctx;
    if (!c) return;
    [523, 659, 784].forEach((f, i) => {
      for (const [type, k, amp] of [['triangle', 1, 0.13], ['sine', 2, 0.05]] as const) {
        const o = c.createOscillator(); o.type = type; o.frequency.value = f * k;
        const g = c.createGain(); const t = c.currentTime + i * 0.12;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0006, t + (i === 2 ? 0.9 : 0.2));
        o.connect(g).connect(this.master); o.start(t); o.stop(t + 1);
      }
    });
  }

  /** 最近的几辆警车：distance 米，pan 左右 -1..1，doppler 频率倍率 */
  siren(list: { distance: number; pan: number; doppler: number; phase: number }[], inside: boolean) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    this.sirens.forEach((s, i) => {
      const q = list[i];
      s.gain.gain.setTargetAtTime(q ? (0.17 / (1 + (q.distance / 26) ** 1.7)) * (inside ? 0.55 : 1) : 0, t, 0.08);
      if (!q) return;
      const x = t + q.phase * 7;
      // 远处长鸣，靠近后变成急促的短鸣
      const tri = (k: number) => Math.abs(((x * k) % 1) * 2 - 1);
      const f = q.distance < 32 ? lerp(700, 1350, 1 - tri(3.1)) : lerp(560, 1300, (1 - tri(0.23)) ** 0.7);
      s.osc.frequency.setTargetAtTime(f * q.doppler, t, 0.012);
      s.pan.pan.setTargetAtTime(clamp(q.pan, -0.9, 0.9), t, 0.05);
    });
  }

  setVehicle(spec: VehicleSpec) {
    this.spec = spec;
    const c = this.ctx;
    if (!c) return;
    if (this.engine) { for (const o of this.engine.osc) o.stop(); this.engine.gain.disconnect(); }
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 1.1;
    const shape = c.createWaveShaper();
    const n = 512;
    const k = 1 + spec.sound.growl * 5;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(x * k) / Math.tanh(k); }
    shape.curve = curve;
    const gain = c.createGain();
    gain.gain.value = 0;
    const osc: OscillatorNode[] = [];
    const mix: GainNode[] = [];
    // 点火基频、半阶、倍频，加一点失谐
    for (const [type, amp, detune] of [['sawtooth', 0.5, 0], ['square', 0.3, 7], ['sawtooth', 0.34, -9], ['triangle', 0.5, 0]] as const) {
      const o = c.createOscillator();
      o.type = type;
      o.detune.value = detune;
      const g = c.createGain();
      g.gain.value = amp;
      o.connect(g).connect(shape);
      o.start();
      osc.push(o);
      mix.push(g);
    }
    shape.connect(filter).connect(gain).connect(this.outdoor);
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const hissF = c.createBiquadFilter();
    hissF.type = 'bandpass';
    hissF.Q.value = 0.9;
    const hiss = c.createGain();
    hiss.gain.value = 0;
    src.connect(hissF).connect(hiss).connect(gain);
    src.start();
    this.engine = { osc, mix, filter, gain, hiss, hissF };
  }

  update(s: { rpm: number; throttle: number; speed: number; slip: number; offroad: number; inside: boolean; horn: boolean; active: boolean; /** 发动机是否运转 */ engine?: boolean }) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const set = (p: AudioParam, v: number, tc = 0.03) => p.setTargetAtTime(v, t, tc);
    const run = s.engine === false ? 0 : 1;
    set(this.master.gain, s.active ? settings.volume * 0.85 * this.duck : 0, 0.08);
    const e = this.engine;
    if (e && this.spec) {
      const q = this.spec.sound;
      const f = q.base * (1 + s.rpm * 4.6);
      const mul = [1, 0.5, 2, 0.25];
      e.osc.forEach((o, i) => set(o.frequency, f * mul[i], 0.02));
      set(e.filter.frequency, lerp(260, 900, s.rpm) + s.throttle * lerp(900, 4200, s.rpm) * lerp(0.5, 1.1, q.bright) * (s.inside ? 0.45 : 1), 0.04);
      // 发动机受伤后断断续续地缺缸
      if (this.health < 0.98 && Math.random() < 0.25) this.miss = Math.random() < (1 - this.health) * 1.1 ? 0.35 : 1;
      else if (this.health >= 0.98) this.miss = 1;
      set(e.gain.gain, run * (0.1 + 0.1 * s.rpm + 0.15 * s.throttle) * (s.inside ? 0.8 : 1) * this.miss, this.miss < 1 ? 0.012 : 0.05);
      // 高转速突然收油：排气管里噼啪两声
      if (run && this.gas > 0.75 && s.throttle < 0.3 && s.rpm > 0.55 && q.growl > 0.5) for (let i = 0; i < 2 + Math.random() * 3; i++) this.tone(150 + Math.random() * 70, 60, 0.05 + i * (0.06 + Math.random() * 0.07), 0.05, 0.3 * q.growl, 0, 'square');
      this.gas = s.throttle < 0.3 ? s.throttle : lerp(this.gas, s.throttle, 0.3);
      set(e.hissF.frequency, 500 + 2600 * s.rpm);
      set(e.hiss.gain, 0.12 * s.throttle * s.rpm);
    }
    const v = clamp01(s.speed / 75);
    set(this.skid.gain, clamp01((s.slip - 0.2) * 1.5) * 0.24 * (1 - s.offroad) * clamp01(s.speed / 5));
    set(this.skidF.frequency, 850 + s.slip * 420 + s.speed * 6);
    set(this.wind.gain, v * v * 0.55 * (s.inside ? 0.5 : 1));
    set(this.windF.frequency, 300 + v * 1500);
    set(this.rumble.gain, (s.offroad * clamp01(s.speed / 20) * 1.1 + v * 0.16) * 0.9);
    set(this.horn.gain, s.horn ? 0.09 : 0, 0.012);
  }

  private burst(freq: number, q: number, gain: number, decay: number, type: BiquadFilterType = 'bandpass') {
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noise;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0008, c.currentTime + decay);
    s.connect(f).connect(g).connect(this.outdoor);
    s.start(0, Math.random());
    s.stop(c.currentTime + decay);
  }
  private thump(f0: number, f1: number, gain: number, decay: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(f0, c.currentTime);
    o.frequency.exponentialRampToValueAtTime(f1, c.currentTime + decay);
    const g = c.createGain();
    g.gain.setValueAtTime(gain, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0008, c.currentTime + decay);
    o.connect(g).connect(this.outdoor);
    o.start();
    o.stop(c.currentTime + decay);
  }
  /** 一段衰减的噪声当作回声 */
  private echo(seconds: number) {
    const c = this.ctx!;
    const b = c.createBuffer(2, Math.round(c.sampleRate * seconds), c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / d.length;
        // 越往后高频越少
        low += (Math.random() * 2 - 1 - low) * (0.55 - 0.45 * t);
        d[i] = i < c.sampleRate * 0.018 ? 0 : low * (1 - t) ** 3.2 * 0.9;
      }
    }
    return b;
  }
  /** 随时间与地点变化的环境声；每帧调用 */
  around(s: Around, dt: number) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const set = (p: AudioParam, v: number, tc = 0.12) => p.setTargetAtTime(v, t, tc);
    const { beds } = this;
    set(this.muffle.frequency, s.inside ? 3400 : 20000, 0.08);
    set(this.space.gain, s.echo * 0.55, 0.15);
    const open = 1 - 0.65 * s.cover;
    set(beds.rain!.g.gain, s.rain * 0.105 * open * (s.inside ? 0.45 : 1));
    // 雨点打在车顶上
    set(beds.roof!.g.gain, s.inside ? s.rain * 0.34 * (1 - s.cover) : s.rain * 0.05);
    set(beds.city!.g.gain, (1 - s.wild) * 0.3 * (1 - 0.35 * s.night) * (s.inside ? 0.4 : 1));
    set(beds.leaves!.g.gain, (0.012 + s.rain * 0.05) * s.wild * (s.inside ? 0.3 : 1));
    set(beds.spray!.g.gain, s.wet * clamp01(s.speed / 34) * 0.15 * (s.inside ? 0.7 : 1));
    set(beds.pass!.g.gain, s.pass.k * 0.3, 0.04);
    set(beds.pass!.f.frequency, 420 + s.pass.k * 900, 0.05);
    set(beds.fire!.g.gain, s.fire * (0.3 + Math.random() * 0.3), 0.03);
    set(beds.scrape!.g.gain, clamp01(s.scrape) * 0.34, 0.03);
    set(beds.scrape!.f.frequency, 1700 + s.speed * 34 + Math.random() * 300, 0.03);
    this.health = s.health;
    // 噼啪作响的火
    if (s.fire > 0.05 && Math.random() < dt * 14) this.burst(900 + Math.random() * 2600, 3, 0.4 * s.fire * Math.random(), 0.03);
    // 野外：白天鸟叫，夜里虫鸣
    if (s.wild > 0.4 && s.rain < 0.15 && !s.inside && s.speed < 22) {
      if (s.night > 0.6) { if ((this.chirp -= dt) <= 0) { this.chirp = 0.42 + Math.random() * 0.5; this.cricket(0.02 * s.wild); } } else if (s.night < 0.2 && (this.chirp -= dt) <= 0) { this.chirp = 1.6 + Math.random() * 5; this.bird(0.035 * s.wild); }
    }
  }
  private chirp = 2;
  private health = 1;
  private tone(f0: number, f1: number, at: number, len: number, gain: number, pan = 0, type: OscillatorType = 'sine') {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type;
    const t = c.currentTime + at;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.012, len * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    const p = c.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.outdoor);
    o.start(t);
    o.stop(t + len + 0.02);
  }
  private cricket(gain: number) { const pan = Math.random() * 1.6 - 0.8; const f = 4100 + Math.random() * 500; for (let i = 0; i < 4; i++) this.tone(f, f * 0.985, i * 0.045, 0.034, gain, pan); }
  private bird(gain: number) {
    const pan = Math.random() * 1.8 - 0.9;
    const f = 2300 + Math.random() * 1700;
    const n = 2 + Math.floor(Math.random() * 4);
    const up = Math.random() < 0.5 ? 1.35 : 0.74;
    for (let i = 0; i < n; i++) this.tone(f * (1 + Math.random() * 0.1), f * up, i * (0.1 + Math.random() * 0.05), 0.08, gain, pan);
  }
  /** 打雷：远处的雷来得晚，也更闷更长 */
  thunder(far: number) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + far / 343;
    const near = clamp01(1 - far / 1900);
    const len = 2.6 + (1 - near) * 2.4;
    const n = c.createBufferSource();
    n.buffer = this.noise; n.loop = true;
    n.playbackRate.value = 0.6;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(170 + near * 1500, t);
    f.frequency.exponentialRampToValueAtTime(75, t + len);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.45 + near * 0.9, t + 0.03 + (1 - near) * 0.35);
    // 一阵一阵地滚过去
    let at = t + 0.3;
    for (let i = 0; i < 5; i++) { at += 0.18 + Math.random() * 0.4; g.gain.linearRampToValueAtTime((0.25 + Math.random() * 0.75) * (0.4 + near * 0.6) * (1 - i / 7), at); }
    g.gain.exponentialRampToValueAtTime(0.0006, t + len + 0.6);
    n.connect(f).connect(g).connect(this.outdoor);
    n.start(t, Math.random());
    n.stop(t + len + 0.7);
  }
  /** 一片金属被砸响：几个不成比例的共振峰 */
  private crunch(k: number, at = 0) {
    const c = this.ctx!;
    const t = c.currentTime + at;
    const n = c.createBufferSource();
    n.buffer = this.noise;
    const hit = c.createGain();
    hit.gain.setValueAtTime(1.5 * k, t);
    hit.gain.exponentialRampToValueAtTime(0.001, t + 0.05 + 0.1 * k);
    n.connect(hit);
    const base = 210 + Math.random() * 160;
    for (const [m, q, a] of [[1, 5, 1], [1.83, 9, 0.8], [2.91, 14, 0.7], [4.37, 18, 0.5], [7.1, 20, 0.32]] as const) {
      const f = c.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = base * m * (0.93 + Math.random() * 0.14);
      f.Q.value = q;
      const g = c.createGain();
      g.gain.value = a * 6.5;
      hit.connect(f).connect(g).connect(this.outdoor);
    }
    n.start(t, Math.random() * 1.5);
    n.stop(t + 0.7);
  }
  crash(strength: number) {
    if (!this.ctx || this.ctx.currentTime - this.lastCrash < 0.09) return;
    this.lastCrash = this.ctx.currentTime;
    const k = clamp(strength / 14, 0.08, 1);
    this.thump(130, 38, 2 * k, 0.3);
    this.burst(900 + Math.random() * 500, 0.7, 1.7 * k, 0.16 + 0.35 * k);
    this.crunch(k);
    if (k > 0.3) this.crunch(k * 0.55, 0.05 + Math.random() * 0.05);
    if (k > 0.35) {
      this.burst(4200, 0.8, 0.3 * k, 0.6, 'highpass');
      // 零件落地
      for (let i = 0; i < 4; i++) this.tone(900 + Math.random() * 2600, 700 + Math.random() * 1200, 0.18 + Math.random() * 0.7, 0.07, 0.07 * k, Math.random() * 1.4 - 0.7, 'triangle');
    }
  }
  clank(strength: number) {
    if (!this.ctx) return;
    const k = clamp(strength, 0.1, 1);
    this.burst(1700 + Math.random() * 900, 6, 0.6 * k, 0.16);
    this.thump(220, 80, 0.3 * k, 0.12);
  }
  /** 爆胎 */
  pop() {
    if (!this.ctx) return;
    this.thump(190, 34, 0.9, 0.2);
    this.burst(1500, 0.5, 0.9, 0.12);
    this.burst(3200, 0.6, 0.3, 0.7, 'highpass');
  }
  /** 电台开麦 */
  squelch() {
    if (!this.ctx) return;
    this.burst(2100, 2.5, 0.11, 0.1);
  }
  /** 星级变化 */
  alert(up: boolean) {
    const c = this.ctx;
    if (!c) return;
    (up ? [392, 587] : [659, 988]).forEach((f, i) => {
      const o = c.createOscillator();
      o.type = up ? 'square' : 'triangle';
      o.frequency.value = f;
      const g = c.createGain();
      const t = c.currentTime + i * 0.13;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(up ? 0.07 : 0.16, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0006, t + (i ? 0.5 : 0.16));
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + 0.55);
    });
  }
  // ───────── 步行与交火 ─────────
  private place(pan: number, gain: number) {
    const c = this.ctx!;
    const p = c.createStereoPanner();
    p.pan.value = clamp(pan, -0.9, 0.9);
    const g = c.createGain();
    g.gain.value = gain;
    p.connect(g).connect(this.outdoor);
    return p;
  }
  /** 枪声：near 为 1 是自己开的枪，越远越闷 */
  shot(s: { crack: number; body: number; tail: number }, near: number, pan: number) {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime;
    const out = this.place(pan, 0.95 * near ** 1.4);
    const noise = (freq: number, q: number, gain: number, decay: number, type: BiquadFilterType) => {
      const n = c.createBufferSource();
      n.buffer = this.noise;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.setValueAtTime(freq * (0.35 + 0.65 * near), t);
      f.frequency.exponentialRampToValueAtTime(Math.max(120, freq * 0.18), t + decay);
      f.Q.value = q;
      const g = c.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
      n.connect(f).connect(g).connect(out);
      n.start(t, Math.random() * 1.5);
      n.stop(t + decay);
    };
    noise(s.crack * 2.2, 0.4, 1.1 * near, 0.045, 'highpass');
    noise(s.crack, 0.5, 1, s.tail, 'lowpass');
    noise(420, 0.6, 0.22, s.tail * 3.4, 'bandpass');
    const o = c.createOscillator();
    o.frequency.setValueAtTime(s.body, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.12);
    const g = c.createGain();
    g.gain.setValueAtTime(1.1, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.15);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.16);
  }
  impact(kind: 'wall' | 'metal' | 'body', near: number) {
    if (!this.ctx || near <= 0.02) return;
    if (kind === 'metal') { this.burst(2400 + Math.random() * 1600, 9, 0.4 * near, 0.13); this.burst(900, 1.5, 0.3 * near, 0.05); } else if (kind === 'wall') this.burst(1100 + Math.random() * 500, 1.2, 0.26 * near, 0.09);
    else this.burst(420, 0.9, 0.5 * near, 0.09, 'lowpass');
  }
  /** 子弹擦身而过 */
  whiz() { if (this.ctx) this.burst(3600 + Math.random() * 1500, 3.5, 0.24, 0.09); }
  footstep(k: number) { if (this.ctx) { this.burst(240 + Math.random() * 120, 0.8, 0.05 + 0.13 * k, 0.07, 'lowpass'); this.burst(2100 + Math.random() * 900, 0.9, 0.018 + 0.03 * k, 0.045); } }
  click() { if (this.ctx) this.burst(2900, 5, 0.2, 0.035); }
  reload(start: boolean) {
    const c = this.ctx;
    if (!c) return;
    this.burst(start ? 1500 : 2300, 4, 0.24, 0.05);
    setTimeout(() => { if (this.ctx) this.burst(start ? 900 : 3000, 5, 0.22, 0.05); }, 90);
  }
  door() { if (this.ctx) { this.thump(150, 60, 0.32, 0.1); this.burst(700, 1.4, 0.22, 0.07); } }
  thud(k: number) { if (this.ctx && k > 0.02) { this.thump(120, 45, 0.7 * k, 0.16); this.burst(380, 0.8, 0.4 * k, 0.12, 'lowpass'); } }
  hurt(n: number) { if (this.ctx) { this.thump(95, 40, Math.min(0.9, 0.35 + n / 40), 0.2); this.burst(300, 0.7, 0.4, 0.12, 'lowpass'); } }
  /** 灯、玻璃碎裂 */
  glass() {
    if (!this.ctx) return;
    this.burst(5200, 0.8, 1.2, 0.15, 'highpass');
    for (let i = 0; i < 16; i++) { const f = 2600 + Math.random() * 6200; this.tone(f, f * 0.97, Math.random() ** 1.6 * 0.6, 0.05 + Math.random() * 0.12, 0.15 * (1 - i / 22), Math.random() * 1.4 - 0.7); }
  }
  /** 起火 */
  ignite() { if (this.ctx) { this.burst(420, 0.5, 2.2, 0.9, 'lowpass'); this.burst(1800, 0.6, 0.7, 0.6); } }
  /** 爆炸 */
  boom(far: number) {
    const c = this.ctx;
    if (!c) return;
    const k = 1 / (1 + (far / 55) ** 1.5);
    const t = c.currentTime + far / 343;
    const o = c.createOscillator();
    o.frequency.setValueAtTime(105, t);
    o.frequency.exponentialRampToValueAtTime(21, t + 0.9);
    const og = c.createGain();
    og.gain.setValueAtTime(0.0001, t); og.gain.linearRampToValueAtTime(1.7 * k, t + 0.006); og.gain.exponentialRampToValueAtTime(0.0008, t + 1.3);
    o.connect(og).connect(this.outdoor); o.start(t); o.stop(t + 1.35);
    for (const [f0, f1, gain, len] of [[5200, 240, 1.5, 0.34], [900, 70, 1.3, 2.5]] as const) {
      const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true;
      const f = c.createBiquadFilter(); f.type = 'lowpass';
      f.frequency.setValueAtTime(f0 * (0.3 + 0.7 * k), t); f.frequency.exponentialRampToValueAtTime(f1, t + len);
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain * k, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0006, t + len);
      n.connect(f).connect(g).connect(this.outdoor); n.start(t, Math.random()); n.stop(t + len + 0.05);
    }
    // 碎片陆续掉下来
    if (k > 0.15) for (let i = 0; i < 9; i++) this.tone(500 + Math.random() * 2200, 400 + Math.random() * 900, far / 343 + 0.5 + Math.random() * 1.5, 0.08, 0.08 * k, Math.random() * 1.6 - 0.8, 'triangle');
  }
  /** 修好了 */
  fixed() {
    if (!this.ctx) return;
    // 气动扳手突突两下
    for (let j = 0; j < 2; j++) for (let i = 0; i < 7; i++) this.tone(170, 120, j * 0.34 + i * 0.03, 0.028, 0.22, 0, 'square');
    this.tone(1320, 1310, 0.78, 0.3, 0.08);
  }
  /** 收到钱：两声清脆的铃 */
  cash() {
    if (!this.ctx) return;
    this.burst(5200, 0.8, 0.16, 0.09);
    for (const [f, d] of [[1568, 0.05], [2093, 0.16], [2637, 0.27]]) this.tone(f, f, d, 0.42, 0.09, 0, 'triangle');
  }
  /** 银行、珠宝店的警铃，响几秒 */
  alarm() {
    if (!this.ctx) return;
    for (let i = 0; i < 26; i++) this.tone(1180, 1160, i * 0.17, 0.1, 0.07, 0.3, 'square');
  }
  /** 箱子吊上船 */
  crate() {
    if (!this.ctx) return;
    this.burst(420, 0.7, 0.5, 0.16, 'lowpass');
    this.tone(880, 1180, 0.1, 0.16, 0.08);
  }
  splash() {
    if (!this.ctx) return;
    this.burst(700, 0.4, 0.9, 1.1, 'lowpass');
    this.burst(2600, 0.5, 0.4, 0.7);
  }
  /** 划一下水 */
  paddle(k: number) {
    if (!this.ctx) return;
    this.burst(900, 0.6, 0.16 * k, 0.28, 'lowpass');
    this.burst(2400, 0.7, 0.07 * k, 0.16);
  }
  /** 界面按键音 */
  tick(high = false) {
    if (!this.ctx) return;
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'triangle';
    o.frequency.value = high ? 880 : 520;
    const g = c.createGain();
    g.gain.setValueAtTime(settings.volume * 0.1, c.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0005, c.currentTime + 0.09);
    o.connect(g).connect(c.destination);
    o.start();
    o.stop(c.currentTime + 0.1);
  }
}
