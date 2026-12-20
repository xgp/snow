import {
  Color3,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  SpotLight,
  TransformNode,
  Vector3,
  type Scene,
} from "@babylonjs/core";
import { SNOWCAT } from "../config/snowcat";

/**
 * Visual model of the groomer, built from primitives so the project runs with no art assets.
 *
 * Everything hangs off `root`, which the physics body drives. Parts that animate (blade,
 * tiller drum, track belts) are exposed so a glTF model can replace the procedural meshes
 * later: load it under `root`, then point these fields at its nodes.
 */
export class SnowCatModel {
  readonly root: TransformNode;
  readonly blade: TransformNode;
  readonly tillerDrum: Mesh;
  readonly headlights: SpotLight[] = [];
  readonly meshes: Mesh[] = [];

  private readonly bladeRestY = 0.75;

  constructor(scene: Scene, root: TransformNode) {
    this.root = root;
    const paint = pbr(scene, "cat-paint", new Color3(0.62, 0.04, 0.03), 0.35, 0.35);
    paint.clearCoat.isEnabled = true;
    paint.clearCoat.intensity = 0.8;
    paint.clearCoat.roughness = 0.08;
    const rubber = pbr(scene, "cat-rubber", new Color3(0.035, 0.035, 0.035), 0, 0.85);
    const steel = pbr(scene, "cat-steel", new Color3(0.55, 0.56, 0.58), 0.9, 0.35);
    const darkSteel = pbr(scene, "cat-dark-steel", new Color3(0.12, 0.12, 0.13), 0.7, 0.5);
    const dash = pbr(scene, "cat-dash", new Color3(0.05, 0.05, 0.055), 0, 0.7);
    const glass = pbr(scene, "cat-glass", new Color3(0.08, 0.1, 0.12), 0, 0.03);
    glass.alpha = 0.12;
    glass.backFaceCulling = false;

    const T = SNOWCAT.tracks;

    // Tracks: belt body with round ends at the drive sprocket and idler.
    for (const side of [-1, 1]) {
      const x = (side * T.gauge) / 2;
      const belt = box(scene, `track-${side}`, T.width, 0.7, T.contactLength, rubber, root, new Vector3(x, 0.38, 0));
      this.meshes.push(belt);
      for (const end of [-1, 1]) {
        const roller = MeshBuilder.CreateCylinder(`track-end-${side}-${end}`, { height: T.width, diameter: 0.74, tessellation: 20 }, scene);
        roller.rotation.z = Math.PI / 2;
        roller.position = new Vector3(x, 0.4, (end * T.contactLength) / 2);
        roller.parent = root;
        roller.material = rubber;
        this.meshes.push(roller);
      }
      // Grouser bars on top of the belt give scale and catch light.
      for (let g = 0; g < 14; g++) {
        const bar = box(scene, `grouser-${side}-${g}`, T.width, 0.05, 0.08, steel, root, new Vector3(x, 0.76, -T.contactLength / 2 + 0.15 + g * 0.29));
        this.meshes.push(bar);
      }
    }

    // Chassis and engine hood.
    this.meshes.push(box(scene, "chassis", 1.6, 0.9, 5.0, paint, root, new Vector3(0, 1.05, 0)));
    this.meshes.push(box(scene, "hood", 2.0, 0.45, 1.4, paint, root, new Vector3(0, 1.55, 1.95)));
    this.meshes.push(box(scene, "rear-deck", 2.4, 0.4, 1.4, paint, root, new Vector3(0, 1.5, -1.55)));

    // Cab: posts, roof and glass, plus the interior the driver sees.
    const cab = { x0: -1.15, x1: 1.15, z0: -0.75, z1: 1.2, y0: 1.5, y1: 3.0 };
    const postW = 0.09;
    for (const [px, pz] of [
      [cab.x0, cab.z0],
      [cab.x1, cab.z0],
      [cab.x0, cab.z1],
      [cab.x1, cab.z1],
    ]) {
      const post = box(scene, "cab-post", postW, cab.y1 - cab.y0, postW, paint, root, new Vector3(px, (cab.y0 + cab.y1) / 2, pz));
      this.meshes.push(post);
    }
    const roof = box(scene, "cab-roof", 2.45, 0.14, 2.15, paint, root, new Vector3(0, cab.y1 + 0.07, (cab.z0 + cab.z1) / 2));
    this.meshes.push(roof);
    const headliner = box(scene, "headliner", 2.2, 0.02, 1.9, dash, root, new Vector3(0, cab.y1 - 0.01, (cab.z0 + cab.z1) / 2));
    this.meshes.push(headliner);

    const glassPanes: [string, number, number, number, Vector3][] = [
      ["glass-front", cab.x1 - cab.x0, cab.y1 - cab.y0 - 0.35, 0.01, new Vector3(0, (cab.y0 + cab.y1) / 2 + 0.17, cab.z1)],
      ["glass-rear", cab.x1 - cab.x0, cab.y1 - cab.y0 - 0.35, 0.01, new Vector3(0, (cab.y0 + cab.y1) / 2 + 0.17, cab.z0)],
      ["glass-left", 0.01, cab.y1 - cab.y0 - 0.35, cab.z1 - cab.z0, new Vector3(cab.x0, (cab.y0 + cab.y1) / 2 + 0.17, (cab.z0 + cab.z1) / 2)],
      ["glass-right", 0.01, cab.y1 - cab.y0 - 0.35, cab.z1 - cab.z0, new Vector3(cab.x1, (cab.y0 + cab.y1) / 2 + 0.17, (cab.z0 + cab.z1) / 2)],
    ];
    for (const [name, w, h, d, p] of glassPanes) {
      const pane = box(scene, name, w, h, d, glass, root, p);
      this.meshes.push(pane);
    }
    // Lower cab walls below the glass.
    for (const side of [-1, 1]) {
      const wall = box(scene, "cab-wall", 0.04, 0.35, cab.z1 - cab.z0, paint, root, new Vector3(side * 1.15, cab.y0 + 0.17, (cab.z0 + cab.z1) / 2));
      this.meshes.push(wall);
    }

    const dashboard = box(scene, "dashboard", 2.1, 0.32, 0.45, dash, root, new Vector3(0, 1.95, 0.98));
    dashboard.rotation.x = -0.25;
    this.meshes.push(dashboard);
    const floor = box(scene, "cab-floor", 2.2, 0.05, 1.9, dash, root, new Vector3(0, cab.y0 + 0.02, (cab.z0 + cab.z1) / 2));
    this.meshes.push(floor);

    // Joystick and armrest at the driver's right hand.
    const armrest = box(scene, "armrest", 0.18, 0.12, 0.55, dash, root, new Vector3(0.42, 2.02, 0.35));
    const stick = MeshBuilder.CreateCylinder("joystick", { height: 0.18, diameter: 0.04 }, scene);
    stick.position = new Vector3(0.42, 2.16, 0.5);
    stick.parent = root;
    stick.material = darkSteel;
    this.meshes.push(armrest, stick);

    // Roof light bar and headlights.
    const lightBar = box(scene, "light-bar", 1.9, 0.12, 0.15, darkSteel, root, new Vector3(0, cab.y1 + 0.2, cab.z1 - 0.05));
    this.meshes.push(lightBar);
    for (const side of [-1, 1]) {
      const spot = new SpotLight(
        `headlight-${side}`,
        new Vector3(side * 0.7, cab.y1 + 0.2, cab.z1 + 0.05),
        new Vector3(side * 0.08, -0.22, 1).normalize(),
        Math.PI / 3,
        8,
        scene,
      );
      spot.parent = root;
      spot.intensity = 80;
      spot.range = 120;
      spot.diffuse = new Color3(1, 0.97, 0.9);
      spot.setEnabled(false);
      this.headlights.push(spot);
    }

    // Front blade on a pivot so it can be raised and lowered.
    this.blade = new TransformNode("blade-pivot", scene);
    this.blade.parent = root;
    this.blade.position = new Vector3(0, this.bladeRestY, 3.35);
    const bladeFace = box(scene, "blade", 5.4, 1.15, 0.12, steel, this.blade, new Vector3(0, 0, 0.1));
    bladeFace.rotation.x = -0.18;
    const bladeEdge = box(scene, "blade-edge", 5.4, 0.08, 0.2, darkSteel, this.blade, new Vector3(0, -0.56, 0.18));
    for (const side of [-1, 1]) {
      const arm = box(scene, "blade-arm", 0.15, 0.15, 1.1, darkSteel, this.blade, new Vector3(side * 0.9, 0.15, -0.5));
      this.meshes.push(arm);
    }
    this.meshes.push(bladeFace, bladeEdge);

    // Rear tiller: rotating drum under a hood, with the rubber finisher that leaves corduroy.
    const tillerHood = box(scene, "tiller-hood", 4.6, 0.45, 1.0, paint, root, new Vector3(0, 0.75, -3.05));
    this.tillerDrum = MeshBuilder.CreateCylinder("tiller-drum", { height: 4.4, diameter: 0.62, tessellation: 16 }, scene);
    this.tillerDrum.rotation.z = Math.PI / 2;
    this.tillerDrum.position = new Vector3(0, 0.33, -3.05);
    this.tillerDrum.parent = root;
    this.tillerDrum.material = darkSteel;
    const finisher = box(scene, "finisher", 4.6, 0.04, 1.2, rubber, root, new Vector3(0, 0.1, -4.0));
    finisher.rotation.x = 0.12;
    this.meshes.push(tillerHood, this.tillerDrum, finisher);
  }

  /** Blade height above its lowest position, m. */
  setBladeLift(lift: number): void {
    this.blade.position.y = this.bladeRestY + lift;
  }

  spinTiller(radians: number): void {
    this.tillerDrum.rotation.x += radians;
  }

  setHeadlights(on: boolean): void {
    this.headlights.forEach((l) => l.setEnabled(on));
  }
}

function pbr(scene: Scene, name: string, albedo: Color3, metallic: number, roughness: number): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = albedo;
  m.metallic = metallic;
  m.roughness = roughness;
  return m;
}

function box(
  scene: Scene,
  name: string,
  width: number,
  height: number,
  depth: number,
  material: PBRMaterial,
  parent: TransformNode,
  position: Vector3,
): Mesh {
  const b = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
  b.material = material;
  b.parent = parent;
  b.position = position;
  return b;
}
