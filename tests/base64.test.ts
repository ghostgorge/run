import { describe, expect, it } from 'vitest';
import { unbase64 } from '../src/core/base64';

describe('base64 解码', () => {
  it('和标准结果一致，带不带等号、网址写法都行', () => {
    for (let n = 0; n < 40; n++) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 97 + n * 31) & 255);
      const s = Buffer.from(b).toString('base64');
      expect([...unbase64(s)]).toEqual([...b]);
      expect([...unbase64(Buffer.from(b).toString('base64url'))]).toEqual([...b]);
      expect([...unbase64(`data:x;base64,${s}`, 14)]).toEqual([...b]);
    }
  });
  it('混进别的字符就报错', () => { expect(() => unbase64('ab*d')).toThrow(); });
});
