import {
  BufferAttribute, BufferGeometry, Color, Group, type Material, Mesh, MeshStandardMaterial, type Texture, type Vector3,
} from 'three';
import { type Canopy, canopyIndex } from '../air/AirUnit';
import { Batcher, type BoxCollider, type CylCollider } from '../core/geo';
import { buildBuildings } from './buildings';
import { makeFields } from './fields';
import { foliageMaterial, Grass, wind } from './foliage';
import { ROAD_SPECS, type RoadKind, WORLD_HALF } from './layout';
import { RoadNetwork } from './network';
import { lit, normalFrom, rooms, weather } from './materials';
import { AIR } from './air';
import { NightMap } from './nightmap';
import { buildProps, type ParkedSpot, type Prop, type PropsOut } from './props';
import { buildRoadMeshes, type RoadColliders } from './roadMesh';
import { CELL, GRID, Terrain } from './terrain';
import {
  asphaltTexture, billboardTexture, bladeTexture, concreteTexture, detailTexture, dirtTexture, type FacadeMaps, facadeTexture, groundTexture, roadSignTexture, roadTexture,
  shopTexture, sidewalkTexture, tileTexture,
} from './textures';

export interface WorldColliders { roads: RoadColliders; boxes: BoxCollider[]; cyls: CylCollider[] }
const pause = () => new Promise<void>((r) => setTimeout(r, 0));

export class World {
  readonly group = new Group();
  net!: RoadNetwork;
  terrain!: Terrain;
  colliders!: WorldColliders;
  props: Prop[] = [];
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
    progress(0.64, '种下树木');
    await pause();
    const p = buildProps(this.net, this.terrain, b.feet, fields, batch, mats);
    this.propsOut = p;
    this.props = p.props;
    this.parked = p.parked;
    this.bushes = p.bushes;
    this.canopies = canopyIndex(p.crowns);
    this.night = new NightMap((x, z) => this.terrain.height(x, z), [...p.lamps, ...b.lamps]);
    this.lampOf = p.lampOf;
    this.group.add(this.night.mesh);
    progress(0.76, '整理场景');
    await pause();
    this.group.add(this.terrainMesh(mats.ground));
    this.group.add(batch.build(mats, new Set(['ground', 'asphalt', 'marking', 'sidewalk', 'dirtPlain', ...Object.keys(ROAD_SPECS).map((k) => `road_${k}`)])));
    this.group.add(p.group);
    const dress = small.build(mats, new Set());
    for (const m of dress.children as Mesh[]) this.dress.push({ mesh: m, x: m.geometry.boundingSphere!.center.x, z: m.geometry.boundingSphere!.center.z, r: m.geometry.boundingSphere!.radius });
    this.group.add(dress);
    this.colliders = { roads, boxes: [...roads.boxes, ...b.boxes, ...p.boxes], cyls: [...b.cyls, ...p.trees] };
  }

  update(camera: Vector3, time: number, dt: number) {
    wind.value = time;
    this.propsOut.update(camera, time, dt);
    for (const q of this.dress) {
      const d = Math.hypot(camera.x - q.x, camera.z - q.z) - q.r;
      q.mesh.visible = d < 210 * this.reach;
      q.mesh.castShadow = d < 45 * this.reach;
    }
    this.grass?.update(camera);
    for (const [m, day, dark] of this.signs) m.emissiveIntensity = day + (dark - day) * AIR.t.z;
  }
  /** 路灯被撞倒或立回来 */
  lampSwitch(p: Prop, on: boolean) { const i = this.lampOf.get(p); if (i !== undefined) this.night.set(i, on); }
  /** 立面小构件：远了不画 */
  private readonly dress: { mesh: Mesh; x: number; z: number; r: number }[] = [];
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
    const mats: Record<string, Material> = {
      ground: groundMat,
      asphalt: weather(std(asphaltTexture(), 0.92), { scale: 0.9, bump: 0.55, blotch: 0.34, gloss: 0.28, pool: 1 }),
      dirtPlain: std(dirtTexture(), 1),
      sidewalk: weather(std(walk.map, 0.94, { normalMap: normalFrom(walk.relief, 2.2) }), { scale: 0.8, bump: 0.25, blotch: 0.3, pool: 0.8 }),
      concrete: weather(std(concreteTexture(), 0.93), { scale: 1.3, bump: 0.45, blotch: 0.3 }),
      marking: std(null, 0.8, { color: new Color(0xe9e6da), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      metal: lit(std(null, 0.48, { metalness: 0.45 })),
      painted: std(null, 0.62),
      lantern: std(null, 0.6, { color: new Color(0xd03a22), emissive: new Color(0xff3a14), emissiveIntensity: 0.9 }),
      tile: std(roof.map, 0.86, { normalMap: normalFrom(roof.relief, 3) }),
      billboard: std(billboardTexture(), 0.55, { emissive: new Color(0xffffff), emissiveIntensity: 0.12 }),
      roadsign: std(roadSignTexture(), 0.5),
      foliage: foliageMaterial(),
      prop: lit(std(null, 0.62)),
      shop: facade(shopTexture(), 'shop', 1),
      blade: std(blade, 0.5, { emissive: new Color(0xffffff), emissiveMap: blade, emissiveIntensity: 0.55 }),
    };
    this.signs.push([mats.lantern as MeshStandardMaterial, 0.9, 2.6], [mats.billboard as MeshStandardMaterial, 0.12, 0.95], [mats.blade as MeshStandardMaterial, 0.55, 2.1]);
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
    for (let cj = 0; cj < GRID; cj += N) for (let ci = 0; ci < GRID; ci += N) {
      let lo = Infinity; let hi = -Infinity;
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { const h = t.at(ci + i, cj + j); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      const step = hi - lo < 0.01 ? N : 1;
      const m = N / step + 1;
      const pos = new Float32Array(m * m * 3);
      const nor = new Float32Array(m * m * 3);
      const uv = new Float32Array(m * m * 2);
      const col = new Float32Array(m * m * 3).fill(1);
      const idx: number[] = [];
      let k = 0;
      for (let j = 0; j < m; j++) for (let i = 0; i < m; i++, k++) {
        const gi = ci + i * step;
        const gj = cj + j * step;
        pos[k * 3] = world(gi); pos[k * 3 + 1] = t.at(gi, gj); pos[k * 3 + 2] = world(gj);
        const nx = (t.at(gi - 1, gj) - t.at(gi + 1, gj)) / (2 * CELL);
        const nz = (t.at(gi, gj - 1) - t.at(gi, gj + 1)) / (2 * CELL);
        const l = Math.hypot(nx, 1, nz);
        nor[k * 3] = nx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = nz / l;
        uv[k * 2] = gi / GRID; uv[k * 2 + 1] = 1 - gj / GRID;
        if (i < m - 1 && j < m - 1) idx.push(k, k + m, k + 1, k + 1, k + m, k + m + 1);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('normal', new BufferAttribute(nor, 3));
      g.setAttribute('uv', new BufferAttribute(uv, 2));
      g.setAttribute('color', new BufferAttribute(col, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      const mesh = new Mesh(g, mat);
      mesh.receiveShadow = true;
      // 只有起伏明显的区块需要投影
      mesh.castShadow = hi - lo > 14;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    return group;
  }
}
