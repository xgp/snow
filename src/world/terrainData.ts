import type { SurfaceId } from "../config/physics";
import { clamp, createRng, createSimplex2D, fbm, lerp, ridged, smoothstep } from "../util/noise";

/**
 * Procedural mountain heightfield with carved ski trails.
 *
 * Pure data: no Babylon types, so tests and tools can use it. The render mesh and the physics
 * collider are both built from `heights`, so what you see is what the tracks touch.
 *
 * Grid layout: sample (i, j) sits at x = -size/2 + i·cell, z = -size/2 + j·cell, stored at
 * index j·samples + i. +Z is north (uphill), +X is east.
 */

export interface TrailPoint {
  x: number;
  z: number;
  /** Groomed surface height at this point, m. */
  y: number;
}

export interface Trail {
  readonly name: string;
  /** Rated from the steepest pitch once heights are known (North American scale). */
  difficulty: "green" | "blue" | "black";
  /** Groomed width, m. */
  readonly width: number;
  /** Centreline from top (index 0) to bottom. */
  readonly points: TrailPoint[];
}

/** Where the playable run goes and how its pitch varies. */
export interface PlayRunSpec {
  /** Centreline x, m. The run is straight up the hill (+Z). */
  x: number;
  zBottom: number;
  length: number;
  width: number;
  /** Relative steepness at evenly spaced points from bottom to top. */
  steepness: readonly number[];
}

export interface PlayRun extends PlayRunSpec {
  zTop: number;
  halfWidth: number;
  /** Groomed surface height along the centreline, one sample per PROFILE_STEP metres from the bottom. */
  profile: Float32Array;
}

export interface TerrainOptions {
  seed: number;
  size: number;
  samples: number;
  relief: number;
  rockSlopeDeg: number;
  playRun?: PlayRunSpec;
}

const TRAIL_NAMES = ["Corduroy", "Hare Run", "Old Mine", "Cornice", "Lift Line", "Ptarmigan"];
const TRAIL_EDGE = 18; // m of blend from groomed surface to natural terrain
const TRAIL_SEGMENTS = 96;
/** Radius of the low-pass filter that defines the groomed surface, m. */
const GROOM_SMOOTHING = 70;
const BASE_GRADE = 280; // m of transition from the flat base pad to natural slope
const PROFILE_STEP = 1; // m between play run profile samples
/** The run's surface is flat across out to this far past its edge, m, then blends into the hill. */
const RUN_SHOULDER = 4;
const RUN_BLEND = 30;
/** Gap kept between other trails and the play run's edge, m: room for the tree wall. */
const RUN_CLEARANCE = 28;

export class TerrainData {
  readonly size: number;
  readonly samples: number;
  readonly cell: number;
  readonly half: number;
  readonly heights: Float32Array;
  /** 1 on a groomed trail, fading to 0 at its edge. */
  readonly trailMask: Float32Array;
  readonly trails: Trail[];
  readonly base: { x: number; z: number; y: number; radius: number };
  /** The run the player grooms, or null for a scenery-only mountain. */
  readonly playRun: PlayRun | null;
  /** Where the snowcat starts: the bottom of the play run facing uphill, or the base area. */
  readonly spawn: { x: number; z: number; yaw: number };
  readonly rockSlopeDeg: number;
  minHeight = Infinity;
  maxHeight = -Infinity;

  constructor(opts: TerrainOptions) {
    this.size = opts.size;
    this.samples = opts.samples;
    this.cell = opts.size / (opts.samples - 1);
    this.half = opts.size / 2;
    this.rockSlopeDeg = opts.rockSlopeDeg;
    this.heights = new Float32Array(opts.samples * opts.samples);
    this.trailMask = new Float32Array(opts.samples * opts.samples);

    // The base area is graded flat before trails are cut, so runs ease into it.
    const natural = makeMountain(opts);
    const baseZ = -this.half * 0.8;
    const base = { x: 0, z: baseZ, y: natural(0, baseZ), radius: 130 };
    this.base = base;
    const run = opts.playRun;
    this.playRun = run
      ? { ...run, zTop: run.zBottom + run.length, halfWidth: run.width / 2, profile: new Float32Array(Math.floor(run.length / PROFILE_STEP) + 1) }
      : null;
    this.spawn = this.playRun ? { x: this.playRun.x, z: this.playRun.zBottom + 6, yaw: 0 } : { x: base.x, z: base.z, yaw: 0 };
    const graded = (x: number, z: number) => {
      const wb = smoothstep(base.radius + BASE_GRADE, base.radius, Math.hypot(x - base.x, z - base.z));
      return lerp(natural(x, z), base.y, wb);
    };
    this.trails = this.layoutTrails(opts.seed);
    this.fill(graded);
  }

