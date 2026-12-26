import RAPIER from '@dimforge/rapier3d-compat';
import type { BoxCollider, CylCollider, TriSoup } from './geo';
import { WORLD_HALF } from '../world/layout';
import { GRID, type Terrain } from '../world/terrain';

export { RAPIER };
export type Surface = 'asphalt' | 'dirt' | 'grass' | 'hard';

/** 碰撞分组：高 16 位是自身类别，低 16 位是可与之碰撞的类别 */
const WORLD = 1;
const VEHICLE = 2;
const DEBRIS = 4;
const PROP = 8;
const PERSON = 16;
export const GROUPS = {
  world: (WORLD << 16) | 0xffff,
  vehicle: (VEHICLE << 16) | (WORLD | VEHICLE | PROP),
  /** 低速时挡住车辆的路灯、消防栓；镜头和车轮射线会忽略它们 */
  prop: (PROP << 16) | VEHICLE,
  /** 被撞飞的道具只和地面、建筑碰撞，不会把车顶翻 */
  debris: (DEBRIS << 16) | WORLD,
  /** 车轮与镜头射线只看静态世界 */
  ray: (0xffff << 16) | WORLD,
  /** 人的胶囊不参与碰撞求解（免得把车顶停），移动全靠查询 */
  person: PERSON << 16,
  /** 只看车 */
  cars: (0xffff << 16) | VEHICLE,
  /** 走路会被墙、车和立杆挡住 */
  walk: (0xffff << 16) | (WORLD | VEHICLE | PROP),
  /** 子弹 */
  shot: (0xffff << 16) | (WORLD | VEHICLE | PROP | DEBRIS),
};

export const STEP_DT = 1 / 60;

export class Physics {
  world!: RAPIER.World;
  private surfaces = new Map<number, Surface>();

  static async create() {
    await RAPIER.init();
    const p = new Physics();
    p.world = new RAPIER.World({ x: 0, y: -9.81 * 1.35, z: 0 });
    p.world.timestep = STEP_DT;
    return p;
  }

  private add(desc: RAPIER.ColliderDesc, surface: Surface, friction: number) {
    const c = this.world.createCollider(desc.setCollisionGroups(GROUPS.world).setFriction(friction));
    this.surfaces.set(c.handle, surface);
    return c;
  }
  addTerrain(t: Terrain) {
    const size = WORLD_HALF * 2;
    this.add(RAPIER.ColliderDesc.heightfield(GRID, GRID, t.columnMajor(), { x: size, y: 1, z: size }, RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES), 'grass', 0.7);
    // 看不见的边界墙
    const h = WORLD_HALF - 12;
    for (const [x, z, hx, hz] of [[h, 0, 2, h], [-h, 0, 2, h], [0, h, h, 2], [0, -h, h, 2]]) {
      this.add(RAPIER.ColliderDesc.cuboid(hx, 200, hz).setTranslation(x, 100, z), 'hard', 0);
    }
  }
  addSoup(s: TriSoup, surface: Surface) {
    if (!s.idx.length) return;
    this.add(RAPIER.ColliderDesc.trimesh(new Float32Array(s.pos), new Uint32Array(s.idx)), surface, 0.6);
  }
  /**
   * 静态碰撞体数量会直接拖慢每一步，所以按类别各合并成一个复合形状。
   * 复合形状内部自带层级包围盒，上万个子形状几乎不增加开销。
   */
  addBoxes(list: BoxCollider[]) {
    const rails = list.filter((b) => b.kind === 'rail');
    const solid = list.filter((b) => b.kind !== 'rail');
    for (const [set, friction] of [[rails, 0.05], [solid, 0.25]] as const) {
      if (!set.length) continue;
      const d = RAPIER.ColliderDesc.compound(
        set.map((b) => new RAPIER.Cuboid(b.hx, b.hy, b.hz)), set.map((b) => ({ x: b.x, y: b.y, z: b.z })), set.map((b) => b.q),
        RAPIER.CompoundFlags.FIX_INTERNAL_EDGES,
      );
      this.add(d.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min), 'hard', friction);
    }
  }
  addCylinders(list: CylCollider[]) {
    if (!list.length) return;
    const d = RAPIER.ColliderDesc.compound(
      list.map((c) => new RAPIER.Cylinder(c.hh, c.r)), list.map((c) => ({ x: c.x, y: c.y, z: c.z })), list.map(() => ({ x: 0, y: 0, z: 0, w: 1 })),
    );
    this.add(d, 'hard', 0.3);
  }
  private legs: RAPIER.KinematicCharacterController | null = null;
  /** 所有步行者共用的水平移动求解器：沿墙滑动 */
  get walker() {
    if (!this.legs) {
      this.legs = this.world.createCharacterController(0.02);
      this.legs.setApplyImpulsesToDynamicBodies(false);
    }
    return this.legs;
  }
  private readonly line = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  /** 两点之间第一个挡住的距离；没有返回 null */
  between(ax: number, ay: number, az: number, bx: number, by: number, bz: number, groups: number = GROUPS.ray, skip?: InstanceType<typeof RAPIER.RigidBody>) {
    const dx = bx - ax; const dy = by - ay; const dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.05) return null;
    this.line.origin = { x: ax, y: ay, z: az };
    this.line.dir = { x: dx / d, y: dy / d, z: dz / d };
    const h = this.world.castRay(this.line, d, true, undefined, groups, undefined, skip);
    return h ? h.timeOfImpact : null;
  }
  surface(handle: number): Surface { return this.surfaces.get(handle) ?? 'hard'; }

  /** 向下找地面高度 */
  groundY(x: number, y: number, z: number): number | null {
    const hit = this.world.castRay(new RAPIER.Ray({ x, y, z }, { x: 0, y: -1, z: 0 }), 400, true, undefined, GROUPS.ray)
      // 正好落在地形网格线上时射线会漏掉，挪一点再试
      ?? this.world.castRay(new RAPIER.Ray({ x: x + 0.004, y, z: z + 0.006 }, { x: 0, y: -1, z: 0 }), 400, true, undefined, GROUPS.ray);
    return hit ? y - hit.timeOfImpact : null;
  }
}
