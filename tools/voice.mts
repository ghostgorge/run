/**
 * 用 ElevenLabs 生成全部台词，输出到 src/voice/clips/。
 *   ELEVENLABS_API_KEY=... npm run voice            只生成新增或改动过的
 *   npm run voice -- --only open1,crash2            重配指定的几句
 * 密钥只在生成时用，不会进游戏。需要 ffmpeg。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type Cast, HEADINGS, ROADS, SCRIPT } from '../src/voice/script';
import { ACTORS, MODEL, stamps, STRIPS } from './cast';

const dir = fileURLToPath(new URL('../src/voice/clips/', import.meta.url));
const raw = fileURLToPath(new URL('../node_modules/.voice/', import.meta.url));
mkdirSync(dir, { recursive: true });
mkdirSync(raw, { recursive: true });
const book = fileURLToPath(new URL('../src/voice/clips/manifest.json', import.meta.url));
const made: Record<string, string> = existsSync(book) ? JSON.parse(readFileSync(book, 'utf8')) : {};
const only = process.argv.includes('--only') ? new Set(process.argv[process.argv.indexOf('--only') + 1].split(',')) : null;
const want = stamps();
let spent = 0;

interface Align { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }
async function speak(cast: Cast, text: string): Promise<{ audio: Buffer; align: Align }> {
  const { id, stability } = ACTORS[cast];
  for (let k = 0; ; k++) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}/with-timestamps?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(process.env.ELEVENLABS_API_KEY ? { 'xi-api-key': process.env.ELEVENLABS_API_KEY } : {}) },
      body: JSON.stringify({ text, model_id: MODEL, language_code: 'zh', voice_settings: { stability, similarity_boost: 0.8 } }),
    });
    if (r.ok) { spent += Number(r.headers.get('character-cost') ?? 0); const j = await r.json() as { audio_base64: string; alignment: Align }; return { audio: Buffer.from(j.audio_base64, 'base64'), align: j.alignment }; }
    if ((r.status === 429 || r.status >= 500) && k < 4) { await new Promise((ok) => setTimeout(ok, 1500 * 2 ** k)); continue; }
    throw new Error(`${r.status} ${(await r.text()).slice(0, 300)}`);
  }
}
/** 去掉首尾静音，统一响度，压成单声道 */
function finish(from: string, to: string, loud: number, cut?: [number, number]) {
  const trim = 'silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-46dB:start_silence=0.06,areverse';
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...(cut ? ['-ss', String(cut[0]), '-to', String(cut[1])] : []), '-i', from, '-af', `${trim},loudnorm=I=${loud}:TP=-1.5:LRA=11,aresample=44100`, '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '64k', to]);
}

/** 返回一个函数：在一段时间里找最安静的 20 毫秒 */
function valley(f: string) {
  const pcm = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', f, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length >> 1);
  return (a: number, b: number) => {
    let best = (a + b) / 2; let low = Infinity;
    for (let t = a; t <= b; t += 0.005) { let e = 0; const i = Math.max(0, Math.round((t - 0.01) * 16000)); for (let k = i; k < i + 320; k++) e += (x[k] ?? 0) ** 2; if (e < low) { low = e; best = t; } }
    return best;
  };
}

type Job = { key: string; want: string; run: () => Promise<void> };
const jobs: Job[] = Object.entries(SCRIPT).map(([key, [cast, text]]) => ({
  key, want: want[key],
  run: async () => {
    const { audio } = await speak(cast, text);
    writeFileSync(`${raw}${key}.mp3`, audio);
    finish(`${raw}${key}.mp3`, `${dir}${key}.mp3`, ACTORS[cast].loud);
  },
}));
// 路名、方向：一口气念完，再按时间戳切开，语气才一致
const strip = (key: string, items: readonly string[], names: string[], text: string) => jobs.push({
  key, want: want[key],
  run: async () => {
    // 上次的录音和时间戳还在就直接重切，不再花钱
    const kept = `${raw}${key}.${want[key]}`;
    if (!existsSync(`${kept}.json`)) { const { audio, align } = await speak('dispatch', text); writeFileSync(`${kept}.mp3`, audio); writeFileSync(`${kept}.json`, JSON.stringify(align)); }
    const align = JSON.parse(readFileSync(`${kept}.json`, 'utf8')) as Align;
    const said = align.characters.join('');
    const { character_start_times_seconds: from, character_end_times_seconds: to } = align;
    const quiet = valley(`${kept}.mp3`);
    let at = 0;
    items.forEach((w, i) => {
      const a = said.indexOf(w, at);
      if (a < 0) throw new Error(`时间戳里找不到“${w}”`);
      at = a + w.length;
      const b = at - 1;
      // 在前后停顿里最安静的地方下刀，字头字尾都不会缺。时间戳有时比声音晚将近 0.2 秒，往前多找一段
      const start = a ? quiet(Math.max(0, (to[a - 2] ?? 0) - 0.24), from[a] + 0.03) : 0;
      const end = at < from.length - 1 && from[at + 1] !== undefined ? quiet(to[b] - 0.24, from[at + 1] + 0.03) : to[to.length - 1] + 0.4;
      finish(`${kept}.mp3`, `${dir}${names[i]}.mp3`, ACTORS.dispatch.loud, [start, end]);
    });
  },
});
strip('roads', ROADS, ROADS.map((_, i) => `road${i}`), STRIPS.roads);
strip('headings', ['目标沿', ...HEADINGS.map((d) => `向${d}逃窜`)], ['runAlong', ...HEADINGS.map((_, i) => `dir${i}`)], STRIPS.headings);

const todo = jobs.filter((j) => (only ? only.has(j.key) : made[j.key] !== j.want));
console.log(`共 ${jobs.length} 条，要生成 ${todo.length} 条`);
const queue = [...todo];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let j = queue.shift(); j; j = queue.shift()) {
    try { await j.run(); made[j.key] = j.want; } catch (e) { console.error(`${j.key} 失败：${(e as Error).message}`); process.exitCode = 1; }
    writeFileSync(book, `${JSON.stringify(Object.fromEntries(Object.entries(made).sort()), null, 1)}\n`);
  }
}));
// 每段的实际长度，导播台按它排节目
const length = (f: string) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }));
writeFileSync(fileURLToPath(new URL('../src/voice/times.json', import.meta.url)), `${JSON.stringify(Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.mp3')).sort().map((f) => [f.slice(0, -4), Math.round(length(`${dir}${f}`) * 100) / 100])))}\n`);
console.log(`完成，用掉 ${spent} 点`);