  /** Index of grid sample (i, j). */
  index(i: number, j: number): number {
    return j * this.samples + i;
  }

  /** Terrain height at world (x, z), bilinear between grid samples, matching the mesh. */
  heightAt(x: number, z: number): number {
    return this.sample(this.heights, x, z);
  }

  trailMaskAt(x: number, z: number): number {
    return this.sample(this.trailMask, x, z);
  }

  /** Unit surface normal at (x, z). */
  normalAt(x: number, z: number): { x: number; y: number; z: number } {
    const e = this.cell;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e);
    const dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    const len = Math.hypot(dx, 1, dz);
    return { x: -dx / len, y: 1 / len, z: -dz / len };
  }

  slopeDegAt(x: number, z: number): number {
    return (Math.acos(clamp(this.normalAt(x, z).y, -1, 1)) * 180) / Math.PI;
  }

  /** What kind of snow (or rock) the tracks are on. Grooming state will refine this later. */
  surfaceAt(x: number, z: number): SurfaceId {
    if (this.slopeDegAt(x, z) > this.rockSlopeDeg) return "rock";
    const mask = this.trailMaskAt(x, z);
    if (mask > 0.6) return "groomed";
    if (mask > 0.15) return "packed";
    return "powder";
  }

  /** Height of the play run's surface at distance z along it (flat across the run). */
  playRunHeightAt(z: number): number {
    const run = this.playRun!;
    const f = clamp((z - run.zBottom) / PROFILE_STEP, 0, run.profile.length - 1);
    const i = Math.min(Math.floor(f), run.profile.length - 2);
    return lerp(run.profile[i], run.profile[i + 1], f - i);
  }

  contains(x: number, z: number): boolean {
    return Math.abs(x) < this.half && Math.abs(z) < this.half;
  }

  private sample(grid: Float32Array, x: number, z: number): number {
    const n = this.samples;
    const fx = clamp((x + this.half) / this.cell, 0, n - 1);
    const fz = clamp((z + this.half) / this.cell, 0, n - 1);
    const i = Math.min(Math.floor(fx), n - 2);
    const j = Math.min(Math.floor(fz), n - 2);
    const tx = fx - i;
    const tz = fz - j;
    const a = grid[j * n + i];
    const b = grid[j * n + i + 1];
    const c = grid[(j + 1) * n + i];
    const d = grid[(j + 1) * n + i + 1];
    // Split each cell on the same diagonal as the mesh triangles so heights match exactly.
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }

  private layoutTrails(seed: number): Trail[] {
    const rng = createRng(seed ^ 0x5eed);
    const trails: Trail[] = [];
    const count = 5;
    const zTop = this.half * 0.55;
    const zBottom = this.base.z + this.base.radius * 0.5;

    for (let k = 0; k < count; k++) {
      const spread = (k / (count - 1) - 0.5) * 2; // -1..1
      const xTop = spread * this.half * 0.4 + (rng() - 0.5) * 80;
      const xBottom = this.base.x + spread * 60;
      const amp = 60 + rng() * 110;
      const freq = 1 + rng() * 1.8;
      const phase = rng() * Math.PI * 2;
      const width = 32 + rng() * 22;

      // Heights are filled in once the groomed surface exists (see fill()).
      const points: TrailPoint[] = [];
      for (let q = 0; q <= TRAIL_SEGMENTS; q++) {
        const t = q / TRAIL_SEGMENTS;
        const z = lerp(zTop, zBottom, t);
        const x = lerp(xTop, xBottom, smoothstep(0, 1, t)) + amp * Math.sin(phase + t * Math.PI * 2 * freq) * Math.sin(Math.PI * t);
        points.push({ x, z, y: 0 });
      }
      this.keepClearOfPlayRun(points, width, spread);
      trails.push({ name: TRAIL_NAMES[k % TRAIL_NAMES.length], difficulty: "blue", width, points });
    }
    return trails;
  }

  /**
   * Bend a scenery trail around the play run so the run's tree walls are unbroken. The trail
   * keeps to whichever side of the run it mostly runs on, easing back over 120 m past each end.
   */
  private keepClearOfPlayRun(points: TrailPoint[], width: number, spread: number): void {
    const run = this.playRun;
    if (!run) return;
    const near = points.filter((p) => p.z > run.zBottom - 60 && p.z < run.zTop + 60);
    const meanDx = near.length ? near.reduce((a, p) => a + p.x - run.x, 0) / near.length : spread;
    const side = meanDx === 0 ? (spread >= 0 ? 1 : -1) : Math.sign(meanDx);
    const edge = run.x + side * (run.halfWidth + width / 2 + RUN_CLEARANCE);
    for (const p of points) {
      const outside = p.z < run.zBottom ? run.zBottom - p.z : p.z > run.zTop ? p.z - run.zTop : 0;
      const w = smoothstep(120, 0, outside);
      if (w > 0 && side * (p.x - edge) < 0) p.x = lerp(p.x, edge, w);
    }
  }

  /** Lay out the play run's centreline: the hill's drop shared out by the steepness pattern. */
  private buildPlayRunProfile(groomed: Float32Array): void {
    const run = this.playRun!;
    const n = run.profile.length;
    const k = run.steepness.length;
    const steepnessAt = (u: number) => {
      const f = clamp(u, 0, 1) * (k - 1);
      const i = Math.min(Math.floor(f), k - 2);
      const t = f - i;
      return lerp(run.steepness[i], run.steepness[i + 1], (1 - Math.cos(Math.PI * t)) / 2);
    };
    const cumulative = new Float32Array(n);
    for (let s = 1; s < n; s++) cumulative[s] = cumulative[s - 1] + steepnessAt((s - 0.5) / (n - 1)) * PROFILE_STEP;
    const y0 = this.sample(groomed, run.x, run.zBottom);
    const y1 = this.sample(groomed, run.x, run.zTop);
    for (let s = 0; s < n; s++) run.profile[s] = y0 + ((y1 - y0) * cumulative[s]) / cumulative[n - 1];
  }

  /** Blend weight of the play run's surface and its groomed mask at (x, z). */
  private playRunWeights(x: number, z: number): { surface: number; mask: number } {
    const run = this.playRun;
    if (!run) return { surface: 0, mask: 0 };
    const dx = Math.abs(x - run.x);
    const flat = run.halfWidth + RUN_SHOULDER;
    const ends = (pad: number, blend: number) =>
      smoothstep(run.zBottom - pad - blend, run.zBottom - pad, z) * smoothstep(run.zTop + pad + blend, run.zTop + pad, z);
    return {
      surface: smoothstep(flat + RUN_BLEND, flat, dx) * ends(12, RUN_BLEND),
      mask: smoothstep(flat, run.halfWidth + 1, dx) * ends(6, 3),
    };
  }

  /**
   * Build the final heightfield.
   *
   * Groomers smooth a run but follow the hill, so a trail's surface is a low-pass filtered copy
   * of the natural terrain. Every trail is cut into the same filtered surface, which makes
   * crossings and merges line up with no steps.
   */
  private fill(natural: (x: number, z: number) => number): void {
    const n = this.samples;
    const raw = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      const z = -this.half + j * this.cell;
      for (let i = 0; i < n; i++) raw[j * n + i] = natural(-this.half + i * this.cell, z);
    }
    const radius = Math.max(1, Math.round(GROOM_SMOOTHING / this.cell / 2));
    const groomedSurface = boxBlur(boxBlur(raw, n, radius), n, radius);

    for (const trail of this.trails) {
      for (const p of trail.points) p.y = this.sample(groomedSurface, p.x, p.z);
      trail.difficulty = rateTrail(trail);
    }
    if (this.playRun) this.buildPlayRunProfile(groomedSurface);
    const runTarget = (z: number) => {
      const run = this.playRun!;
      // Past its ends the run follows the groomed surface; along it, the designed profile.
      return z < run.zBottom || z > run.zTop ? this.sample(groomedSurface, run.x, z) : this.playRunHeightAt(z);
    };

    for (let j = 0; j < n; j++) {
      const z = -this.half + j * this.cell;
      for (let i = 0; i < n; i++) {
        const x = -this.half + i * this.cell;
        const idx = j * n + i;
        let wMax = 0;
        let mask = 0;
        for (const trail of this.trails) {
          const d = distanceToTrail(trail, x, z);
          if (d === null) continue;
          wMax = Math.max(wMax, smoothstep(trail.width / 2 + TRAIL_EDGE, (trail.width / 2) * 0.8, d));
          mask = Math.max(mask, smoothstep(trail.width / 2 + 2, trail.width / 2 - 4, d));
        }
        // The base pad (garage, lodge, lift terminals) is packed by traffic.
        const db = Math.hypot(x - this.base.x, z - this.base.z);
        mask = Math.max(mask, smoothstep(this.base.radius, this.base.radius - 20, db));

        let h = lerp(raw[idx], groomedSurface[idx], wMax);
        const run = this.playRunWeights(x, z);
        if (run.surface > 0) h = lerp(h, runTarget(z), run.surface);
        mask = Math.max(mask, run.mask);
        this.heights[idx] = h;
        this.trailMask[idx] = mask;
        if (h < this.minHeight) this.minHeight = h;
        if (h > this.maxHeight) this.maxHeight = h;
      }
    }
  }
}

