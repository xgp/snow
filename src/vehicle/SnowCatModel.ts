import {
  Color3,
  DynamicTexture,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  SpotLight,
  TransformNode,
  Vector3,
  type Scene,
} from "@babylonjs/core";
import { SNOWCAT } from "../config/snowcat";

/** Backlight of the shovel buttons: a faint glow at rest, bright while held. */
const BUTTON_IDLE = new Color3(0.12, 0.1, 0.04);
const BUTTON_LIT = new Color3(1.2, 0.95, 0.3);

/** How far a throttle stick tilts at full travel, radians. */
const STICK_TILT = 0.38;

/**
 * Visual model of the groomer, built from primitives so the project runs with no art assets.
 *
 * Everything hangs off `root`, which the physics body drives. Parts that animate (shovel,
 * throttle sticks, shovel buttons) are exposed so a glTF model can replace the procedural
 * meshes later: load it under `root`, then point these fields at its nodes.
 *
 * The cab is what the player looks at all game: a white interior, a black seat, a windscreen
 * across the whole front, two white throttle sticks with red handles on the right and two
 * yellow shovel buttons on the left. The driver's own body is not drawn.
 */
export class SnowCatModel {
  readonly root: TransformNode;
  /** Pivot at the shovel's cutting edge, centred across its width. */
  readonly shovel: TransformNode;
  /** Pivots of the left and right throttle sticks. */
  readonly sticks: { left: TransformNode; right: TransformNode };
  readonly headlights: SpotLight[] = [];
  readonly meshes: Mesh[] = [];

  private readonly buttonUp: PBRMaterial;
  private readonly buttonDown: PBRMaterial;
  private lightsOn = false;

