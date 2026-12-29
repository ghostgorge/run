import { clamp } from '../core/math';
import { PHONE } from '../core/device';
import { settings } from '../core/settings';
import { type Clip, HEADINGS, roadIndex } from './script';

const FILES = Object.fromEntries(Object.entries(import.meta.glob<string>('./clips/*.mp3', { eager: true, query: '?url', import: 'default' })).map(([k, v]) => [k.slice(8, -4), v]));

/** 从哪里发出来的：演播室、对讲机、警车喇叭、现场的人 */
type Line = 'desk' | 'radio' | 'speaker' | 'street';
interface Playing { src: AudioBufferSourceNode; out: GainNode; until: number }
export interface Where { distance: number; pan: number }

/** 播放录好的台词：同一路声音一次只说一句，电台和喇叭各有各的音色 */
export class Player {
  private ctx: AudioContext | null = null;
  private readonly raw = new Map<string, Promise<ArrayBuffer | null>>();
  private readonly ready = new Map<string, AudioBuffer>();
  private readonly busy: Partial<Record<Line, Playing>> = {};
  private readonly out = {} as Record<Line, AudioNode>;
  private bus!: GainNode;
  /** 每次停下都换一个号，之前排队的句子就不再出声 */
  private turn: Record<Line, number> = { desk: 0, radio: 0, speaker: 0, street: 0 };
  private readonly rest = new Map<string, number>();
  private clock = 0;

