import {
  BufferAttribute, BufferGeometry, Color, Group, type Material, Mesh, MeshStandardMaterial, type Texture, type Vector3, type WebGLRenderer,
} from 'three';
import { type Canopy, canopyIndex } from '../air/AirUnit';
import { Batcher, slim, type BoxCollider, type CylCollider } from '../core/geo';
import { PHONE, VIEW } from '../core/device';
import { buildBuildings } from './buildings';
import { buildDocks } from './docks';
import { buildShops, findShops, type Shop } from './sprayShops';
import { makeFields } from './fields';
import { foliageMaterial, Grass, wind } from './foliage';
import { ROAD_SPECS, type RoadKind, WORLD_HALF } from './layout';
import { RoadNetwork } from './network';
import { lit, normalFrom, rooms, weather } from './materials';
import { AIR } from './air';
import { signTexture } from './signs';
import { NightMap } from './nightmap';
import { buildProps, type ParkedSpot, type Prop, type PropsOut } from './props';
import { buildRoadMeshes, type RoadColliders } from './roadMesh';
import { CELL, GRID, Terrain } from './terrain';
import {
  asphaltTexture, billboardTexture, bladeTexture, concreteTexture, detailTexture, dirtTexture, type FacadeMaps, facadeTexture, groundTexture, roadSignTexture, roadTexture,
  shopTexture, sidewalkTexture, tileTexture,
} from './textures';

