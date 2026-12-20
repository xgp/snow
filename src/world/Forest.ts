import {
  Color3,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PhysicsBody,
  PhysicsMotionType,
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
import type { TerrainData } from "./terrainData";

/**
 * Snow-loaded conifers placed off-trail, with trunk colliders so the cat stops when it hits one.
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
    container.filterMembershipMask = Layers.OBSTACLE;
    body.shape = container;
  }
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