/** Steepest sustained pitch along the centreline decides the rating. */
function rateTrail(trail: Trail): Trail["difficulty"] {
  let steepest = 0;
  const pts = trail.points;
  for (let i = 0; i + 2 < pts.length; i += 2) {
    const a = pts[i];
    const b = pts[i + 2];
    steepest = Math.max(steepest, Math.atan2(a.y - b.y, Math.hypot(a.x - b.x, a.z - b.z)));
  }
  const deg = (steepest * 180) / Math.PI;
  return deg > 30 ? "black" : deg > 20 ? "blue" : "green";
}

/** Separable box blur of an n×n grid, edges clamped. Two passes approximate a Gaussian. */
function boxBlur(src: Float32Array, n: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const span = 2 * r + 1;
  for (let j = 0; j < n; j++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[j * n + clamp(k, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      tmp[j * n + i] = sum / span;
      sum += src[j * n + Math.min(i + r + 1, n - 1)] - src[j * n + Math.max(i - r, 0)];
    }
  }
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[clamp(k, 0, n - 1) * n + i];
    for (let j = 0; j < n; j++) {
      out[j * n + i] = sum / span;
      sum += tmp[Math.min(j + r + 1, n - 1) * n + i] - tmp[Math.max(j - r, 0) * n + i];
    }
  }
  return out;
}