export interface WorldColliders { roads: RoadColliders; boxes: BoxCollider[]; cyls: CylCollider[] }
/** 撑起天际线和路面的材质，看得远一些；其余是小东西 */
const GROUND = /^(road_|asphalt|dirtPlain|sidewalk|marking)/;
const BIG = /^(concrete|tile|shop|facade_|road_|asphalt|dirtPlain)/;
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export class World {
  readonly group = new Group();
  net!: RoadNetwork;
  terrain!: Terrain;
  colliders!: WorldColliders;
  props: Prop[] = [];
  get field() { return this.propsOut.field; }
  /** 喷漆店 */
  shops: Shop[] = [];
  /** 河上来回走的渔船 */
  get barges() { return this.propsOut.boats.map((b) => b.mesh); }
  parked: ParkedSpot[] = [];
  bushes: { x: number; z: number; r: number }[] = [];
  /** 某处附近的树冠 */
  canopies: (x: number, z: number) => readonly Canopy[] = () => [];
  /** 地表总图，小地图直接复用 */
  groundCanvas!: HTMLCanvasElement;
  feet!: ReturnType<typeof buildBuildings>['feet'];
  private propsOut!: PropsOut;
  night!: NightMap;
  private lampOf = new Map<Prop, number>();
  /** 夜里要点亮的材质：白天与夜里的发光强度 */
  private readonly signs: [MeshStandardMaterial, number, number][] = [];
  private readonly textures: Texture[] = [];

  async build(progress: (p: number, label: string) => void) {
    progress(0.04, '规划路网');
    await pause();
    this.net = new RoadNetwork();
    progress(0.1, '平整地形');
    await pause();
    this.terrain = new Terrain(this.net);
    const fields = makeFields(this.net, this.terrain);
    progress(0.24, '绘制地表');
    await pause();
    const ground = groundTexture(this.net, this.terrain, fields);
    this.groundCanvas = ground.canvas;
    progress(0.42, '铺设路面');
    await pause();
    const mats = this.materials(ground.texture);
    const batch = new Batcher();
    const roads = buildRoadMeshes(this.net, this.terrain, batch);
    progress(0.54, '建造城区');
    await pause();
    const small = new Batcher(130);
    const b = buildBuildings(this.net, this.terrain, batch, small);
    this.feet = b.feet;
    const docks = buildDocks(this.terrain, batch, b.feet);
    this.shops = findShops(this.net, b.feet);
    const spray = buildShops(this.shops, batch, small);
    progress(0.64, '种下树木');
    await pause();
    const p = buildProps(this.net, this.terrain, b.feet, fields, batch, mats);
    this.propsOut = p;
    this.props = p.props;
    this.parked = p.parked;
    this.bushes = p.bushes;
    this.canopies = canopyIndex(p.crowns);
    this.night = new NightMap((x, z) => this.terrain.height(x, z), [...p.lamps, ...b.lamps, ...docks.lamps, ...spray.lamps]);
    this.lampOf = p.lampOf;
    this.group.add(this.night.mesh);
    progress(0.76, '整理场景');
    await pause();
    this.group.add(this.terrainMesh(mats.ground));
    const shade = new Group();
    this.group.add(shade);
    const bulk = batch.build(mats, new Set(['ground', 'asphalt', 'marking', 'sidewalk', 'dirtPlain', ...Object.keys(ROAD_SPECS).map((k) => `road_${k}`)]), PHONE ? undefined : shade);
    this.group.add(bulk);
    if (PHONE) for (const m of bulk.children as Mesh[]) {
      this.cull.push({ mesh: m, far: BIG.test(m.name) ? VIEW.big : VIEW.small });
      // 先画楼，再画地面，挡住的地面就不用算了
      if (GROUND.test(m.name)) m.renderOrder = 10;
    }
    this.group.add(p.group);
    const close = new Group();
    this.group.add(close);
    const dress = small.build(mats, new Set(), PHONE ? undefined : close);
    for (const m of [...dress.children, ...close.children] as Mesh[]) this.dress.push({ mesh: m, cast: m.castShadow, only: m.parent === close, x: m.geometry.boundingSphere!.center.x, z: m.geometry.boundingSphere!.center.z, r: m.geometry.boundingSphere!.radius });
    this.group.add(dress);
    this.colliders = { roads, boxes: [...roads.boxes, ...b.boxes, ...p.boxes, ...docks.boxes, ...spray.boxes], cyls: [...b.cyls, ...p.trees, ...docks.cyls] };
  }

  /** 手机上换着用的模型（远近两份精细程度），预热时都要过一遍 */
  *spares(): Generator<[Mesh, BufferGeometry]> { for (const q of this.cull) if (q.lod) for (const g of q.lod) yield [q.mesh, g]; }
  update(camera: Vector3, time: number, dt: number) {
    wind.value = time;
    this.propsOut.update(camera, time, dt, this.reach);
    for (const q of this.cull) {
      const { center, radius } = q.mesh.geometry.boundingSphere!;
      const d = Math.hypot(camera.x - center.x, camera.z - center.z) - radius;
      q.mesh.visible = d < q.far;
      if (q.lod) q.mesh.geometry = q.lod[d > VIEW.coarse ? 1 : 0];
    }
    for (const q of this.dress) {
      const d = Math.hypot(camera.x - q.x, camera.z - q.z) - q.r;
      const near = d < 45 * this.reach;
      q.mesh.visible = q.only ? near : d < 210 * this.reach;
      q.mesh.castShadow = q.cast && near;
    }
    this.grass?.update(camera);
    for (const [m, day, dark] of this.signs) m.emissiveIntensity = day + (dark - day) * AIR.t.z;
  }
  /** 路灯被撞倒或立回来 */
  lampSwitch(p: Prop, on: boolean) { const i = this.lampOf.get(p); if (i !== undefined) this.night.set(i, on); }
  /** 立面小构件：远了不画 */
  private readonly dress: { mesh: Mesh; /** 自己会不会投影 */ cast: boolean; /** 只用来投影 */ only: boolean; x: number; z: number; r: number }[] = [];
  /** 手机上按距离收起来的大块；lod 为近处、远处两份精细程度不同的模型 */
  private readonly cull: { mesh: Mesh; far: number; lod?: [BufferGeometry, BufferGeometry] }[] = [];
  /** 细节距离的倍率 */
  reach = 1;
  grass: Grass | null = null;
  /** 近处草丛的范围与密度，0 为不画 */
  setGrass(cells: number, per: number) {
    if (this.grass) { this.grass.mesh.removeFromParent(); this.grass.mesh.dispose(); this.grass = null; }
    if (!cells) return;
    this.grass = new Grass(this.groundCanvas, this.net, this.terrain, this.feet, cells, per);
    this.group.add(this.grass.mesh);
  }

  /** 手机内存紧：把贴图全部传给显卡，再清空画它们用的画布；地表总图小地图还要用，留着 */
  release(renderer: WebGLRenderer) {
    const all = new Set<Texture>();
    this.group.traverse((o) => { for (const m of [(o as Mesh).material].flat()) if (m) for (const v of Object.values(m)) if ((v as Texture | null)?.isTexture) all.add(v as Texture); });
    for (const x of all) renderer.initTexture(x);
    for (const { image } of all) if (image instanceof HTMLCanvasElement && image !== this.groundCanvas) image.width = image.height = 0;
  }
  setAnisotropy(n: number) { for (const t of this.textures) { t.anisotropy = n; t.needsUpdate = true; } }

  private materials(ground: Texture): Record<string, Material> {
    const std = (map: Texture | null, rough: number, extra: Partial<MeshStandardMaterial> = {}) => {
      if (map) this.textures.push(map);
      const m = new MeshStandardMaterial({ map, roughness: rough, vertexColors: true });
      Object.assign(m, extra);
      return m;
    };
    const detail = detailTexture();
    // 远处看总图，近处叠加草地 / 砂砾细节
    const groundMat = std(ground, 0.97, { envMapIntensity: 0.7 });
    groundMat.onBeforeCompile = (s) => {
      s.uniforms.uDetail = { value: detail };
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D uDetail;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec2 wuv = vMapUv * ${(WORLD_HALF * 2).toFixed(1)};
          float d1 = texture2D(uDetail, wuv / 3.7).r;
          float d2 = texture2D(uDetail, wuv / 23.0).r;
          diffuseColor.rgb *= (0.55 + 0.9 * d1) * (0.72 + 0.56 * d2);`);
    };
    weather(groundMat, { scale: 2.1, bump: 0.9, blotch: 0.34 });
    const facade = (f: FacadeMaps, kind: 'flat' | 'shop' | 'tower' | 'none', glow = 1.1) => {
      const m = std(f.map, 1, { metalness: 1, roughnessMap: f.rough, metalnessMap: f.rough, emissiveMap: f.glow, envMapIntensity: 1.3, normalMap: normalFrom(f.relief, kind === 'tower' ? 1.2 : 3) });
      m.emissiveIntensity = glow;
      return kind === 'none' ? m : rooms(weather(m, { scale: 1.1, bump: 0.3, blotch: 0.3 }), kind);
    };
    const blade = bladeTexture();
    const walk = sidewalkTexture();
    const roof = tileTexture();
    const sign = signTexture();
    const mats: Record<string, Material> = {
      ground: groundMat,
      asphalt: weather(std(asphaltTexture(), 0.92), { scale: 0.9, bump: 0.55, blotch: 0.34, gloss: 0.28, pool: 1 }),
      dirtPlain: std(dirtTexture(), 1),
      sidewalk: weather(std(walk.map, 0.94, { normalMap: normalFrom(walk.relief, 2.2) }), { scale: 0.8, bump: 0.25, blotch: 0.3, pool: 0.8 }),
      concrete: weather(std(concreteTexture(), 0.93), { scale: 1.3, bump: 0.45, blotch: 0.3 }),
      marking: std(null, 0.8, { color: new Color(0xe9e6da), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      metal: lit(std(null, 0.48, { metalness: 0.45 })),
      painted: std(null, 0.62),
      lantern: std(null, 0.5, { color: new Color(0xf3dcb0), emissive: new Color(0xffc46a), emissiveIntensity: 0.5 }),
      tile: std(roof.map, 0.86, { normalMap: normalFrom(roof.relief, 3) }),
      billboard: std(billboardTexture(), 0.55, { emissive: new Color(0xffffff), emissiveIntensity: 0.12 }),
      roadsign: std(roadSignTexture(), 0.5),
      foliage: foliageMaterial(),
      prop: lit(std(null, 0.62)),
      shop: facade(shopTexture(), 'shop', 1),
      sign: std(sign, 0.55, { emissive: new Color(0xffffff), emissiveMap: sign, emissiveIntensity: 0.06 }),
      blade: std(blade, 0.5, { emissive: new Color(0xffffff), emissiveMap: blade, emissiveIntensity: 0.55 }),
    };
    this.signs.push([mats.lantern as MeshStandardMaterial, 0.35, 3.4], [mats.billboard as MeshStandardMaterial, 0.12, 0.95], [mats.blade as MeshStandardMaterial, 0.55, 2.1], [mats.sign as MeshStandardMaterial, 0.05, 1.15]);
    (mats.billboard as MeshStandardMaterial).emissiveMap = (mats.billboard as MeshStandardMaterial).map;
    for (const k of Object.keys(ROAD_SPECS) as RoadKind[]) mats[`road_${k}`] = weather(std(roadTexture(k, ROAD_SPECS[k].width), k === 'dirt' ? 1 : 0.9), k === 'dirt' ? { scale: 1.6, bump: 0.9, blotch: 0.3 } : { scale: 0.9, bump: 0.55, blotch: 0.34, gloss: 0.28, pool: 1 });
    for (const s of ['glass', 'office', 'resid', 'brick', 'plaster', 'metal'] as const) mats[`facade_${s}`] = facade(facadeTexture(s), s === 'glass' ? 'tower' : s === 'metal' ? 'none' : 'flat');
    return mats;
  }

  private terrainMesh(mat: Material) {
    const group = new Group();
    const t = this.terrain;
    const N = 40;
    const world = (i: number) => -WORLD_HALF + i * CELL;
    // 每 2×2 块合成一个网格；平地整块只用两个三角形
    for (let bj = 0; bj < GRID; bj += N * 2) for (let bi = 0; bi < GRID; bi += N * 2) {
      let steep = false;
      const block = (fine: number) => {
        const pos: number[] = []; const nor: number[] = []; const uv: number[] = []; const idx: number[] = [];
        for (let cj = bj; cj < Math.min(GRID, bj + N * 2); cj += N) for (let ci = bi; ci < Math.min(GRID, bi + N * 2); ci += N) {
          let lo = Infinity; let hi = -Infinity;
          for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const h = t.at(ci + i, cj + j); lo = Math.min(lo, h); hi = Math.max(hi, h); }
          // 只有起伏明显的区块需要投影
          if (hi - lo > 14) steep = true;
          const step = hi - lo < 0.01 ? N : fine;
          const m = N / step + 1;
          let k = pos.length / 3;
          for (let j = 0; j < m; j++) for (let i = 0; i < m; i++, k++) {
            const gi = ci + i * step;
            const gj = cj + j * step;
            pos.push(world(gi), t.at(gi, gj), world(gj));
            const nx = (t.at(gi - 1, gj) - t.at(gi + 1, gj)) / (2 * CELL);
            const nz = (t.at(gi, gj - 1) - t.at(gi, gj + 1)) / (2 * CELL);
            const l = Math.hypot(nx, 1, nz);
            nor.push(nx / l, 1 / l, nz / l);
            uv.push(gi / GRID, 1 - gj / GRID);
            if (i < m - 1 && j < m - 1) idx.push(k, k + m, k + 1, k + 1, k + m, k + m + 1);
          }
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
        g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
        g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
        g.setAttribute('color', new BufferAttribute(new Float32Array(pos.length).fill(1), 3));
        g.setIndex(idx);
        g.computeBoundingSphere();
        return slim(g);
      };
      const near = block(1);
      const mesh = new Mesh(near, mat);
      // 远处的山坡用粗一倍的网格
      if (PHONE) { this.cull.push({ mesh, far: VIEW.land, lod: [near, block(2)] }); mesh.renderOrder = 20; }
      mesh.name = 'land';
      mesh.receiveShadow = true;
      mesh.castShadow = steep;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    return group;
  }
}
