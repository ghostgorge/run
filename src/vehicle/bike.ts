import { CylinderGeometry, DoubleSide, Group, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Quaternion, TorusGeometry, Vector3 } from 'three';
import { clamp, damp } from '../core/math';
import { Animator, palmFacing, type Seat } from '../foot/animate';
import { Figure } from '../foot/figure';
import { PLAYER } from '../foot/outfits';
import { Bodywork, brick, cast, egg, mass, type P3, rod, S, STILL } from '../foot/sculpt';
import { cabinMaterial, Dials, finish, lit, mirrorGlass, pane2, TRIMS } from './cockpit';
import type { VehicleSpec } from './specs';
import type { VehiclePhysics } from './VehiclePhysics';

const PAD = S.belt; const PLASTIC = S.dark; const METAL = S.metal; const GLOSS = S.eye;
/** 握把中心、方向 */
const GRIP = new Vector3(0.315, 1.0, 0.338);
const ALONG = new Vector3(0.94, 0.03, -0.34).normalize();
/** 前叉转轴的上端 */
const HEAD = new Vector3(0, 0.98, 0.42);

function handlebars(spec: VehicleSpec) {
  const b = new Bodywork();
  // 上联板、螺母
  b.add(cast(mass([[brick([0, 0.985, 0.415], [0.115, 0.012, 0.03], 0.01), 0], [rod([0.105, 0.96, 0.425], [0.105, 1.0, 0.412], 0.029, 0.029), 0.02], [rod([-0.105, 0.96, 0.425], [-0.105, 1.0, 0.412], 0.029, 0.029), 0.02]]), [-0.15, 0.94, 0.37], [0.15, 1.02, 0.47], 0.0095), () => [METAL, 0.5], STILL);
  b.put(new CylinderGeometry(0.017, 0.017, 0.014, 6), [0, 1.003, 0.415], METAL, 0.9);
  for (const k of [1, -1]) b.put(new CylinderGeometry(0.012, 0.014, 0.014, 16), [k * 0.105, 1.008, 0.411], METAL, k > 0 ? 1.1 : 1.1);
  const axle = new Vector3(0, spec.wheelR, spec.axleF);
  for (const k of [1, -1]) {
    // 前叉：上粗下细，外管镀金色
    const up = new Vector3(k * 0.105, 0.97, 0.423); const lo = new Vector3(k * 0.105, axle.y, axle.z);
    const d = up.clone().sub(lo); const len = d.length(); const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize());
    const at = (t: number) => new Matrix4().makeRotationFromQuaternion(q).setPosition(lo.clone().lerp(up, t));
    b.put(new CylinderGeometry(0.0255, 0.0255, len * 0.62, 20), at(0.69), METAL, 0.85);
    b.put(new CylinderGeometry(0.0195, 0.0195, len * 0.42, 18), at(0.2), METAL, 1.25);
    b.put(new CylinderGeometry(0.032, 0.03, len * 0.14, 18), at(0.03), PLASTIC, 1);
    b.put(new CylinderGeometry(0.0285, 0.0285, 0.02, 20), at(0.39), PLASTIC, 0.8);
    // 把座与把管
    const g = new Vector3(k * GRIP.x, GRIP.y, GRIP.z); const a = new Vector3(k * ALONG.x, ALONG.y, ALONG.z);
    const p = (t: number): P3 => [g.x + a.x * t, g.y + a.y * t, g.z + a.z * t];
    b.add(cast(mass([[rod([k * 0.105, 0.985, 0.42], p(-0.15), 0.017, 0.012), 0], [rod(p(-0.16), p(0.07), 0.0105, 0.0105), 0.008]]), [k > 0 ? 0.06 : -0.45, 0.95, 0.26], [k > 0 ? 0.45 : -0.06, 1.04, 0.47], 0.0085), () => [METAL, 0.55], STILL);
    // 橡胶握套：一圈圈的纹
    b.add(cast((x, y, z) => {
      const t = (x - g.x) * a.x + (y - g.y) * a.y + (z - g.z) * a.z;
      return rod(p(-0.062), p(0.06), 0.0158, 0.0158)(x, y, z) - 0.0007 * Math.sin(t * 700);
    }, [Math.min(p(-0.09)[0], p(0.09)[0]) - 0.01, 0.965, 0.27], [Math.max(p(-0.09)[0], p(0.09)[0]) + 0.01, 1.035, 0.41], 0.0065), () => [PAD, 0.7], STILL);
    b.put(new CylinderGeometry(0.0195, 0.0195, 0.022, 20), new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), a)).setPosition(...p(0.085)), METAL, 0.9);
    b.put(new CylinderGeometry(0.0235, 0.0235, 0.007, 20), new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), a)).setPosition(...p(-0.069)), PLASTIC, 0.9);
    // 开关盒、按键
    const c = p(-0.092);
    b.add(cast(brick(c, [0.02, 0.02, 0.02], 0.009, k * -0.34), [c[0] - 0.035, c[1] - 0.035, c[2] - 0.035], [c[0] + 0.035, c[1] + 0.035, c[2] + 0.035], 0.0075), () => [PLASTIC, 1], STILL);
    b.add(cast(brick([c[0] + k * 0.002, c[1] + 0.006, c[2] - 0.02], [0.007, 0.005, 0.005], 0.003), [c[0] - 0.014, c[1] - 0.006, c[2] - 0.032], [c[0] + 0.016, c[1] + 0.018, c[2] - 0.008], 0.0045), () => [k < 0 ? S.iris : PLASTIC, k < 0 ? 1 : 2.4], STILL);
    // 刹车／离合拉杆、油杯
    const f: P3 = [p(-0.11)[0], p(0)[1] - 0.004, p(-0.11)[2] + 0.034];
    b.add(cast(mass([[rod(f, [p(0.05)[0], p(0.05)[1] - 0.012, p(0.05)[2] + 0.062], 0.0068, 0.0058, 1, 1), 0], [egg([p(0.055)[0], p(0.05)[1] - 0.012, p(0.055)[2] + 0.062], [0.009, 0.009, 0.009]), 0.004], [rod(f, p(-0.115), 0.011, 0.014), 0.01]]), [Math.min(f[0], p(0.07)[0]) - 0.03, 0.96, 0.3], [Math.max(f[0], p(0.07)[0]) + 0.03, 1.04, 0.45], 0.0072), () => [METAL, 0.75], STILL);
    const m = p(-0.13);
    b.put(new CylinderGeometry(0.019, 0.017, 0.032, 20), [m[0], m[1] + 0.034, m[2] + 0.034], PLASTIC, k > 0 ? 1 : 1.2);
    b.put(new CylinderGeometry(0.0198, 0.0198, 0.006, 20), [m[0], m[1] + 0.052, m[2] + 0.034], METAL, 0.6);
    // 油管
    b.add(cast(mass([[rod([m[0], m[1] + 0.02, m[2] + 0.05], [k * 0.08, 0.97, 0.5], 0.0045, 0.0045), 0], [rod([k * 0.08, 0.97, 0.5], [k * 0.09, 0.8, 0.52], 0.0045, 0.0045), 0.01]]), [k > 0 ? 0.05 : -0.26, 0.78, 0.36], [k > 0 ? 0.26 : -0.05, 1.05, 0.54], 0.0075), () => [PLASTIC, 0.7], STILL);
  }
  return b;
}
/** 固定在车身上的：仪表座、后视镜支架、油箱盖与防滑贴 */
function nose() {
  const b = new Bodywork();
  b.add(cast(mass([[brick([0, 1.035, 0.505], [0.088, 0.046, 0.0105], 0.009, 0, 0.62), 0], [rod([0, 1.02, 0.52], [0, 0.95, 0.58], 0.022, 0.028, 1.5), 0.03]]), [-0.11, 0.92, 0.45], [0.11, 1.1, 0.62], 0.0078), (_x, _y, z) => [z > 0.53 ? PLASTIC : GLOSS, 1], STILL);
  for (const k of [1, -1]) b.add(cast(mass([[egg([k * 0.3, 1.115, 0.475], [0.079, 0.043, 0.026]), 0], [rod([k * 0.15, 0.955, 0.555], [k * 0.255, 1.085, 0.49], 0.0105, 0.0085), 0.03]]), [k > 0 ? 0.12 : -0.4, 0.93, 0.42], [k > 0 ? 0.4 : -0.12, 1.18, 0.58], 0.0088), () => [PLASTIC, 0.9], STILL);
  b.put(new CylinderGeometry(0.038, 0.04, 0.014, 32).rotateX(-0.06), [0, 0.988, 0.2], METAL, 0.9);
  for (let i = 0; i < 6; i++) b.put(new CylinderGeometry(0.0035, 0.0035, 0.003, 8), [Math.cos(i * 1.047) * 0.031, 0.996, 0.2 + Math.sin(i * 1.047) * 0.031], PLASTIC, 0.8);
  b.put(new TorusGeometry(0.012, 0.0022, 6, 18).rotateX(Math.PI / 2), [0, 0.996, 0.2], PLASTIC, 1);
  return b;
}

