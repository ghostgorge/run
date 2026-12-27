/**
 * 打哔哩哔哩 Toy 的上传包：npm run toy
 * 输出 toy/RUN-toy-带人声.zip 和 toy/RUN-toy-不带人声.zip，index.html 就在压缩包最外层
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { build } from 'vite';

const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'toy');
const PACKS = [['toy', 'RUN-toy-带人声.zip'], ['toy-mute', 'RUN-toy-不带人声.zip']] as const;
/** 不带人声的包里连一个音频文件都不能有 */
const AUDIO = /\.(mp3|wav|ogg|m4a)$/;
/** 平台会发布的后缀里，这个游戏用到的几种；多出别的就停下来，别等上传时才发现 */
const ALLOWED = new Set(['.html', '.js', '.css', '.svg', '.woff2', '.mp3']);
const MAX_INDEX = 1024 * 1024;
const MAX_ZIP = 50_000_000;

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(join(dir, f.name)) : [join(dir, f.name)]));

/** 标准 zip；文件名都是英文，时间固定，同样的内容打出来的包一模一样 */
function zip(files: { name: string; data: Buffer }[]) {
  const body: Buffer[] = []; const index: Buffer[] = [];
  let at = 0;
  for (const { name, data } of files) {
    const path = Buffer.from(name); const small = deflateRawSync(data, { level: 9 });
    const pack = small.length < data.length; const bytes = pack ? small : data;
    const meta = Buffer.alloc(26);
    [[20, 0], [0x800, 2], [pack ? 8 : 0, 4], [0, 6], [0x5c21, 8]].forEach(([v, o]) => meta.writeUInt16LE(v, o));
    meta.writeUInt32LE(crc32(data), 10); meta.writeUInt32LE(bytes.length, 14); meta.writeUInt32LE(data.length, 18); meta.writeUInt16LE(path.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    body.push(Buffer.from('PK\x03\x04'), meta, path, bytes);
    index.push(Buffer.from('PK\x01\x02\x14\x00'), meta, tail, path);
    at += 30 + path.length + bytes.length;
  }
  const dir = Buffer.concat(index); const end = Buffer.alloc(18);
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(dir.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...body, dir, Buffer.from('PK\x05\x06'), end]);
}

mkdirSync(OUT, { recursive: true });
for (const [mode, name] of PACKS) {
  const dir = join(OUT, mode);
  rmSync(dir, { recursive: true, force: true });
  await build({ root: ROOT, mode, logLevel: 'warn', build: { outDir: dir, emptyOutDir: true } });
  const files = walk(dir).map((p) => ({ name: relative(dir, p).split(sep).join('/'), data: readFileSync(p) })).sort((a, b) => (a.name < b.name ? -1 : 1));
  const odd = files.filter((f) => !ALLOWED.has(extname(f.name)));
  if (odd.length) throw new Error(`Toy 不收这些文件：${odd.map((f) => f.name).join('、')}`);
  if (mode === 'toy-mute' && files.some((f) => AUDIO.test(f.name))) throw new Error('不带人声的包里混进了音频文件');
  const entry = files.find((f) => f.name === 'index.html');
  if (!entry || entry.data.length > MAX_INDEX) throw new Error('最外层要有 index.html，并且不超过 1 MB');
  const data = zip(files);
  if (data.length >= MAX_ZIP) throw new Error(`压缩包 ${data.length} 字节，超过 50 MB`);
  writeFileSync(join(OUT, name), data);
  console.log(`${name}  ${(data.length / 1e6).toFixed(1)} MB，${files.length} 个文件`);
}
