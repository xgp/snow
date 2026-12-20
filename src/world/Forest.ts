import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
  PhysicsShapeBox,
  PhysicsShapeContainer,
  PhysicsShapeCylinder,
  Quaternion,
  TransformNode,
  Vector3,
  VertexBuffer,
  type Scene,
} from "@babylonjs/core";
import { Layers } from "../config/physics";
import { WORLD } from "../config/world";
import { createRng, createSimplex2D, smoothstep } from "../util/noise";
import type { PlayRun, TerrainData } from "./terrainData";

/** Distances of the two staggered rows of wall trees from the play run's edge, m. */
const WALL_ROWS = [3.5, 7] as const;
const WALL_SPACING = 3.2;
/** The fence collider runs this far outside the run's edge, m. */
const FENCE_OFFSET = 1.5;
const FENCE_HEIGHT = 3.5;
const FENCE_SEGMENT = 8;

/**
 * Snow-loaded conifers placed off-trail, with trunk colliders so the cat stops when it hits one.
 * The play run is closed in by a wall of trees down both sides and across the top and bottom,
 * with a continuous fence collider just inside it so the cat cannot squeeze between trunks.
 *
 * The tree mesh is a procedural stand-in. Drop a real model at public/assets/models/conifer.glb
 * and swap `buildConifer` for a loader to raise fidelity; placement and colliders stay the same.
 */
export class Forest {
  readonly mesh: Mesh;
  readonly count: number;

  constructor(scene: Scene, terrain: TerrainData, targetCount: number) {
    this.mesh = buildConifer(scene);
    const placements = placeTrees(terrain, targetCount);
    if (terrain.playRun) placements.push(...wallTrees(terrain, terrain.playRun));
    this.count = placements.length;

    const matrices = new Float32Array(placements.length * 16);
    const m = new Matrix();
    const q = new Quaternion();
    placements.forEach((p, idx) => {
      Quaternion.RotationYawPitchRollToRef(p.yaw, p.lean, 0, q);
      Matrix.ComposeToRef(new Vector3(p.scale, p.scale * p.stretch, p.scale), q, new Vector3(p.x, p.y - 0.3, p.z), m);
      m.copyToArray(matrices, idx * 16);
    });
    this.mesh.thinInstanceSetBuffer("matrix", matrices, 16, true);
    this.mesh.isPickable = false;

    // One static body holding a trunk collider per tree. All trunks share one collider.
    // The body sits on its own node: a body on a thin-instanced mesh would get one body per instance.
    const colliderNode = new TransformNode("forest-colliders", scene);
    const body = new PhysicsBody(colliderNode, PhysicsMotionType.STATIC, false, scene);
    const container = new PhysicsShapeContainer(scene);
    const trunk = new PhysicsShapeCylinder(new Vector3(0, 0, 0), new Vector3(0, 5, 0), 0.35, scene);
    trunk.filterMembershipMask = Layers.OBSTACLE;
    trunk.material = { friction: 0.6, restitution: 0.05 };
    for (const p of placements) {
      container.addChild(trunk, new Vector3(p.x, p.y - 0.5, p.z), Quaternion.Identity(), new Vector3(p.scale, p.scale, p.scale));
    }
    if (terrain.playRun) addFence(scene, terrain, terrain.playRun, container);
    container.filterMembershipMask = Layers.OBSTACLE;
    body.shape = container;
  }
}

/** Two staggered rows of trees down each side of the play run and across its top and bottom. */
function wallTrees(terrain: TerrainData, run: PlayRun): TreePlacement[] {
  const rng = createRng(WORLD.seed ^ 0x3a11);
  const out: TreePlacement[] = [];
  const place = (x: number, z: number) => {
    const scale = 0.75 + rng() * 0.4;
    out.push({ x, y: terrain.heightAt(x, z), z, scale, stretch: 0.9 + rng() * 0.3, yaw: rng() * Math.PI * 2, lean: (rng() - 0.5) * 0.05 });
  };
  WALL_ROWS.forEach((offset, row) => {
    const shift = row * WALL_SPACING * 0.5;
    const outer = run.halfWidth + offset;
    for (let z = run.zBottom - offset + shift; z <= run.zTop + offset; z += WALL_SPACING) {
      for (const side of [-1, 1]) place(run.x + side * outer + (rng() - 0.5) * 0.8, z + (rng() - 0.5) * 0.8);
    }
    for (let x = -outer + WALL_SPACING + shift; x < outer - 0.5; x += WALL_SPACING) {
      place(run.x + x + (rng() - 0.5) * 0.8, run.zBottom - offset - 1 + (rng() - 0.5) * 0.8);
      place(run.x + x + (rng() - 0.5) * 0.8, run.zTop + offset + 1 + (rng() - 0.5) * 0.8);
    }
  });
  return out;
}

/**
 * Invisible fence just inside the tree wall: box segments that follow the ground down both
 * sides, plus one across each end. Trunks alone leave gaps a 4 m machine might find.
 */
