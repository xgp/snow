import { Mesh, VertexBuffer, VertexData, type Material, type Scene } from "@babylonjs/core";
import { SNOW } from "../config/game";
import { SnowField, scatterMounds, type Mound } from "./snowField";
import type { PlayRun, TerrainData } from "./terrainData";

/** Node rows per render chunk along the run. Only chunks the shovel touched are rebuilt. */
const CHUNK_ROWS = 32;
/** Metres covered by one repeat of the snow detail texture; matches the terrain. */
const DETAIL_TILE_M = 6;
/** Lift the visible surface a hair off the terrain where the snow thins to nothing. */
const RENDER_LIFT = 0.02;
/** Smoothness is recomputed this often, s. */
const SCORE_INTERVAL = 0.25;

/**
 * The loose snow on the play run: the depth grid (`SnowField`), its mounds, the mesh that
 * shows it and the smoothness score.
 */
export class SnowSurface {
  readonly field: SnowField;
  readonly chunks: Mesh[] = [];
  /** The starting mounds. */
  readonly mounds: readonly Mound[];
  /** The scored area: the run itself, without the margins under the tree wall. */
  readonly scoredArea: { x0: number; z0: number; x1: number; z1: number };
  private smooth = 1;
  private sinceScore = 0;
  private positions: Float32Array[] = [];
  private normals: Float32Array[] = [];

  constructor(scene: Scene, terrain: TerrainData, run: PlayRun, material: Material) {
    const m = SNOW.margin;
    this.field = new SnowField(
      { x0: run.x - run.halfWidth - m, z0: run.zBottom - m, width: run.width + 2 * m, length: run.length + 2 * m, cell: SNOW.cell, reposeSlope: SNOW.reposeSlope },
      (x, z) => terrain.heightAt(x, z),
    );
    this.scoredArea = { x0: run.x - run.halfWidth, z0: run.zBottom, x1: run.x + run.halfWidth, z1: run.zTop };

    this.field.fillBase(SNOW.baseDepth, m - 0.5);
    const I = SNOW.moundInset;
    const mounds = scatterMounds(
      { x0: run.x - run.halfWidth + I.side, z0: run.zBottom + I.bottom, x1: run.x + run.halfWidth - I.side, z1: run.zTop - I.top },
      { ...SNOW.mounds, maxSlope: SNOW.moundMaxSlope },
    );
    for (const mound of mounds) this.field.addMound(mound);
    this.field.snapshot();
    this.mounds = mounds;

    this.buildChunks(scene, material);
    this.field.takeDirty();
    this.score();
  }

  /** Fraction of the run that is smooth, 0..1, as of the last score. */
  get smoothFraction(): number {
    return this.smooth;
  }

  /** Back to the starting mounds. */
  reset(): void {
    this.field.reset();
    this.refresh();
    this.score();
  }

  /** Per frame: rebuild changed chunks and rescore now and then. */
  update(dt: number): void {
    this.refresh();
    this.sinceScore += dt;
    if (this.sinceScore >= SCORE_INTERVAL) this.score();
  }

  private score(): void {
    this.sinceScore = 0;
    this.smooth = this.field.smoothFraction(this.scoredArea, SNOW.smoothCell, SNOW.smoothRadius, SNOW.smoothTolerance);
  }

  private refresh(): void {
    const d = this.field.takeDirty();
    if (!d) return;
    // A changed node moves the normals of its neighbours, so widen by one row.
    const c0 = Math.max(0, Math.floor((d.j0 - 1) / CHUNK_ROWS));
    const c1 = Math.min(this.chunks.length - 1, Math.floor((d.j1 + 1) / CHUNK_ROWS));
    for (let c = c0; c <= c1; c++) this.writeChunk(c, true);
  }

  private buildChunks(scene: Scene, material: Material): void {
    const f = this.field;
    const count = Math.ceil((f.nz - 1) / CHUNK_ROWS);
    for (let c = 0; c < count; c++) {
      const j0 = c * CHUNK_ROWS;
      const j1 = Math.min(f.nz - 1, j0 + CHUNK_ROWS);
      const rows = j1 - j0 + 1;
      const n = f.nx * rows;
      const uvs = new Float32Array(n * 2);
      const indices = new Uint32Array((f.nx - 1) * (rows - 1) * 6);
      let k = 0;
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < f.nx; i++) {
          const v = r * f.nx + i;
          uvs[v * 2] = (f.x0 + i * f.cell) / DETAIL_TILE_M;
          uvs[v * 2 + 1] = (f.z0 + (j0 + r) * f.cell) / DETAIL_TILE_M;
          if (r < rows - 1 && i < f.nx - 1) {
            const a = v;
            const b = v + 1;
            const cc = v + f.nx;
            const dd = cc + 1;
            indices[k++] = b;
            indices[k++] = dd;
            indices[k++] = cc;
            indices[k++] = b;
            indices[k++] = cc;
            indices[k++] = a;
          }
        }
      }
      this.positions.push(new Float32Array(n * 3));
      this.normals.push(new Float32Array(n * 3));
      const mesh = new Mesh(`snow-${c}`, scene);
      this.chunks.push(mesh);
      this.writeChunk(c, false);
      const vd = new VertexData();
      vd.positions = this.positions[c];
      vd.normals = this.normals[c];
      vd.uvs = uvs;
      vd.indices = indices;
      vd.applyToMesh(mesh, true);
      mesh.material = material;
      mesh.receiveShadows = true;
      mesh.isPickable = false;
      mesh.freezeWorldMatrix();
    }
  }

  /** Fill a chunk's positions and normals from the depth grid, and upload them if asked. */
  private writeChunk(c: number, upload: boolean): void {
    const f = this.field;
    const j0 = c * CHUNK_ROWS;
    const j1 = Math.min(f.nz - 1, j0 + CHUNK_ROWS);
    const pos = this.positions[c];
    const nor = this.normals[c];
    const h = (i: number, j: number) => {
      const ii = Math.min(Math.max(i, 0), f.nx - 1);
      const jj = Math.min(Math.max(j, 0), f.nz - 1);
      const k = jj * f.nx + ii;
      return f.ground[k] + f.depth[k];
    };
    const e = 2 * f.cell;
    for (let j = j0; j <= j1; j++) {
      for (let i = 0; i < f.nx; i++) {
        const v = (j - j0) * f.nx + i;
        pos[v * 3] = f.x0 + i * f.cell;
        pos[v * 3 + 1] = h(i, j) + RENDER_LIFT;
        pos[v * 3 + 2] = f.z0 + j * f.cell;
        const dx = (h(i + 1, j) - h(i - 1, j)) / e;
        const dz = (h(i, j + 1) - h(i, j - 1)) / e;
        const len = Math.hypot(dx, 1, dz);
        nor[v * 3] = -dx / len;
        nor[v * 3 + 1] = 1 / len;
        nor[v * 3 + 2] = -dz / len;
      }
    }
    if (upload) {
      const mesh = this.chunks[c];
      mesh.updateVerticesData(VertexBuffer.PositionKind, pos, false, false);
      mesh.updateVerticesData(VertexBuffer.NormalKind, nor, false, false);
      mesh.refreshBoundingInfo();
    }
  }
}
