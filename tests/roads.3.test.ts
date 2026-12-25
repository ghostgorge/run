import { it } from 'vitest';
import { driveShard } from './roadDrive';

it('道路试跑 3/4：双向开完，不掉落、不卡住、不翻车', () => driveShard(2), 240000);