/** Distance to a trail centreline, or null if out of reach. Trails run monotonically down in z, so only nearby segments are checked. */
function distanceToTrail(trail: Trail, x: number, z: number): number | null {
  const pts = trail.points;
  const zTop = pts[0].z;
  const zBot = pts[pts.length - 1].z;
  const reach = trail.width / 2 + TRAIL_EDGE;
  if (z > zTop + reach || z < zBot - reach) return null;

  const segLen = (zTop - zBot) / (pts.length - 1);
  const guess = clamp(Math.round((zTop - z) / segLen), 0, pts.length - 2);
  const window = Math.ceil(reach / segLen) + 2;
  let best = Infinity;
  for (let s = Math.max(0, guess - window); s <= Math.min(pts.length - 2, guess + window); s++) {
    const a = pts[s];
    const b = pts[s + 1];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz), 0, 1);
    best = Math.min(best, Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t)));
  }
  return best <= reach ? best : null;
}

/** Natural (un-groomed) mountain surface. */
function makeMountain(opts: TerrainOptions): (x: number, z: number) => number {
  const continental = createSimplex2D(opts.seed);
  const rugged = createSimplex2D(opts.seed + 1);
  const detail = createSimplex2D(opts.seed + 2);
  const warp = createSimplex2D(opts.seed + 3);
  const half = opts.size / 2;
  const R = opts.relief;

  return (x: number, z: number): number => {
    // Domain warp breaks up the regularity of the noise, like real drainage patterns.
    const wx = x + 120 * warp(x / 900, z / 900);
    const wz = z + 120 * warp(x / 900 + 31.7, z / 900 - 12.3);

    const u = clamp((wz + half) / opts.size, 0, 1); // 0 at south (base) edge, 1 at north (summit)
    const s = Math.abs(wx) / half; // 0 on the centreline, 1 at the east/west edges

    // Concave alpine profile: gentle runout at the bottom, steepening toward the summit.
    let h = R * Math.pow(u, 1.35);
    // Bowl: flanking ridges rise toward the east and west edges.
    h += R * 0.28 * s * s * (0.4 + 0.6 * u);
    // Summit massif.
    h += R * 0.1 * Math.exp(-((wx * wx) / (2 * 300 * 300) + ((wz - half * 0.85) ** 2) / (2 * 300 * 300)));
    // Large rolling landforms.
    h += 45 * fbm(continental, wx / 650, wz / 650, 4);
    // Rocky crests: stronger higher up and toward the flanking ridges, gentler in the ski bowl.
    h += 90 * smoothstep(0.35, 1, u) * (0.25 + 0.75 * s) * (ridged(rugged, wx / 420, wz / 420, 5) - 0.45);
    // Small bumps and rolls that a groomer feels.
    h += 2.5 * fbm(detail, x / 45, z / 45, 3);
    return h;
  };
}
