import { describe, expect, it } from "vitest";
import { SNOW } from "../src/config/game";
import { SnowField, scatterMounds, type ShovelEdge } from "../src/world/snowField";

/** A 30 m × 60 m patch of flat ground with an even base layer. */
function field(ground: (x: number, z: number) => number = () => 0): SnowField {
  const f = new SnowField({ x0: -15, z0: 0, width: 30, length: 60, cell: 0.5 }, ground);
  f.fillBase(0.25, 1);
  return f;
}

/** Drag a level edge of `width` centred on x from z0 to z1, `height` above the ground. */
function pass(f: SnowField, x: number, z0: number, z1: number, height: number, capacity = 50, width = 5.4) {
  const edge: ShovelEdge = { ax: x - width / 2, ay: height, az: z0, bx: x + width / 2, by: height, bz: z0 };
  for (let z = z0; z <= z1; z += 0.05) {
    edge.az = edge.bz = z;
    f.shovelStep(edge, capacity);
  }
}

describe("snow field", () => {
  it("conserves volume through scraping, filling and spilling", () => {
    const f = field();
    f.addMound({ x: 0, z: 20, height: 2, radiusA: 5, radiusB: 4, angle: 0.4 });
    f.addMound({ x: 6, z: 35, height: 0.6, radiusA: 3, radiusB: 3, angle: 0 });
    const before = f.totalVolume();
    pass(f, 1, 5, 50, 0.3, 4); // small capacity forces spilling
    pass(f, -2, 50, 8, 0.5); // back the other way, higher
    pass(f, 4, 10, 55, 0.0); // digging into the base layer
    expect(f.totalVolume()).toBeCloseTo(before, 3);
  });

  it("leaves a flat surface after a pass at a fixed shovel height", () => {
    const f = field();
    f.addMound({ x: 0, z: 20, height: 1.5, radiusA: 2, radiusB: 2, angle: 0 });
    pass(f, 0, 5, 50, 0.35);
    // From the mound on, the path is level at the edge height: the mound cut down, the snow
    // carried from it filling the base layer up beyond it. Before the mound nothing was carried.
    for (const z of [20, 23, 26]) {
      for (const x of [-1.5, 0, 1.5]) expect(f.depthAt(x, z)).toBeCloseTo(0.35, 3);
    }
    expect(f.depthAt(0, 10)).toBeCloseTo(0.25, 6);
  });

  it("carries the snow, then spreads it where the surface is below the edge", () => {
    const f = field();
    f.addMound({ x: 0, z: 10, height: 1, radiusA: 2, radiusB: 2, angle: 0 });
    pass(f, 0, 2, 14, 0.25);
    const load = f.carried;
    expect(load).toBeGreaterThan(1);
    pass(f, 0, 14, 59, 0.3);
    expect(f.carried).toBeLessThan(load);
    expect(f.depthAt(0, 20)).toBeCloseTo(0.3, 3);
  });

  it("follows the ground under the snow", () => {
    const slope = (_x: number, z: number) => z * 0.3;
    const f = field(slope);
    expect(f.depthAt(0, 30)).toBeCloseTo(0.25, 6);
    const edge = { ax: -2, ay: 9 + 0.1, az: 30, bx: 2, by: 9 + 0.1, bz: 30 };
    f.shovelStep(edge, 10);
    expect(f.depthAt(0, 30)).toBeCloseTo(0.1, 3);
  });
});

describe("smoothness", () => {
  const area = { x0: -12, z0: 2, x1: 12, z1: 58 };
  const score = (f: SnowField) => f.smoothFraction(area, SNOW.smoothCell, SNOW.smoothRadius, SNOW.smoothTolerance);

  it("counts an even layer as smooth, whatever its depth", () => {
    const f = field();
    expect(score(f)).toBe(1);
  });

  it("counts a mound's footprint as rough", () => {
    const f = field();
    f.addMound({ x: 0, z: 30, height: 2, radiusA: 5, radiusB: 5, angle: 0 });
    const rough = (1 - score(f)) * 24 * 56;
    expect(rough).toBeGreaterThan(Math.PI * 3 * 3);
    expect(rough).toBeLessThan(Math.PI * 9 * 9);
  });

  it("is restored by levelling the mound", () => {
    const f = field();
    f.addMound({ x: 0, z: 30, height: 0.6, radiusA: 2.2, radiusB: 2.2, angle: 0 });
    expect(score(f)).toBeLessThan(1);
    pass(f, 0, 3, 57, 0.3);
    expect(score(f)).toBe(1);
  });

  it("does not count a gentle even slope of snow as rough", () => {
    const f = new SnowField({ x0: -15, z0: 0, width: 30, length: 60, cell: 0.5 }, () => 0);
    for (let j = 0; j < f.nz; j++) for (let i = 0; i < f.nx; i++) f.depth[j * f.nx + i] = 0.2 + j * 0.5 * 0.01;
    expect(score(f)).toBe(1);
  });
});

describe("mound layout", () => {
  const area = { x0: -20, z0: 10, x1: 20, z1: 390 };
  const mounds = scatterMounds(area, { ...SNOW.mounds, maxSlope: SNOW.moundMaxSlope });

  it("places every mound inside the area from a fixed seed", () => {
    expect(mounds.length).toBe(SNOW.mounds.small.count + SNOW.mounds.big.count);
    expect(scatterMounds(area, { ...SNOW.mounds, maxSlope: SNOW.moundMaxSlope })).toEqual(mounds);
    for (const m of mounds) {
      expect(m.x).toBeGreaterThan(area.x0);
      expect(m.x).toBeLessThan(area.x1);
    }
  });

  it("keeps mound flanks no steeper than packed snow stands", () => {
    for (const m of mounds) {
      const steepest = (Math.PI * m.height) / (2 * Math.min(m.radiusA, m.radiusB));
      expect(steepest).toBeLessThanOrEqual(SNOW.moundMaxSlope + 1e-9);
    }
  });
});
