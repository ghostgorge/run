// 把 dist-toy、dist-toy-split 打成能直接上传到 B 站 Toy 的压缩包：index.html 在最外层，只有平台认得的文件
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';

const ALLOW = /\.(html|js|css|mp3|woff2)$/;
for (const dir of ['dist-toy', 'dist-toy-split']) {
  const names = readdirSync(dir, { recursive: true }).map(String).filter((f) => statSync(`${dir}/${f}`).isFile()).map((f) => f.replaceAll('\\', '/')).sort((a, b) => Number(b === 'index.html') - Number(a === 'index.html') || (a < b ? -1 : 1));
  const odd = names.filter((f) => !ALLOW.test(f));
  if (odd.length) throw new Error(`${dir} 里有平台可能不收的文件：${odd.join('、')}`);
  // 平台的硬限制：入口页解压后不能超过 1MB
  if (statSync(`${dir}/index.html`).size > 1e6) throw new Error(`${dir}/index.html 超过 1MB`);
  const body = [];
  const list = [];
  let at = 0;
  for (const f of names) {
    const raw = readFileSync(`${dir}/${f}`);
    const data = deflateRawSync(raw, { level: 9 });
    const name = Buffer.from(f);
    // 版本、标志、压缩方式、时间、日期（固定成 1980-01-01，内容不变压缩包就不变）、校验、两个大小、文件名长度、附加长度
    const head = Buffer.alloc(26);
    [20, 0x800, 8, 0, 0x21].forEach((v, i) => head.writeUInt16LE(v, i * 2));
    [crc32(raw), data.length, raw.length].forEach((v, i) => head.writeUInt32LE(v, 10 + i * 4));
    head.writeUInt16LE(name.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    body.push(Buffer.from('PK\x03\x04'), head, name, data);
    list.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, name);
    at += 30 + name.length + data.length;
  }
  const index = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(at, 16);
  const out = `${dir}.zip`;
  writeFileSync(out, Buffer.concat([...body, index, end]));
  console.log(`${out}  ${names.length} 个文件  ${(statSync(out).size / 1e6).toFixed(1)} MB`);
}