  constructor(scene: Scene, root: TransformNode) {
    this.root = root;
    const paint = pbr(scene, "cat-paint", new Color3(0.62, 0.04, 0.03), 0.35, 0.35);
    paint.clearCoat.isEnabled = true;
    paint.clearCoat.intensity = 0.8;
    paint.clearCoat.roughness = 0.08;
    const rubber = pbr(scene, "cat-rubber", new Color3(0.035, 0.035, 0.035), 0, 0.85);
    const steel = pbr(scene, "cat-steel", new Color3(0.55, 0.56, 0.58), 0.9, 0.35);
    const darkSteel = pbr(scene, "cat-dark-steel", new Color3(0.12, 0.12, 0.13), 0.7, 0.5);
    const interior = pbr(scene, "cab-interior", new Color3(0.86, 0.87, 0.86), 0, 0.55);
    const seatFabric = pbr(scene, "cab-seat", new Color3(0.025, 0.025, 0.028), 0, 0.9);
    const stickWhite = pbr(scene, "stick-white", new Color3(0.9, 0.9, 0.9), 0.05, 0.3);
    const handleRed = pbr(scene, "stick-handle", new Color3(0.75, 0.04, 0.03), 0, 0.4);
    const shovelYellow = pbr(scene, "shovel-yellow", new Color3(0.95, 0.68, 0.03), 0.2, 0.45);
    const glass = pbr(scene, "cat-glass", new Color3(0.08, 0.1, 0.12), 0, 0.03);
    glass.alpha = 0.1;
    glass.backFaceCulling = false;

    const T = SNOWCAT.tracks;
    const add = (m: Mesh) => (this.meshes.push(m), m);

    // Tracks: belt body with round ends at the drive sprocket and idler.
    for (const side of [-1, 1]) {
      const x = (side * T.gauge) / 2;
      add(box(scene, `track-${side}`, T.width, 0.7, T.contactLength, rubber, root, new Vector3(x, 0.38, 0)));
      for (const end of [-1, 1]) {
        const roller = MeshBuilder.CreateCylinder(`track-end-${side}-${end}`, { height: T.width, diameter: 0.74, tessellation: 20 }, scene);
        roller.rotation.z = Math.PI / 2;
        roller.position = new Vector3(x, 0.4, (end * T.contactLength) / 2);
        roller.parent = root;
        roller.material = rubber;
        add(roller);
      }
      // Grouser bars on top of the belt give scale and catch light.
      for (let g = 0; g < 14; g++) {
        add(box(scene, `grouser-${side}-${g}`, T.width, 0.05, 0.08, steel, root, new Vector3(x, 0.76, -T.contactLength / 2 + 0.15 + g * 0.29)));
      }
    }

    // Chassis, a low narrow nose (so the shovel shows over it) and the engine deck behind the cab.
    add(box(scene, "chassis", 1.6, 0.9, 5.0, paint, root, new Vector3(0, 1.05, 0)));
    add(box(scene, "nose", 1.2, 0.25, 1.3, paint, root, new Vector3(0, 1.3, 1.95)));
    add(box(scene, "rear-deck", 2.4, 0.55, 2.0, paint, root, new Vector3(0, 1.62, -1.8)));

    // Cab shell. No front posts: the windscreen runs across the whole front.
    const cab = { x0: -1.15, x1: 1.15, z0: -0.75, z1: 1.25, y0: 1.5, y1: 3.0 };
    const midZ = (cab.z0 + cab.z1) / 2;
    const depth = cab.z1 - cab.z0;
    for (const px of [cab.x0, cab.x1]) {
      add(box(scene, "cab-post-rear", 0.09, cab.y1 - cab.y0, 0.09, paint, root, new Vector3(px, (cab.y0 + cab.y1) / 2, cab.z0)));
    }
    add(box(scene, "cab-roof", 2.45, 0.14, depth + 0.2, paint, root, new Vector3(0, cab.y1 + 0.07, midZ)));
    add(box(scene, "headliner", 2.24, 0.03, depth - 0.02, interior, root, new Vector3(0, cab.y1 - 0.02, midZ)));

    const sill = 1.85; // bottom of the side and rear glass
    const screenBottom = 1.6; // the windscreen goes lower, almost to the floor line
    add(box(scene, "glass-front", cab.x1 - cab.x0, cab.y1 - screenBottom, 0.01, glass, root, new Vector3(0, (screenBottom + cab.y1) / 2, cab.z1)));
    add(box(scene, "glass-rear", cab.x1 - cab.x0, cab.y1 - sill, 0.01, glass, root, new Vector3(0, (sill + cab.y1) / 2, cab.z0)));
    for (const side of [-1, 1]) {
      add(box(scene, "glass-side", 0.01, cab.y1 - sill, depth, glass, root, new Vector3(side * cab.x1, (sill + cab.y1) / 2, midZ)));
      // Lower side walls: red outside, white inside.
      add(box(scene, "cab-wall", 0.03, sill - cab.y0, depth, paint, root, new Vector3(side * (cab.x1 + 0.02), (cab.y0 + sill) / 2, midZ)));
      add(box(scene, "cab-wall-inner", 0.03, sill - cab.y0, depth, interior, root, new Vector3(side * (cab.x1 - 0.02), (cab.y0 + sill) / 2, midZ)));
    }
    add(box(scene, "cab-rear-wall", cab.x1 - cab.x0, sill - cab.y0, 0.04, interior, root, new Vector3(0, (cab.y0 + sill) / 2, cab.z0 + 0.03)));
    add(box(scene, "cab-front-wall", cab.x1 - cab.x0, screenBottom - cab.y0, 0.04, interior, root, new Vector3(0, (cab.y0 + screenBottom) / 2, cab.z1 - 0.02)));
    add(box(scene, "cab-floor", 2.24, 0.05, depth, interior, root, new Vector3(0, cab.y0 + 0.02, midZ)));
    // A low dash ledge under the windscreen, kept below the sight line to the shovel.
    add(box(scene, "dashboard", 2.24, 0.12, 0.3, interior, root, new Vector3(0, screenBottom + 0.04, cab.z1 - 0.17)));

    // Black seat behind the driver's eye. It shows only when looking around.
    const eye = SNOWCAT.driverEye;
    add(box(scene, "seat-cushion", 0.56, 0.12, 0.52, seatFabric, root, new Vector3(0, 1.98, eye.z - 0.2)));
    const back = add(box(scene, "seat-back", 0.56, 0.78, 0.12, seatFabric, root, new Vector3(0, 2.42, eye.z - 0.5)));
    back.rotation.x = -0.12;
    add(box(scene, "seat-headrest", 0.3, 0.2, 0.1, seatFabric, root, new Vector3(0, 2.95, eye.z - 0.56)));
    add(box(scene, "seat-base", 0.4, 0.4, 0.4, interior, root, new Vector3(0, 1.72, eye.z - 0.2)));

    // Right console with the two throttle sticks: left track inboard, right track outboard.
    // Armrest height, a little ahead of the driver, where the hands fall.
    const consoleZ = eye.z + 0.6;
    const consoleTop = 2.14;
    add(box(scene, "console-right", 0.28, 0.64, 0.36, interior, root, new Vector3(0.47, consoleTop - 0.32, consoleZ)));
    const stick = (name: string, x: number): TransformNode => {
      const pivot = new TransformNode(name, scene);
      pivot.parent = root;
      pivot.position = new Vector3(x, consoleTop, consoleZ);
      const shaft = MeshBuilder.CreateCylinder(`${name}-shaft`, { height: 0.16, diameter: 0.02, tessellation: 12 }, scene);
      shaft.parent = pivot;
      shaft.position.y = 0.08;
      shaft.material = stickWhite;
      const handle = MeshBuilder.CreateCapsule(`${name}-handle`, { height: 0.08, radius: 0.021, tessellation: 12 }, scene);
      handle.parent = pivot;
      handle.position.y = 0.185;
      handle.material = handleRed;
      const boot = MeshBuilder.CreateCylinder(`${name}-boot`, { height: 0.04, diameterTop: 0.03, diameterBottom: 0.07, tessellation: 12 }, scene);
      boot.parent = pivot;
      boot.position.y = 0.01;
      boot.material = seatFabric;
      add(shaft);
      add(handle);
      add(boot);
      return pivot;
    };
    this.sticks = { left: stick("throttle-left", 0.4), right: stick("throttle-right", 0.5) };

    // Left console with the shovel up / down buttons on a panel tilted toward the driver.
    add(box(scene, "console-left", 0.28, 0.64, 0.36, interior, root, new Vector3(-0.47, consoleTop - 0.32, consoleZ)));
    const panel = new TransformNode("shovel-buttons", scene);
    panel.parent = root;
    panel.position = new Vector3(-0.45, consoleTop + 0.018, consoleZ + 0.11); // clears the tilt
    panel.rotation.x = -0.35; // raise the far edge so the buttons face the driver
    // Side by side across the panel, so the tilt can't sink one button below the console top
    // or hide it behind the other.
    this.buttonUp = shovelButton(scene, panel, "shovel-up", +1, -0.062);
    this.buttonDown = shovelButton(scene, panel, "shovel-down", -1, 0.062);

    // Roof light bar and headlights.
    add(box(scene, "light-bar", 1.9, 0.12, 0.15, darkSteel, root, new Vector3(0, cab.y1 + 0.2, cab.z1 - 0.05)));
    for (const side of [-1, 1]) {
      const spot = new SpotLight(
        `headlight-${side}`,
        new Vector3(side * 0.7, cab.y1 + 0.2, cab.z1 + 0.05),
        new Vector3(side * 0.12, -0.2, 1).normalize(),
        1.1,
        3,
        scene,
      );
      spot.parent = root;
      // Luminous intensity in the scene's light units (the sun is about 3). LED work lights on
      // groomers throw several thousand candela; this lights the snow 20–40 m ahead well.
      spot.intensity = 260;
      spot.range = 150;
      spot.diffuse = new Color3(1, 0.97, 0.9);
      spot.setEnabled(false);
      this.headlights.push(spot);
    }

    // Front shovel: yellow, with teeth on the cutting edge. The pivot sits at the tooth tips.
    const S = SNOWCAT.shovel;
    this.shovel = new TransformNode("shovel-pivot", scene);
    this.shovel.parent = root;
    this.shovel.position = new Vector3(0, S.startEdge, S.edgeZ);
    const face = add(box(scene, "shovel-face", S.width, S.height, 0.1, shovelYellow, this.shovel, new Vector3(0, 0.12 + S.height / 2, -0.28)));
    face.rotation.x = -0.12;
    add(box(scene, "shovel-top-rib", S.width, 0.1, 0.22, shovelYellow, this.shovel, new Vector3(0, 0.15 + S.height, -0.4)));
    add(box(scene, "shovel-edge", S.width, 0.12, 0.26, shovelYellow, this.shovel, new Vector3(0, 0.12, -0.2)));
    for (const side of [-1, 1]) {
      // Wing plates at the ends keep snow on the shovel.
      add(box(scene, "shovel-wing", 0.08, S.height, 0.55, shovelYellow, this.shovel, new Vector3((side * S.width) / 2, 0.12 + S.height / 2, -0.15)));
      add(box(scene, "shovel-arm", 0.16, 0.16, 1.3, darkSteel, this.shovel, new Vector3(side * 0.9, 0.5, -0.95)));
    }
    add(teeth(scene, S.width, steel, this.shovel));
    // Short teeth along the top lip break up hard crust when back-blading; they are the teeth
    // the driver sees over the nose.
    const topTeeth = teeth(scene, S.width - 0.4, shovelYellow, this.shovel, 0.2, 13, 0.15);
    topTeeth.position.set(0, 0.22 + S.height, -0.36);
    topTeeth.rotation.x = -0.9;
    add(topTeeth);

    this.sticks.left.rotation.x = 0;
    this.sticks.right.rotation.x = 0;
  }

