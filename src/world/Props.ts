import {
  Color3,
  Matrix,
  MeshBuilder,
  PBRMaterial,
  PhysicsAggregate,
  PhysicsShapeType,
  Vector3,
  type Mesh,
  type Scene,
} from "@babylonjs/core";
import { Layers } from "../config/physics";
import type { TerrainData } from "./terrainData";

/**
 * Man-made objects that give the mountain scale: orange trail-edge poles and the groomer
 * garage at the base area.
 */
export class Props {
  readonly casters: Mesh[] = [];

  constructor(scene: Scene, terrain: TerrainData) {
    this.casters.push(createTrailPoles(scene, terrain));
    this.casters.push(createGarage(scene, terrain));
  }
}

function createTrailPoles(scene: Scene, terrain: TerrainData): Mesh {
  const pole = MeshBuilder.CreateCylinder("trail-pole", { height: 2.2, diameter: 0.045, tessellation: 6 }, scene);
  const mat = new PBRMaterial("pole", scene);
  mat.albedoColor = new Color3(0.95, 0.32, 0.04);
  mat.metallic = 0;
  mat.roughness = 0.45;
  pole.material = mat;

  const spacing = 30;
  const matrices: number[] = [];
  const m = new Matrix();
  for (const trail of terrain.trails) {
    let carry = 0;
    for (let s = 0; s < trail.points.length - 1; s++) {
      const a = trail.points[s];
      const b = trail.points[s + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = -(b.z - a.z) / len;
      const nz = (b.x - a.x) / len;
      for (let d = carry; d < len; d += spacing) {
        const t = d / len;
        const cx = a.x + (b.x - a.x) * t;
        const cz = a.z + (b.z - a.z) * t;
        for (const side of [-1, 1]) {
          const x = cx + nx * side * (trail.width / 2 + 1.5);
          const z = cz + nz * side * (trail.width / 2 + 1.5);
          Matrix.TranslationToRef(x, terrain.heightAt(x, z) + 0.9, z, m);
          matrices.push(...m.asArray());
        }
        carry = d + spacing - len;
      }
    }
  }
  pole.thinInstanceSetBuffer("matrix", new Float32Array(matrices), 16, true);
  pole.isPickable = false;
  return pole;
}

/** A plain steel-clad maintenance shed beside the spawn point. */
function createGarage(scene: Scene, terrain: TerrainData): Mesh {
  const width = 24;
  const depth = 14;
  const height = 7.5;
  const x = terrain.base.x - 45;
  const z = terrain.base.z - 20;
  const y = terrain.heightAt(x, z);

  const shed = MeshBuilder.CreateBox("garage", { width, depth, height }, scene);
  shed.position = new Vector3(x, y + height / 2 - 0.2, z);
  const wall = new PBRMaterial("garage-wall", scene);
  wall.albedoColor = new Color3(0.42, 0.24, 0.16);
  wall.metallic = 0.6;
  wall.roughness = 0.5;
  shed.material = wall;

  const roof = MeshBuilder.CreateBox("garage-roof", { width: width + 1, depth: depth + 1.5, height: 0.6 }, scene);
  roof.position = new Vector3(0, height / 2 + 0.2, 0);
  roof.parent = shed;
  const snow = new PBRMaterial("roof-snow", scene);
  snow.albedoColor = new Color3(0.9, 0.92, 0.95);
  snow.metallic = 0;
  snow.roughness = 0.7;
  roof.material = snow;

  shed.receiveShadows = true;
  const agg = new PhysicsAggregate(shed, PhysicsShapeType.BOX, { mass: 0, friction: 0.5 }, scene);
  agg.shape.filterMembershipMask = Layers.OBSTACLE;
  return shed;
}

