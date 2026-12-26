import { CanvasTexture, DynamicDrawUsage, Group, InstancedMesh, Matrix4, MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3 } from 'three';
import { Geo, rgb, yawQuat } from '../core/geo';
import { propGeometry } from '../world/props';
import type { Blockade, GearType } from './Blockade';

const _m = new Matrix4();
const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3(1, 1, 1);
const SEG = 0.8;

function barrierGeometry() {
  const g = new Geo();
  const red = rgb(0xd8261c);
  const white = rgb(0xf4f3ee);
  const steel = rgb(0x5d656b);
  for (const y of [0.36, 0.7]) for (let k = 0; k < 6; k++) g.box(-0.917 + k * 0.367, y, 0, 0.367, 0.22, 0.05, 0, (k + (y > 0.5 ? 1 : 0)) % 2 ? red : white, { bottom: true });
  for (const x of [-0.85, 0.85]) { g.beam([x, 0, 0.3], [x, 1, 0], 0.05, 0.05, steel); g.beam([x, 0, -0.3], [x, 1, 0], 0.05, 0.05, steel); }
  return g.geometry();
}
function signGeometry() {
  const g = new Geo();
  const steel = rgb(0x5d656b);
  g.box(0, 0.42, 0, 0.9, 0.98, 0.04, 0, rgb(0x1746a2), { bottom: true });
  for (const x of [-0.35, 0.35]) { g.beam([x, 0, -0.32], [x, 1.2, -0.04], 0.04, 0.04, steel); g.beam([x, 0, 0.12], [x, 0.6, -0.02], 0.04, 0.04, steel); }
  return g.geometry();
}
/** 一节地刺：黄黑底条 + 两排钢钉 */
function spikeGeometry() {
  const g = new Geo();
  const black = rgb(0x17191b);
  const yellow = rgb(0xf0b41a);
  const steel: [number, number, number] = [1.1, 1.12, 1.15];
  for (let k = 0; k < 4; k++) for (const z of [-0.27, 0.27]) g.box(-0.3 + k * 0.2, 0.005, z, 0.2, 0.035, 0.09, 0, k % 2 ? black : yellow);
  g.box(0, 0.005, 0, SEG, 0.02, 0.46, 0, black);
  for (let k = 0; k < 4; k++) for (const z of [-0.13, 0.13]) g.cyl(-0.3 + k * 0.2 + (z > 0 ? 0.1 : 0) - 0.05, 0.02, z, 0.034, 0.002, 0.13, 5, steel);
  return g.geometry();
}
function signTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#1746a2';
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#fff';
  g.lineWidth = 8;
  g.strokeRect(12, 12, 232, 232);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = '700 100px "Barlow Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif';
  g.fillText('STOP', 128, 88);
  g.fillText('POLICE', 128, 182, 214);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** 检查站道具与地刺的绘制 */
export class BlockView {
  readonly group = new Group();
  private readonly meshes: Record<GearType | 'spike' | 'face', InstancedMesh>;
  constructor() {
    const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    const make = (geo: ReturnType<Geo['geometry']>, n: number, m = mat, shadow = true) => {
      const o = new InstancedMesh(geo, m, n);
      o.instanceMatrix.setUsage(DynamicDrawUsage);
      o.castShadow = shadow;
      o.receiveShadow = true;
      o.frustumCulled = false;
      o.count = 0;
      this.group.add(o);
      return o;
    };
    this.meshes = {
      cone: make(propGeometry('cone'), 64), barrier: make(barrierGeometry(), 32), sign: make(signGeometry(), 8), spike: make(spikeGeometry(), 96, mat, false),
      face: make(new PlaneGeometry(0.86, 0.94).translate(0, 0.91, 0.024) as ReturnType<Geo['geometry']>, 8, new MeshStandardMaterial({ map: signTexture(), roughness: 0.5 }), false),
    };
  }
  update(blocks: Blockade[]) {
    const n = { cone: 0, barrier: 0, sign: 0, spike: 0, face: 0 };
    for (const b of blocks) {
      for (const g of b.gear) {
        _p.set(0, -g.hy, 0).applyQuaternion(g.rot).add(g.pos);
        _m.compose(_p, g.rot, _s);
        const o = this.meshes[g.type];
        if (n[g.type] < o.instanceMatrix.count) o.setMatrixAt(n[g.type]++, _m);
        if (g.type === 'sign' && n.face < 8) this.meshes.face.setMatrixAt(n.face++, _m);
      }
      for (const s of b.plan.strips) {
        const k = Math.max(1, Math.round((s.half * 2) / SEG));
        _q.copy(yawQuat(s.yaw) as Quaternion);
        for (let i = 0; i < k && n.spike < 96; i++) {
          const u = -s.half + SEG / 2 + (i * (s.half * 2 - SEG)) / Math.max(1, k - 1);
          _p.set(s.x - Math.cos(s.yaw) * u, s.y + 0.015, s.z + Math.sin(s.yaw) * u);
          this.meshes.spike.setMatrixAt(n.spike++, _m.compose(_p, _q, _s));
        }
      }
    }
    for (const [k, o] of Object.entries(this.meshes)) { o.count = n[k as keyof typeof n]; o.visible = o.count > 0; o.instanceMatrix.needsUpdate = true; }
  }
}