function addFence(scene: Scene, terrain: TerrainData, run: PlayRun, container: PhysicsShapeContainer): void {
  const add = (a: Vector3, b: Vector3, thickness: number) => {
    const dir = b.subtract(a);
    const length = dir.length();
    const shape = new PhysicsShapeBox(Vector3.Zero(), Quaternion.Identity(), new Vector3(thickness, FENCE_HEIGHT, length + 0.6), scene);
    shape.filterMembershipMask = Layers.OBSTACLE;
    shape.material = { friction: 0.4, restitution: 0.05 };
    const centre = a.add(b).scaleInPlace(0.5);
    centre.y += FENCE_HEIGHT / 2 - 0.5;
    container.addChild(shape, centre, Quaternion.FromLookDirectionLH(dir.normalize(), Vector3.Up()));
  };
  const zBottom = run.zBottom - FENCE_OFFSET - 2;
  const zTop = run.zTop + FENCE_OFFSET + 2;
  const halfX = run.halfWidth + FENCE_OFFSET;
  const at = (x: number, z: number) => new Vector3(x, terrain.heightAt(x, z), z);
  for (const side of [-1, 1]) {
    const x = run.x + side * halfX;
    for (let z = zBottom; z < zTop; z += FENCE_SEGMENT) add(at(x, z), at(x, Math.min(z + FENCE_SEGMENT, zTop)), 0.6);
  }
  for (const z of [zBottom, zTop]) add(at(run.x - halfX, z), at(run.x + halfX, z), 0.6);
}

interface TreePlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  stretch: number;
  yaw: number;
  lean: number;
}

function placeTrees(terrain: TerrainData, target: number): TreePlacement[] {
  const rng = createRng(WORLD.seed ^ 0x7eee);
  const density = createSimplex2D(WORLD.seed + 77);
  const out: TreePlacement[] = [];
  const margin = 20;
  const attempts = target * 6;

  for (let a = 0; a < attempts && out.length < target; a++) {
    const x = (rng() * 2 - 1) * (terrain.half - margin);
    const z = (rng() * 2 - 1) * (terrain.half - margin);
    if (terrain.trailMaskAt(x, z) > 0.001) continue;
    // Keep a clear strip beside each trail: check a ring a few metres out.
    if (
      terrain.trailMaskAt(x + 6, z) > 0 ||
      terrain.trailMaskAt(x - 6, z) > 0 ||
      terrain.trailMaskAt(x, z + 6) > 0 ||
      terrain.trailMaskAt(x, z - 6) > 0
    )
      continue;
    if (Math.hypot(x - terrain.base.x, z - terrain.base.z) < terrain.base.radius + 40) continue;

    const y = terrain.heightAt(x, z);
    const slope = terrain.slopeDegAt(x, z);
    if (slope > 36) continue;

    // Stands thin out toward the tree line and cluster in patches.
    const altitudeOk = 1 - smoothstep(WORLD.treeLine * 0.75, WORLD.treeLine, y);
    const patch = smoothstep(-0.35, 0.45, density(x / 260, z / 260));
    if (rng() > altitudeOk * patch) continue;

    const scale = 0.7 + rng() * 0.7 * (0.6 + 0.4 * altitudeOk);
    out.push({ x, y, z, scale, stretch: 0.9 + rng() * 0.3, yaw: rng() * Math.PI * 2, lean: (rng() - 0.5) * 0.05 });
  }
  return out;
}

/** A spruce about 14 m tall at scale 1: trunk plus jagged, snow-dusted branch tiers. */
function buildConifer(scene: Scene): Mesh {
  const rng = createRng(4242);
  const parts: Mesh[] = [];

  const trunk = MeshBuilder.CreateCylinder("trunk", { height: 4, diameterTop: 0.35, diameterBottom: 0.55, tessellation: 8 }, scene);
  trunk.position.y = 2;
  paint(trunk, () => new Color3(0.23, 0.16, 0.11));
  parts.push(trunk);

  const tiers = 7;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const radius = 3.1 * (1 - f) + 0.35;
    const height = 3.6 - f * 1.2;
    const cone = MeshBuilder.CreateCylinder(
      `tier${t}`,
      { height, diameterTop: 0, diameterBottom: radius * 2, tessellation: 11, subdivisions: 2 },
      scene,
    );
    cone.position.y = 2.2 + f * 10.5 + height / 2;
    // Ragged branch tips.
    const pos = cone.getVerticesData(VertexBuffer.PositionKind)!;
    for (let v = 0; v < pos.length; v += 3) {
      const r = Math.hypot(pos[v], pos[v + 2]);
      if (r > radius * 0.6) {
        const k = 1 + (rng() - 0.5) * 0.35;
        pos[v] *= k;
        pos[v + 2] *= k;
        pos[v + 1] -= rng() * 0.35;
      }
    }
    cone.updateVerticesData(VertexBuffer.PositionKind, pos);
    cone.createNormals(true);
    // Snow sits on upward-facing needles; undersides stay dark green.
    paint(cone, (_x, _y, _z, ny) => {
      const s = smoothstep(0.25, 0.75, ny) * (0.65 + rng() * 0.35);
      return Color3.Lerp(new Color3(0.06, 0.12, 0.07), new Color3(0.88, 0.9, 0.94), s);
    });
    parts.push(cone);
  }

  const tree = Mesh.MergeMeshes(parts, true, true)!;
  tree.name = "conifer";
  const mat = new PBRMaterial("conifer", scene);
  mat.albedoColor = Color3.White();
  mat.metallic = 0;
  mat.roughness = 0.85;
  tree.material = mat;
  return tree;
}

function paint(mesh: Mesh, color: (x: number, y: number, z: number, ny: number) => Color3): void {
  const pos = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  const nor = mesh.getVerticesData(VertexBuffer.NormalKind)!;
  const colors = new Float32Array((pos.length / 3) * 4);
  for (let v = 0, c = 0; v < pos.length; v += 3, c += 4) {
    const col = color(pos[v], pos[v + 1], pos[v + 2], nor[v + 1]);
    colors[c] = col.r;
    colors[c + 1] = col.g;
    colors[c + 2] = col.b;
    colors[c + 3] = 1;
  }
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
}
