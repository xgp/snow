import { clamp, createRng } from "../util/noise";

/**
 * Loose snow lying on the play run, as a depth grid, and the shovel that moves it.
 *
 * Pure data: no Babylon types. The grid stores snow depth above the terrain at nodes `cell`
 * metres apart; a node stands for a `cell × cell` patch of snow, so volume is depth × cell².
 * Track contacts read depth here, so the cat drives on the snow surface, not the ground under it.
 *
 * The shovel works in three steps every physics step (see `shovelStep`):
 *  1. Snow standing above the cutting edge is scraped up and carried on the shovel.
 *  2. Carried snow fills the nodes along the edge whose surface is below it, deepest first.
 *  3. Anything over the shovel's capacity spills off its ends.
 * Snow is only moved, never made or lost, so the total volume is conserved.
 */

/** Distances beyond each shovel end where spilled snow lands, m: a low windrow, not a wall. */
const SPILL_REACH = [0.5, 1, 1.5, 2, 2.5];

export interface SnowFieldOptions {
  /** World x and z of node (0, 0), m. */
  x0: number;
  z0: number;
  /** Size of the area covered, m. */
  width: number;
  length: number;
  /** Node spacing, m. */
  cell: number;
  /** Steepest rise between nodes that disturbed snow holds (tan of its angle of repose). Default 35°. */
  reposeSlope?: number;
}

export interface Mound {
  x: number;
  z: number;
  /** Peak height above the base layer, m. */
  height: number;
  /** Footprint semi-axes, m, and their rotation, radians. */
  radiusA: number;
  radiusB: number;
  angle: number;
}

/** The shovel's cutting edge in world coordinates for one step. */
export interface ShovelEdge {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

export interface ShovelResult {
  /** Snow carried on the shovel after this step, m³. */
  carried: number;
  /** Snow scraped up this step, m³. */
  scraped: number;
  /** Snow spilled off the shovel ends this step, m³. */
  spilled: number;
}

/** Region of the grid whose depth changed, in node indices (inclusive). */
export interface DirtyRect {
  i0: number;
  j0: number;
  i1: number;
  j1: number;
}

export class SnowField {
  readonly x0: number;
  readonly z0: number;
  readonly cell: number;
  /** Nodes across (x) and along (z). */
  readonly nx: number;
  readonly nz: number;
  /** Snow depth at each node, m. Index j·nx + i. */
  readonly depth: Float32Array;
  /** Ground (terrain) height at each node, m. */
  readonly ground: Float32Array;
  /** Snow on the shovel, m³. */
  carried = 0;
  /** Steepest rise between neighbouring nodes disturbed snow holds. */
  readonly reposeSlope: number;

  private initial: Float32Array;
  private dirty: DirtyRect | null = null;
  // Scratch for shovelStep, reused to avoid garbage at 120 Hz.
  private readonly hitNodes: number[] = [];
  private readonly hitEdge = new Map<number, number>();

