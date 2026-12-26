import type { Rank } from '../police/crew';
import type { Outfit } from './figure';

export const PLAYER: Outfit = { skin: 0xe0b08c, hair: 0x1c1512, top: 0xa8321f, under: 0xe9e2d2, pants: 0x2b3a52, shoes: 0xe7e3d8, sole: 0xffffff, hat: 'hair', bag: 0x33383a };
const FORCE = { pants: 0x273449, shoes: 0x1a1c20, sole: 0x141518, belt: 0x17191d, hair: 0x15110f } as const;
export const POLICE: Record<Rank, Outfit[]> = {
  patrol: [
    { ...FORCE, skin: 0xd9a784, top: 0x6f9bc4, hat: 'peak', hatColor: 0x1b2a44, bare: true },
    { ...FORCE, skin: 0xb98058, top: 0x6f9bc4, face: 'b', hat: 'peak', hatColor: 0x1b2a44, bare: true },
    { ...FORCE, skin: 0xddae89, top: 0x6f9bc4, face: 'f', hat: 'cap', hatColor: 0x1b2a44, bare: true },
  ],
  pursuit: [
    { ...FORCE, skin: 0xe3b690, top: 0x2c4060, hat: 'cap', hatColor: 0x1b2a44, vest: 0x1d2a3d, label: 'POLICE' },
    { ...FORCE, skin: 0xc38d66, top: 0x2c4060, face: 'b', hat: 'cap', hatColor: 0x1b2a44, vest: 0x1d2a3d, label: 'POLICE' },
  ],
  swat: [{ ...FORCE, skin: 0xc99570, top: 0x4f5d62, pants: 0x465257, hat: 'helmet', hatColor: 0x3e4a4f, vest: 0x333c41, label: 'SWAT' }],
};
export const CIVIL: Outfit[] = [
  { skin: 0xe2b48f, hair: 0x3a2417, top: 0xd9b24a, under: 0xffffff, pants: 0x46505a, shoes: 0x3a2a20, hat: 'long', face: 'f' },
  { skin: 0x9a6a48, hair: 0x0e0c0b, top: 0x4f8f7a, pants: 0x8a7a5e, shoes: 0xdcdcdc, hat: 'beanie', hatColor: 0xc7552e, face: 'b' },
  { skin: 0xe6b893, hair: 0x15110f, top: 0xe9e6de, pants: 0x2d3338, shoes: 0x201c1a, hat: 'hair', bare: true },
  { skin: 0xd8a27c, hair: 0x6a6a68, top: 0x5d6470, under: 0xe9e6de, pants: 0x3b3f46, shoes: 0x1c1a19, hat: 'hair', face: 'b' },
  { skin: 0xe4b996, hair: 0x221813, top: 0xb5546a, pants: 0x27303d, shoes: 0xe9e4da, hat: 'bun', face: 'f', bag: 0x6b4a33 },
  { skin: 0xc58f69, hair: 0x15110f, top: 0x35618f, pants: 0x9a8c72, shoes: 0x5a3d28, hat: 'cap', hatColor: 0xf0ece2 },
  { skin: 0xe8bd98, hair: 0x4b2d1a, top: 0x7a9a5c, pants: 0x39424e, shoes: 0xd8d2c4, hat: 'long', face: 'f', bare: true },
  { skin: 0x7d5236, hair: 0x0c0a09, top: 0xd0713a, pants: 0x303a48, shoes: 0xf0f0ec, hat: 'hair', bag: 0x2c3a4c },
];