  get headlightsOn(): boolean {
    return this.lightsOn;
  }

  /** Cutting edge height relative to the snow under the tracks, m. */
  setShovelEdge(edge: number): void {
    this.shovel.position.y = edge;
  }

  /** Tilt the sticks with the throttles and light the shovel button being held. */
  setControls(left: number, right: number, shovel: number): void {
    this.sticks.left.rotation.x = left * STICK_TILT;
    this.sticks.right.rotation.x = right * STICK_TILT;
    this.buttonUp.emissiveColor.copyFrom(shovel > 0 ? BUTTON_LIT : BUTTON_IDLE);
    this.buttonDown.emissiveColor.copyFrom(shovel < 0 ? BUTTON_LIT : BUTTON_IDLE);
  }

  setHeadlights(on: boolean): void {
    this.lightsOn = on;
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

/** A row of tapered teeth along the cutting edge, merged into one mesh. */
function teeth(scene: Scene, width: number, material: PBRMaterial, parent: TransformNode, length = 0.26, count = 17, base = 0.11): Mesh {
  const parts: Mesh[] = [];
  for (let i = 0; i < count; i++) {
    const tooth = MeshBuilder.CreateCylinder("tooth", { height: length, diameterTop: 0.02, diameterBottom: base, tessellation: 4 }, scene);
    tooth.rotation.x = Math.PI / 2 + 0.35; // points forward and a little down
    tooth.position = new Vector3(-width / 2 + 0.15 + (i * (width - 0.3)) / (count - 1), 0.06, -0.08);
    parts.push(tooth);
  }
  const merged = Mesh.MergeMeshes(parts, true)!;
  merged.name = "shovel-teeth";
  merged.parent = parent;
  merged.material = material;
  return merged;
}

/**
 * One rounded rectangular yellow button with an icon of the shovel and an arrow. Drawn into a
 * texture whose alpha cuts out the rounded corners.
 */
function shovelButton(scene: Scene, parent: TransformNode, name: string, direction: 1 | -1, x: number): PBRMaterial {
  const w = 256;
  const h = 160;
  const tex = new DynamicTexture(`${name}-tex`, { width: w, height: h }, scene, true);
  const ctx = tex.getContext() as CanvasRenderingContext2D;
  ctx.clearRect(0, 0, w, h);
  roundRect(ctx, 6, 6, w - 12, h - 12, 34);
  ctx.fillStyle = "#f2c315";
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#b88a00";
  ctx.stroke();

  // Icon: a shovel blade in profile with teeth, and an arrow up or down beside it.
  ctx.fillStyle = "#2b2b2b";
  ctx.strokeStyle = "#2b2b2b";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  const bx = 70;
  const by = direction > 0 ? 58 : 92;
  ctx.beginPath();
  ctx.moveTo(bx - 30, by - 26);
  ctx.quadraticCurveTo(bx + 14, by - 22, bx + 20, by + 22);
  ctx.stroke();
  for (let t = 0; t < 3; t++) {
    ctx.beginPath();
    ctx.moveTo(bx + 20 - t * 14, by + 22);
    ctx.lineTo(bx + 30 - t * 14, by + 36);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(bx - 30, by - 4);
  ctx.lineTo(bx - 52, by - 4);
  ctx.stroke();
  const ax = 175;
  ctx.beginPath();
  ctx.moveTo(ax, 40);
  ctx.lineTo(ax, 120);
  ctx.stroke();
  ctx.beginPath();
  const tip = direction > 0 ? 34 : 126;
  const back = direction > 0 ? 70 : 90;
  ctx.moveTo(ax - 28, back);
  ctx.lineTo(ax, tip);
  ctx.lineTo(ax + 28, back);
  ctx.fill();
  tex.hasAlpha = true;
  tex.update(true);

  const mat = new PBRMaterial(`${name}-mat`, scene);
  mat.albedoTexture = tex;
  mat.emissiveTexture = tex;
  mat.emissiveColor = new Color3(0, 0, 0);
  mat.backFaceCulling = false;
  mat.useAlphaFromAlbedoTexture = true;
  mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
  mat.metallic = 0;
  mat.roughness = 0.35;

  const plane = MeshBuilder.CreatePlane(name, { width: 0.11, height: 0.07 }, scene);
  plane.parent = parent;
  plane.material = mat;
  // Lie flat on the panel top, facing up and back toward the driver.
  plane.rotation.x = Math.PI / 2;
  plane.position = new Vector3(x, 0.005, 0);
  return mat;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