  constructor(opts: SnowFieldOptions, groundAt: (x: number, z: number) => number) {
    this.x0 = opts.x0;
    this.z0 = opts.z0;
    this.cell = opts.cell;
    this.reposeSlope = opts.reposeSlope ?? Math.tan((35 * Math.PI) / 180);
    this.nx = Math.round(opts.width / opts.cell) + 1;
    this.nz = Math.round(opts.length / opts.cell) + 1;
    this.depth = new Float32Array(this.nx * this.nz);
    this.ground = new Float32Array(this.nx * this.nz);
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) this.ground[j * this.nx + i] = groundAt(this.x0 + i * this.cell, this.z0 + j * this.cell);
    }
    this.initial = new Float32Array(this.depth.length);
  }

  get cellArea(): number {
    return this.cell * this.cell;
  }

  /** Snow volume lying on the grid plus on the shovel, m³. */
  totalVolume(): number {
    let sum = 0;
    for (let k = 0; k < this.depth.length; k++) sum += this.depth[k];
    return sum * this.cellArea + this.carried;
  }

  /**
   * Lay an even base layer that thins to nothing over `taper` metres at the grid's border, so
   * the snow surface meets the terrain at its edges.
   */
  fillBase(depth: number, taper: number): void {
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        const edge = Math.min(i, j, this.nx - 1 - i, this.nz - 1 - j) * this.cell;
        this.depth[j * this.nx + i] = depth * clamp(edge / taper, 0, 1);
      }
    }
    this.markAllDirty();
  }

  /** Add a smooth mound (raised cosine) of snow on top of what is there. */
  addMound(m: Mound): void {
    const r = Math.max(m.radiusA, m.radiusB);
    const c = Math.cos(m.angle);
    const s = Math.sin(m.angle);
    const [i0, j0] = this.nodeFloor(m.x - r, m.z - r);
    const [i1, j1] = this.nodeFloor(m.x + r, m.z + r);
    for (let j = j0; j <= j1 + 1 && j < this.nz; j++) {
      for (let i = i0; i <= i1 + 1 && i < this.nx; i++) {
        const dx = this.x0 + i * this.cell - m.x;
        const dz = this.z0 + j * this.cell - m.z;
        const u = (dx * c + dz * s) / m.radiusA;
        const v = (-dx * s + dz * c) / m.radiusB;
        const d = Math.hypot(u, v);
        if (d < 1) this.depth[j * this.nx + i] += m.height * 0.5 * (1 + Math.cos(Math.PI * d));
      }
    }
    this.markAllDirty();
  }

  /** Remember the current snow as the starting layout for `reset()`. */
  snapshot(): void {
    this.initial = this.depth.slice();
  }

  /** Put the snow back as it was at `snapshot()` and empty the shovel. */
  reset(): void {
    this.depth.set(this.initial);
    this.carried = 0;
    this.markAllDirty();
  }

  /** Snow depth at world (x, z), bilinear; zero off the grid. */
  depthAt(x: number, z: number): number {
    const fx = (x - this.x0) / this.cell;
    const fz = (z - this.z0) / this.cell;
    if (fx < 0 || fz < 0 || fx > this.nx - 1 || fz > this.nz - 1) return 0;
    const i = Math.min(Math.floor(fx), this.nx - 2);
    const j = Math.min(Math.floor(fz), this.nz - 2);
    const tx = fx - i;
    const tz = fz - j;
    const n = this.nx;
    const d = this.depth;
    const a = d[j * n + i] + (d[j * n + i + 1] - d[j * n + i]) * tx;
    const b = d[(j + 1) * n + i] + (d[(j + 1) * n + i + 1] - d[(j + 1) * n + i]) * tx;
    return a + (b - a) * tz;
  }

  /** Slope of the snow depth at (x, z): d(depth)/dx and d(depth)/dz. */
  depthGradientAt(x: number, z: number): { dx: number; dz: number } {
    const e = this.cell;
    return {
      dx: (this.depthAt(x + e, z) - this.depthAt(x - e, z)) / (2 * e),
      dz: (this.depthAt(x, z + e) - this.depthAt(x, z - e)) / (2 * e),
    };
  }

  /**
   * One physics step of the shovel. `capacity` is the most snow the shovel can carry, m³;
   * the excess spills off both ends.
   */
  shovelStep(edge: ShovelEdge, capacity: number): ShovelResult {
    const area = this.cellArea;
    const nodes = this.hitNodes;
    const edgeAt = this.hitEdge;
    nodes.length = 0;
    edgeAt.clear();

    // Nodes under the edge, sampled at a quarter cell so none is skipped.
    const len = Math.hypot(edge.bx - edge.ax, edge.bz - edge.az);
    const samples = Math.max(2, Math.ceil(len / (this.cell * 0.25)) + 1);
    for (let s = 0; s < samples; s++) {
      const t = s / (samples - 1);
      const x = edge.ax + (edge.bx - edge.ax) * t;
      const z = edge.az + (edge.bz - edge.az) * t;
      const i = Math.round((x - this.x0) / this.cell);
      const j = Math.round((z - this.z0) / this.cell);
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
      const k = j * this.nx + i;
      const y = edge.ay + (edge.by - edge.ay) * t;
      const prev = edgeAt.get(k);
      if (prev === undefined) {
        nodes.push(k);
        edgeAt.set(k, y);
      } else if (y < prev) {
        edgeAt.set(k, y);
      }
    }

    // 1. Scrape: snow above the edge goes onto the shovel.
    let scraped = 0;
    for (const k of nodes) {
      const over = this.ground[k] + this.depth[k] - edgeAt.get(k)!;
      if (over <= 0) continue;
      const cut = Math.min(this.depth[k], over);
      this.depth[k] -= cut;
      scraped += cut * area;
      this.touch(k);
    }
    this.carried += scraped;

    // 2. Fill: carried snow drops into nodes below the edge, deepest gap first.
    if (this.carried > 0) {
      nodes.sort((a, b) => this.ground[a] + this.depth[a] - edgeAt.get(a)! - (this.ground[b] + this.depth[b] - edgeAt.get(b)!));
      for (const k of nodes) {
        if (this.carried <= 0) break;
        const gap = edgeAt.get(k)! - this.ground[k] - this.depth[k];
        if (gap <= 0) break;
        const fill = Math.min(gap, this.carried / area);
        this.depth[k] += fill;
        this.carried -= fill * area;
        this.touch(k);
      }
      if (this.carried < 1e-9) this.carried = 0;
    }

    // 3. Spill: over capacity, the excess rolls off both ends into a short windrow.
    let spilled = 0;
    if (this.carried > capacity) {
      spilled = this.carried - capacity;
      this.carried = capacity;
      const ux = (edge.bx - edge.ax) / (len || 1);
      const uz = (edge.bz - edge.az) / (len || 1);
      const reach = SPILL_REACH;
      const share = spilled / (2 * reach.length);
      for (const [px, pz, dir] of [
        [edge.ax, edge.az, -1],
        [edge.bx, edge.bz, 1],
      ] as const) {
        for (const r of reach) this.deposit(px + ux * dir * r, pz + uz * dir * r, share);
      }
    }

    // 4. Slump: snow beside the shovel's path settles to its angle of repose, so the shovel
    // leaves banks, not walls. Only along the blade: the face holds back the snow ahead of it.
    const alongX = Math.abs(edge.bx - edge.ax) >= Math.abs(edge.bz - edge.az);
    for (const k of nodes) this.slumpAround(k, alongX ? "x" : "z");

    return { carried: this.carried, scraped, spilled };
  }


  /**
   * Move snow from a node to any of its four neighbours that sit lower by more than the angle of
   * repose allows, half the excess at a time (repeated steps converge). Volume is conserved.
   */
  private slumpAround(k: number, axis: "x" | "z" | "both" = "both"): void {
    const n = this.nx;
    const i = k % n;
    const maxDiff = this.reposeSlope * this.cell;
    const xs = axis === "z" ? [] : [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1];
    const zs = axis === "x" ? [] : [k - n, k + n];
    const neighbours = [...xs, ...zs];
    for (const m of neighbours) {
      if (m < 0 || m >= this.depth.length) continue;
      const hk = this.ground[k] + this.depth[k];
      const hm = this.ground[m] + this.depth[m];
      const [hi, lo, diff] = hk > hm ? [k, m, hk - hm] : [m, k, hm - hk];
      if (diff <= maxDiff) continue;
      const move = Math.min((diff - maxDiff) / 2, this.depth[hi]);
      if (move <= 0) continue;
      this.depth[hi] -= move;
      this.depth[lo] += move;
      this.touch(hi);
      this.touch(lo);
    }
  }

  /**
   * Fraction of the scored area that is smooth. The area is split into `smoothCell` squares; a
   * square is smooth when its mean snow surface is within `tolerance` of the mean of the squares
   * within `radius` squares of it. The terrain under the run is smooth by construction, so only
   * the snow depth is compared.
   */
  smoothFraction(area: { x0: number; z0: number; x1: number; z1: number }, smoothCell: number, radius: number, tolerance: number): number {
    const w = Math.max(1, Math.floor((area.x1 - area.x0) / smoothCell));
    const h = Math.max(1, Math.floor((area.z1 - area.z0) / smoothCell));
    const per = Math.max(1, Math.round(smoothCell / this.cell));
    const mean = new Float64Array(w * h);
    for (let b = 0; b < h; b++) {
      for (let a = 0; a < w; a++) {
        const [i0, j0] = this.nodeFloor(area.x0 + a * smoothCell, area.z0 + b * smoothCell);
        let sum = 0;
        let count = 0;
        for (let j = j0; j < j0 + per; j++) {
          for (let i = i0; i < i0 + per; i++) {
            if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
            sum += this.depth[j * this.nx + i];
            count++;
          }
        }
        mean[b * w + a] = count ? sum / count : 0;
      }
    }
    // Summed-area table for the neighbourhood means.
    const sat = new Float64Array((w + 1) * (h + 1));
    for (let b = 0; b < h; b++) {
      let row = 0;
      for (let a = 0; a < w; a++) {
        row += mean[b * w + a];
        sat[(b + 1) * (w + 1) + a + 1] = sat[b * (w + 1) + a + 1] + row;
      }
    }
    let smooth = 0;
    for (let b = 0; b < h; b++) {
      const b0 = Math.max(0, b - radius);
      const b1 = Math.min(h, b + radius + 1);
      for (let a = 0; a < w; a++) {
        const a0 = Math.max(0, a - radius);
        const a1 = Math.min(w, a + radius + 1);
        const sum = sat[b1 * (w + 1) + a1] - sat[b0 * (w + 1) + a1] - sat[b1 * (w + 1) + a0] + sat[b0 * (w + 1) + a0];
        const around = sum / ((a1 - a0) * (b1 - b0));
        if (Math.abs(mean[b * w + a] - around) <= tolerance) smooth++;
      }
    }
    return smooth / (w * h);
  }

  /** Region changed since the last call, or null. */
  takeDirty(): DirtyRect | null {
    const d = this.dirty;
    this.dirty = null;
    return d;
  }

  markAllDirty(): void {
    this.dirty = { i0: 0, j0: 0, i1: this.nx - 1, j1: this.nz - 1 };
  }

  private deposit(x: number, z: number, volume: number): void {
    // Clamp onto the grid so no snow is lost off its edge.
    const i = clamp(Math.round((x - this.x0) / this.cell), 0, this.nx - 1);
    const j = clamp(Math.round((z - this.z0) / this.cell), 0, this.nz - 1);
    const k = j * this.nx + i;
    this.depth[k] += volume / this.cellArea;
    this.touch(k);
    this.slumpAround(k);
  }

  private nodeFloor(x: number, z: number): [number, number] {
    return [Math.max(0, Math.floor((x - this.x0) / this.cell)), Math.max(0, Math.floor((z - this.z0) / this.cell))];
  }

  private touch(k: number): void {
    const i = k % this.nx;
    const j = (k - i) / this.nx;
    const d = this.dirty;
    if (!d) {
      this.dirty = { i0: i, j0: j, i1: i, j1: j };
      return;
    }
    if (i < d.i0) d.i0 = i;
    if (i > d.i1) d.i1 = i;
    if (j < d.j0) d.j0 = j;
    if (j > d.j1) d.j1 = j;
  }
}

