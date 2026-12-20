import {
  Color3,
  DynamicTexture,
  Mesh,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeMesh,
  Texture,
  VertexData,
  type Scene,
} from "@babylonjs/core";
import { Layers } from "../config/physics";
import { createTileableValueNoise, smoothstep } from "../util/noise";
import type { TerrainData } from "./terrainData";

/** Metres covered by one repeat of the snow detail textures. */
const DETAIL_TILE_M = 6;

/** Render mesh, snow material and static physics collider for the terrain. */
export class Terrain {
  readonly mesh: Mesh;
  readonly body: PhysicsBody;
  readonly data: TerrainData;

  constructor(scene: Scene, data: TerrainData) {
    this.data = data;
    this.mesh = buildMesh(scene, data);
    this.mesh.material = createSnowMaterial(scene);
    this.mesh.receiveShadows = true;
    this.mesh.freezeWorldMatrix();
    this.mesh.isPickable = false;

    this.body = new PhysicsBody(this.mesh, PhysicsMotionType.STATIC, false, scene);
    const shape = new PhysicsShapeMesh(this.mesh, scene);
    shape.filterMembershipMask = Layers.TERRAIN;
    shape.material = { friction: 0.35, restitution: 0 };
    this.body.shape = shape;
  }
}

function buildMesh(scene: Scene, data: TerrainData): Mesh {
  const n = data.samples;
  const positions = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  const colors = new Float32Array(n * n * 4);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const idx = data.index(i, j);
      const x = -data.half + i * data.cell;
      const z = -data.half + j * data.cell;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = data.heights[idx];
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = x / DETAIL_TILE_M;
      uvs[idx * 2 + 1] = z / DETAIL_TILE_M;

      // Albedo tint: groomed snow is a touch greyer than fresh powder; steep faces show rock.
      const slope = data.slopeDegAt(x, z);
      // Snow sloughs off faces past its angle of repose; there the rock is dark and bare.
      const rock = smoothstep(data.rockSlopeDeg - 3, data.rockSlopeDeg + 3, slope);
      const groomed = data.trailMask[idx];
      const snow = 1 - 0.05 * groomed;
      colors[idx * 4] = snow * (1 - rock) + 0.2 * rock;
      colors[idx * 4 + 1] = snow * (1 - rock) + 0.19 * rock;
      colors[idx * 4 + 2] = snow * (1 - rock) + 0.18 * rock;
      colors[idx * 4 + 3] = 1;
    }
  }

  // Each cell splits on the (i+1, j)–(i, j+1) diagonal, matching TerrainData.heightAt.
  const indices = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[k++] = b;
      indices[k++] = d;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = a;
    }
  }

  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, indices, normals);

  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.colors = colors;

  const mesh = new Mesh("terrain", scene);
  vd.applyToMesh(mesh, false);
  return mesh;
}

/**
 * Physically based snow. Snow is bright (albedo ≈ 0.9), non-metallic and fairly rough, with
 * fine wind-packed relief that catches low sun. The relief is a generated normal map; swap in
 * scanned textures under public/assets/textures when available.
 */
function createSnowMaterial(scene: Scene): PBRMaterial {
  const mat = new PBRMaterial("snow", scene);
  mat.albedoColor = new Color3(0.9, 0.92, 0.95);
  mat.metallic = 0;
  mat.roughness = 0.62;
  mat.environmentIntensity = 0.9;
  mat.bumpTexture = createSnowNormalMap(scene);
  mat.bumpTexture.level = 0.45;
  mat.useHorizonOcclusion = true;
  mat.specularIntensity = 1;
  return mat;
}

function createSnowNormalMap(scene: Scene): Texture {
  const size = 512;
  const fine = createTileableValueNoise(7, 64);
  const medium = createTileableValueNoise(11, 16);
  const coarse = createTileableValueNoise(13, 4);

  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      height[y * size + x] =
        0.55 * coarse(u * 4, v * 4) + 0.3 * medium(u * 16, v * 16) + 0.15 * fine(u * 64, v * 64);
    }
  }

  const tex = new DynamicTexture("snow-normal", { width: size, height: size }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  const img = ctx.createImageData(size, size);
  const strength = 6;
  const h = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * size + x) * 4;
      img.data[o] = ((-dx / len) * 0.5 + 0.5) * 255;
      img.data[o + 1] = ((-dy / len) * 0.5 + 0.5) * 255;
      img.data[o + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  tex.update(false);
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.anisotropicFilteringLevel = 8;
  return tex;
}
