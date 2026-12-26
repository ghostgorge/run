import { settings } from '../core/settings';

/** 播音员：用浏览器自带的中文语音朗读，没有中文音色时只出字幕 */
export class Voice {
  private voice: SpeechSynthesisVoice | null = null;
  private readonly synth = typeof speechSynthesis === 'undefined' ? null : speechSynthesis;
  /** 正在说话 */
  speaking = false;
  constructor() {
    if (!this.synth) return;
    const find = () => {
      const all = this.synth!.getVoices().filter((v) => /^(zh|cmn)/i.test(v.lang) && !/HK|TW|yue/i.test(v.lang));
      // 优先用装在本机的音色，不需要联网
      this.voice = all.find((v) => v.localService) ?? all[0] ?? null;
    };
    find();
    this.synth.addEventListener?.('voiceschanged', find);
  }
  get ready() { return !!this.voice; }
  say(text: string, cut: boolean) {
    const { synth, voice } = this;
    if (!synth || !voice || !settings.voice || settings.volume <= 0) return;
    if (cut) synth.cancel();
    else if (synth.speaking || synth.pending) return;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 1.14;
    u.pitch = 1.02;
    u.volume = Math.min(1, settings.volume * 1.25);
    u.onstart = () => { this.speaking = true; };
    u.onend = u.onerror = () => { this.speaking = false; };
    synth.speak(u);
  }
  stop() { this.synth?.cancel(); this.speaking = false; }
  hold(on: boolean) { if (on) this.synth?.pause(); else this.synth?.resume(); }
}
