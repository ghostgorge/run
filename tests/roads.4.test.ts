import { it } from 'vitest';
import { driveShard } from './roadDrive';

it('道路试跑 4/4：双向开完，不掉落、不卡住、不翻车', () => driveShard(3), 240000);
