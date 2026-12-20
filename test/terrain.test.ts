import { describe, expect, it } from "vitest";
import { TerrainData } from "../src/world/terrainData";
import { createSimplex2D } from "../src/util/noise";
import { WORLD } from "../src/config/world";

const terrain = new TerrainData({ seed: 1337, size: 2048, samples: 129, relief: 620, rockSlopeDeg: 42 });
const withRun = new TerrainData({ seed: 1337, size: 2048, samples: 257, relief: 620, rockSlopeDeg: 48, playRun: WORLD.playRun });

describe("noise", () => {
  it("is deterministic for a seed and stays in range", () => {
    const a = createSimplex2D(5);
    const b = createSimplex2D(5);
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37;
      const y = i * -0.71;
      expect(a(x, y)).toBe(b(x, y));
      expect(Math.abs(a(x, y))).toBeLessThanOrEqual(1.01);
    }
  });
});

describe("terrain", () => {
  it("matches the grid exactly at sample points", () => {
    for (const [i, j] of [
      [0, 0],
      [10, 20],
      [64, 64],
      [128, 128],
    ]) {
      const x = -terrain.half + i * terrain.cell;
      const z = -terrain.half + j * terrain.cell;
      expect(terrain.heightAt(x, z)).toBeCloseTo(terrain.heights[terrain.index(i, j)], 4);
    }
  });

  it("rises from the base to the summit by roughly the configured relief", () => {
    const relief = terrain.maxHeight - terrain.minHeight;
    expect(relief).toBeGreaterThan(500);
    expect(relief).toBeLessThan(1100);
    expect(terrain.heightAt(0, terrain.half * 0.7)).toBeGreaterThan(terrain.base.y + 350);
  });

  it("grooms the trail centrelines and leaves the forest alone", () => {
    for (const trail of terrain.trails) {
      const mid = trail.points[Math.floor(trail.points.length / 2)];
      expect(terrain.trailMaskAt(mid.x, mid.z)).toBeGreaterThan(0.9);
      expect(terrain.surfaceAt(mid.x, mid.z)).toBe("groomed");
    }
    expect(terrain.trailMaskAt(terrain.half - 5, 0)).toBe(0);
  });

  it("keeps groomed runs within ski-area steepness", () => {
    for (const trail of terrain.trails) {
      const slopes = trail.points.map((p) => terrain.slopeDegAt(p.x, p.z));
      const mean = slopes.reduce((a, b) => a + b) / slopes.length;
      expect(Math.max(...slopes)).toBeLessThan(45);
      expect(mean).toBeLessThan(25);
    }
  });

  it("flattens the base area", () => {
    const b = terrain.base;
    expect(terrain.slopeDegAt(b.x, b.z)).toBeLessThan(3);
  });
});

describe("play run", () => {
  const run = withRun.playRun!;
  const along: number[] = [];
  for (let z = run.zBottom + 5; z <= run.zTop - 5; z += 2) along.push(withRun.slopeDegAt(run.x, z));

  it("has flatter and steeper sections and stays under 30°", () => {
    expect(Math.max(...along)).toBeLessThan(30);
    expect(Math.max(...along)).toBeGreaterThan(18);
    expect(Math.min(...along)).toBeLessThan(6);
  });

  it("is flat across its width", () => {
    for (let z = run.zBottom + 10; z < run.zTop; z += 37) {
      const left = withRun.heightAt(run.x - run.halfWidth, z);
      const right = withRun.heightAt(run.x + run.halfWidth, z);
      expect(Math.abs(left - right)).toBeLessThan(0.05);
    }
  });

  it("is groomed inside and leaves room for a tree wall beside it", () => {
    expect(withRun.surfaceAt(run.x, (run.zBottom + run.zTop) / 2)).toBe("groomed");
    for (const trail of withRun.trails) {
      for (const p of trail.points) {
        if (p.z < run.zBottom - 10 || p.z > run.zTop + 10) continue;
        expect(Math.abs(p.x - run.x) - trail.width / 2).toBeGreaterThan(run.halfWidth + 10);
      }
    }
  });

  it("starts the snowcat at the bottom of the run facing uphill", () => {
    expect(withRun.spawn.z).toBeGreaterThan(run.zBottom);
    expect(withRun.spawn.z).toBeLessThan(run.zBottom + 15);
    expect(withRun.spawn.yaw).toBe(0);
  });
});
