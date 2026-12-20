import {
  CascadedShadowGenerator,
  Constants,
  Color3,
  DirectionalLight,
  HemisphericLight,
  MeshBuilder,
  PBRMaterial,
  ReflectionProbe,
  Scene,
  Vector3,
  type AbstractMesh,
  type Mesh,
} from "@babylonjs/core";
import { SkyMaterial } from "@babylonjs/materials";
import type { QualityPreset } from "../config/world";
import { WORLD } from "../config/world";

/**
 * Sky, sun, image-based lighting, shadows and atmospheric fog.
 *
 * The sky uses a physical scattering model (Preetham). A reflection probe bakes it into a cube
 * map that lights every PBR material, so the snow picks up blue skylight in shade and warm
 * direct sun, as it does outdoors.
 */
export class Environment {
  readonly sun: DirectionalLight;
  readonly shadows: CascadedShadowGenerator;
  readonly skybox: Mesh;
  /** Unit vector pointing toward the sun. */
  readonly toSun: Vector3;
  private readonly probe: ReflectionProbe;
  private readonly sky: SkyMaterial;

  constructor(scene: Scene, quality: QualityPreset) {
    this.toSun = sunDirection(WORLD.sun.elevation, WORLD.sun.azimuth);

    this.sky = new SkyMaterial("sky", scene);
    this.sky.backFaceCulling = false;
    this.sky.useSunPosition = true;
    this.sky.sunPosition = this.toSun.scale(100);
    this.sky.turbidity = 2.2; // clear alpine air
    this.sky.rayleigh = 2.5;
    this.sky.mieCoefficient = 0.004;
    this.sky.mieDirectionalG = 0.85;
    this.sky.luminance = 0.3;
    this.sky.fogEnabled = false;

    this.skybox = MeshBuilder.CreateBox("skybox", { size: 9000 }, scene);
    this.skybox.material = this.sky;
    this.skybox.infiniteDistance = true;
    this.skybox.isPickable = false;
    this.skybox.applyFog = false;

    this.probe = new ReflectionProbe("sky-probe", 256, scene, true, true);
    this.probe.renderList?.push(this.skybox);
    this.probe.refreshRate = 0; // RENDER_ONCE; call refreshSky() after changing the sun
    scene.environmentTexture = this.probe.cubeTexture;
    // A rendered probe has no precomputed irradiance; filter it in the shader instead so
    // shaded snow picks up blue skylight. Applied to every PBR material as it is created.
    scene.onNewMaterialAddedObservable.add((m) => {
      if (m instanceof PBRMaterial) {
        m.realTimeFiltering = true;
        m.realTimeFilteringQuality = Constants.TEXTURE_FILTERING_QUALITY_LOW;
      }
    });
    scene.environmentIntensity = 1.0;

    this.sun = new DirectionalLight("sun", this.toSun.negate(), scene);
    this.sun.intensity = WORLD.sun.intensity;
    this.sun.diffuse = new Color3(1.0, 0.96, 0.9);
    this.sun.position = this.toSun.scale(1500);

    // Faint fill so faces in deep shadow are never pure black if the probe is not ready yet.
    const fill = new HemisphericLight("sky-fill", Vector3.Up(), scene);
    fill.intensity = 0.08;
    fill.diffuse = new Color3(0.6, 0.7, 0.9);
    fill.groundColor = new Color3(0.9, 0.9, 0.95);

    this.shadows = new CascadedShadowGenerator(quality.shadowMapSize, this.sun);
    this.shadows.numCascades = quality.shadowCascades;
    this.shadows.lambda = 0.85;
    this.shadows.shadowMaxZ = 700;
    this.shadows.stabilizeCascades = true;
    this.shadows.usePercentageCloserFiltering = true;
    this.shadows.filteringQuality = CascadedShadowGenerator.QUALITY_MEDIUM;
    this.shadows.depthClamp = true;
    this.shadows.bias = 0.0015;
    this.shadows.normalBias = 0.015;
    this.shadows.darkness = 0;

    scene.fogMode = Scene.FOGMODE_EXP2;
    scene.fogDensity = WORLD.fog.density;
    scene.fogColor = new Color3(WORLD.fog.color.r, WORLD.fog.color.g, WORLD.fog.color.b);
    scene.clearColor.set(WORLD.fog.color.r, WORLD.fog.color.g, WORLD.fog.color.b, 1);
  }

  addShadowCaster(mesh: AbstractMesh, includeDescendants = true): void {
    this.shadows.addShadowCaster(mesh, includeDescendants);
  }

  /** Re-bake the sky lighting, e.g. after moving the sun for time of day. */
  refreshSky(): void {
    this.sky.sunPosition = this.toSun.scale(100);
    this.sun.direction = this.toSun.negate();
    this.probe.cubeTexture.resetRefreshCounter();
  }
}

/** Unit vector toward the sun from elevation and compass azimuth (clockwise from +Z north). */
export function sunDirection(elevationDeg: number, azimuthDeg: number): Vector3 {
  const e = (elevationDeg * Math.PI) / 180;
  const a = (azimuthDeg * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).normalize();
}