  /** 接到游戏的声音总线上 */
  attach(ctx: AudioContext, end: AudioNode, street: AudioNode, squelch: () => void) {
    if (this.ctx) return;
    this.ctx = ctx;
    this.squelch = squelch;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3;
    this.bus.connect(comp).connect(end);
    const eq = (type: BiquadFilterType, f: number, q = 0.7, gain = 0) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = gain; return b; };
    // 直升机上的耳麦：去掉低频，稍微提一点清晰度
    const desk = eq('highpass', 130);
    desk.connect(eq('peaking', 3200, 0.8, 2.5)).connect(this.bus);
    this.out.desk = desk;
    // 对讲机：频带很窄，还有点失真
    const radio = eq('highpass', 420, 0.9);
    radio.connect(eq('lowpass', 2900, 0.9)).connect(this.dirt(3.2)).connect(eq('peaking', 1700, 1.1, 5)).connect(this.level(0.5)).connect(this.bus);
    this.out.radio = radio;
    // 警车喇叭：喇叭筒的共鸣，走户外总线，有回声
    const horn = eq('highpass', 520, 1.1);
    horn.connect(eq('lowpass', 3600, 0.8)).connect(this.dirt(2.2)).connect(eq('peaking', 1300, 1.6, 7)).connect(this.level(0.75)).connect(street);
    this.out.speaker = horn;
    this.out.street = this.level(1.5);
    this.out.street.connect(street);
  }
  private squelch: () => void = () => undefined;
  private level(k: number) { const g = this.ctx!.createGain(); g.gain.value = k; return g; }
  private dirt(k: number) {
    const w = this.ctx!.createWaveShaper();
    const c = new Float32Array(257);
    for (let i = 0; i < 257; i++) c[i] = Math.tanh((i / 128 - 1) * k) / Math.tanh(k);
    w.curve = c;
    return w;
  }

  /** 先把文件取回来，说的时候才不会迟到 */
  async preload() {
    const rest = Object.keys(FILES);
    // 手机上用到哪句再解哪句，免得一出发就卡一下
    if (PHONE && FILES[rest[0]]?.startsWith('data:')) return;
    await Promise.all(Array.from({ length: 6 }, async () => { for (let k = rest.shift(); k; k = rest.shift()) await this.fetch(k); }));
  }
  private fetch(id: string) {
    let p = this.raw.get(id);
    if (!p) {
      const url = FILES[id];
      // 单文件版的配音直接写在代码里，自己解开，不去碰平台可能拦下的 data: 请求
      p = url.startsWith('data:') ? Promise.resolve(Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer)
        : fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
      this.raw.set(id, p);
      void p.then((b) => { if (!b) this.raw.delete(id); });
    }
    return p;
  }
  private async buffer(id: string) {
    const have = this.ready.get(id);
    if (have) { this.ready.delete(id); this.ready.set(id, have); return have; }
    if (!FILES[id] || !this.ctx) return null;
    const file = await this.fetch(id);
    if (!file) return null;
    const b = await this.ctx.decodeAudioData(file.slice(0)).catch(() => null);
    if (!b) return null;
    this.ready.set(id, b);
    if (this.ready.size > 48) this.ready.delete(this.ready.keys().next().value!);
    return b;
  }

  step(dt: number, active: boolean) {
    this.clock += dt;
    if (this.ctx && this.bus) this.bus.gain.setTargetAtTime(active ? settings.volume * 1.15 : 0, this.ctx.currentTime, 0.06);
  }
  private talking(line: Line) { const p = this.busy[line]; return !!p && !!this.ctx && this.ctx.currentTime < p.until; }
  /** 播音员正在说话 */
  get onAir() { return this.talking('desk'); }
  get onRadio() { return this.talking('radio'); }

  private async play(line: Line, ids: string[], late: number, amp = 1, pan = 0, rate = 1) {
    const c = this.ctx;
    if (!c || !settings.voice || settings.volume <= 0) return;
    const turn = ++this.turn[line];
    const asked = performance.now();
    const list = await Promise.all(ids.map((i) => this.buffer(i)));
    // 等文件等太久，或者中途又换了别的话，就不说了
    if (turn !== this.turn[line] || performance.now() - asked > late * 1000 || list.some((b) => !b)) return;
    this.cut(line, 0.05);
    const g = c.createGain();
    g.gain.value = amp;
    const p = c.createStereoPanner();
    p.pan.value = clamp(pan, -0.8, 0.8);
    g.connect(p).connect(this.out[line]);
    let t = c.currentTime + (line === 'radio' ? 0.16 : 0.02);
    if (line === 'radio') this.squelch();
    let src!: AudioBufferSourceNode;
    for (const b of list) { src = c.createBufferSource(); src.buffer = b; src.playbackRate.value = rate; src.connect(g); src.start(t); t += b!.duration / rate - 0.03; }
    src.onended = () => { p.disconnect(); if (line === 'radio' && turn === this.turn.radio) this.squelch(); };
    this.busy[line] = { src, out: g, until: t };
  }
  private cut(line: Line, fade: number) {
    const p = this.busy[line];
    if (!p || !this.ctx) return;
    const t = this.ctx.currentTime;
    if (t < p.until) { p.out.gain.setTargetAtTime(0, t, fade / 2); p.src.onended = null; setTimeout(() => p.out.disconnect(), fade * 1000 + 120); }
    delete this.busy[line];
  }

  /** 播音员；cut 为真时打断正在念的 */
  news(clip: Clip, cut: boolean) { if (cut || !this.onAir) void this.play('desk', [clip], 1.5); }
  /** 电台：大事插话，小事等前一句说完；播音员正在念时小声一点 */
  radio(clip: Clip, urgent = false) { if (urgent || !this.onRadio) void this.play('radio', [clip], 1.5, this.onAir ? 0.5 : 0.9); }
  /** “目标沿滨江大道向东北逃窜” */
  report(road: string, heading: string) {
    if (this.onRadio) return;
    const h = HEADINGS.indexOf(heading as typeof HEADINGS[number]);
    const r = roadIndex(road);
    if (h < 0) return;
    void this.play('radio', r >= 0 ? ['runAlong', `road${r}`, `dir${h}`] : ['uSpot2'], 1.5, this.onAir ? 0.5 : 0.9);
  }
  /** 警车喇叭 */
  hail(clip: Clip, at: Where) { this.near('speaker', clip, at, 30, 120, 6); }
  /** 街上的人喊话 */
  shout(clip: Clip, at: Where, who = 0, rest = 5) { this.near('street', clip, at, 11, 70, rest, 0.95 + ((who * 37) % 11) / 100); }
  private near(line: Line, clip: Clip, at: Where, half: number, max: number, rest: number, rate = 1) {
    if (at.distance > max || this.talking(line) || (this.rest.get(clip) ?? -1) > this.clock || (this.rest.get(line) ?? -1) > this.clock) return;
    this.rest.set(clip, this.clock + rest * 3);
    this.rest.set(line, this.clock + (line === 'speaker' ? rest : 1.1));
    void this.play(line, [clip], 0.5, 1 / (1 + (at.distance / half) ** 1.6), at.pan, rate);
  }
  stop(line: Line) { this.turn[line]++; this.cut(line, 0.12); }
  silence() { for (const l of ['desk', 'radio', 'speaker', 'street'] as const) this.stop(l); this.rest.clear(); }
}