export interface MoundLayout {
  seed: number;
  /** Steepest flank allowed (rise over run); radii grow to respect it. */
  maxSlope: number;
  small: { count: number; height: readonly [number, number]; radius: readonly [number, number] };
  big: { count: number; height: readonly [number, number]; radius: readonly [number, number] };
}

/**
 * Scatter small and big mounds over an area from a fixed seed. Mounds keep a gap between them
 * so each one reads as its own pile; big ones are placed first.
 */
export function scatterMounds(area: { x0: number; z0: number; x1: number; z1: number }, layout: MoundLayout): Mound[] {
  const rng = createRng(layout.seed);
  const out: Mound[] = [];
  const range = (r: readonly [number, number]) => r[0] + rng() * (r[1] - r[0]);
  for (const kind of [layout.big, layout.small]) {
    let placed = 0;
    for (let attempt = 0; attempt < kind.count * 200 && placed < kind.count; attempt++) {
      const height = range(kind.height);
      // A raised cosine of radius R is steepest at R/2, with slope π·h / (2R).
      const radius = Math.max(range(kind.radius), (Math.PI * height) / (2 * layout.maxSlope));
      const reach = radius * 1.25;
      const x = area.x0 + reach + rng() * (area.x1 - area.x0 - 2 * reach);
      const z = area.z0 + reach + rng() * (area.z1 - area.z0 - 2 * reach);
      if (out.some((m) => Math.hypot(m.x - x, m.z - z) < Math.max(m.radiusA, m.radiusB) + radius * 1.25 + 2)) continue;
      const aspect = 0.75 + rng() * 0.5;
      out.push({ x, z, height, radiusA: radius * Math.max(1, aspect), radiusB: radius * Math.max(1, 1 / aspect), angle: rng() * Math.PI });
      placed++;
    }
  }
  return out;
}