const smoke = new MeshStandardMaterial({ color: 0x1b2226, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.34, side: DoubleSide, depthWrite: false, envMapIntensity: 1.6 });
let parts: { bars: ReturnType<typeof finish>; nose: ReturnType<typeof finish> } | null = null;
const material = cabinMaterial(1, 0, true);

/** 摩托的车把、仪表和骑手 */
export class BikeKit {
  readonly rider = new Group();
  readonly man: Figure;
  /** 随转向转动的部分 */
  readonly steer: Group;
  private readonly dials: Dials;
  private readonly anim = new Animator();
  private readonly seat: Seat;
  private readonly axis: Vector3;
  private readonly base: Quaternion[];
  private lean = 0; private nod = 0; private turn = 0; private tick = 0;
  /** 眼睛在车身坐标里的位置 */
  static readonly EYE = new Vector3(0, 1.445, -0.02);

  constructor(spec: VehicleSpec, body: Group, fork: Group, paint: number) {
    parts ??= { bars: finish(handlebars(spec), TRIMS.bike), nose: finish(nose(), TRIMS.bike) };
    this.steer = fork;
    const add = (to: Group, m: Mesh) => { m.castShadow = m.receiveShadow = true; to.add(m); return m; };
    add(fork, new Mesh(parts.bars, material)); add(body, new Mesh(parts.nose, material));
    this.dials = new Dials(spec, 'sport', 512, 256);
    const face = new Mesh(new PlaneGeometry(0.158, 0.079).rotateY(Math.PI), lit(this.dials.texture));
    face.position.set(0, 1.0415, 0.4955); face.rotation.x = 0.62; body.add(face);
    for (const s of [1, -1]) { const g = new Mesh(pane2(0.142, 0.072, s > 0 ? 0.58 : 0, s > 0 ? 1 : 0.42, 0.1, 0.9, 0.7), mirrorGlass); g.position.set(s * 0.3, 1.115, 0.448); g.rotation.y = s * -0.16; body.add(g); }
    this.man = new Figure({ ...PLAYER, hat: 'moto', hatColor: paint, gloves: true });
    this.man.dress('wheel');
    this.rider.add(this.man.root);
    this.axis = new Vector3(0, HEAD.y - spec.wheelR, HEAD.z - spec.axleF).normalize();
    // 手：指尖朝前下方，掌心压在握把后上方
    this.base = [1, -1].map((k) => palmFacing(k as 1 | -1, _f.set(k * 0.32, -0.42, 0.85), _p.set(-k * 0.16, -0.72, -0.35), new Quaternion()));
    this.seat = {
      hip: new Vector3(0, 0.985, -0.36), recline: 0.62, lean: 0, look: 0, knees: 0.16, elbows: 0.75, toe: [0.42, 0.42],
      feet: [new Vector3(0.185, 0.475, -0.27), new Vector3(-0.185, 0.475, -0.27)], hands: [{ at: new Vector3(), q: new Quaternion() }, { at: new Vector3(), q: new Quaternion() }],
    };
  }
  update(car: VehiclePhysics, dt: number, first: boolean, near: boolean) {
    const { seat: s, steer } = this;
    this.turn = damp(this.turn, car.steer * 0.7, 14, dt);
    _q.setFromAxisAngle(this.axis, this.turn);
    steer.quaternion.copy(_q); steer.position.copy(HEAD).sub(_f.copy(HEAD).applyQuaternion(_q));
    for (const i of [0, 1] as const) {
      const k = i ? -1 : 1;
      s.hands[i].at.set(k * GRIP.x, GRIP.y, GRIP.z).applyQuaternion(_q).add(steer.position);
      s.hands[i].q.copy(_q).multiply(this.base[i]);
    }
    // 过弯时身子往里探，急刹时抬起来
    this.lean = damp(this.lean, clamp(car.lean, -0.8, 0.8), 6, dt);
    this.nod = damp(this.nod, clamp(-car.longAccel * 0.008, -0.05, 0.1) + clamp((car.speed - 25) * 0.005, 0, 0.14), 5, dt);
    s.lean = this.lean * 0.12; s.curl = first ? 0 : this.nod;
    // 第一人称时身子压低，肩膀在镜头下方
    s.recline = first ? 0.74 : 0.62; s.hip.z = first ? -0.43 : -0.36;
    s.hip.x = -this.lean * 0.06; s.look = first ? 0 : clamp(car.steer * 1.4 - this.lean * 0.4, -0.5, 0.5);
    this.man.firstPerson(first); this.man.detail(first || near);
    this.anim.sit(this.man, s);
    if (this.tick++ % 2 === 0 && (first || near)) this.dials.draw(car, this.turn);
  }
  dispose() { this.dials.texture.dispose(); this.man.dispose(); }
}
export { smoke as smokedGlass };
const _q = new Quaternion(); const _f = new Vector3(); const _p = new Vector3();
