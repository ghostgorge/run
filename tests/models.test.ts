import { BufferGeometry, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fleetGeometry } from '../src/vehicle/models';
import { type VariantId, VARIANTS } from '../src/vehicle/variants';

const shell = (g: BufferGeometry) => { const m = new Mesh(g, new MeshBasicMaterial()); m.updateMatrixWorld(); return m; };

describe.each(Object.keys(VARIANTS) as VariantId[])('%s 车模', (id) => {
  const spec = VARIANTS[id];
  const g = fleetGeometry(spec);
  it('顶点都是有效数字', () => {
    for (const part of [g.paint, g.detail, g.glass, g.tail, g.under, g.wheel]) {
      const p = part.getAttribute('position').array; const n = part.getAttribute('normal').array;
      expect(p.length).toBeGreaterThan(0);
      expect([...p, ...n].every(Number.isFinite)).toBe(true);
    }
  });
  it('从底下看是封闭的，翻车时不露空', () => {
    const car = [g.under, g.detail, g.paint].map(shell);
    const ray = new Raycaster(); const up = new Vector3(0, 1, 0);
    const miss: string[] = [];
    for (let z = -spec.length / 2 + 0.25; z <= spec.length / 2 - 0.25; z += 0.17) for (let x = -spec.width / 2 + 0.2; x <= spec.width / 2 - 0.2; x += 0.13) {
      ray.set(new Vector3(x, -1, z), up);
      const hit = ray.intersectObjects(car)[0];
      // 轮拱里可以看到拱顶，其余地方应当很低就碰到底盘
      if (!hit || hit.point.y > spec.wheelR + 0.75) miss.push(`${x.toFixed(2)},${z.toFixed(2)}`);
    }
    expect(miss).toEqual([]);
  });
  it('底盘不拖地', () => {
    g.under.computeBoundingBox();
    expect(g.under.boundingBox!.min.y).toBeGreaterThan(0.07);
  });
});
