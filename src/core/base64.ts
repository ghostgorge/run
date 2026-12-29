const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const AT = new Uint8Array(128).fill(255);
for (let i = 0; i < 64; i++) AT[ABC.charCodeAt(i)] = i;
AT[45] = 62; AT[95] = 63; // 网址里用的写法：- 和 _

/** 把 base64 文字还原成字节。自己解：有的平台会把浏览器自带的解码当成可疑代码拦下 */
export function unbase64(s: string, from = 0): Uint8Array<ArrayBuffer> {
  let end = s.length;
  while (end > from && s.charCodeAt(end - 1) === 61) end--;
  const out = new Uint8Array(((end - from) * 3) >> 2);
  let n = 0; let bits = 0; let have = 0;
  for (let i = from; i < end; i++) {
    const v = AT[s.charCodeAt(i)] ?? 255;
    if (v > 63) throw new Error('base64');
    bits = ((bits << 6) | v) & 0xfffff; have += 6;
    if (have >= 8) { have -= 8; out[n++] = (bits >> have) & 255; }
  }
  return out;
}
