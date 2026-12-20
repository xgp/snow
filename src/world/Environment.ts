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
import { lerp, smoothstep } from "../util/noise";
import { daylight, type Daylight } from "./sunPath";

/** The sun's brightness in WORLD.sun.intensity was set for its elevation there. */
const REFERENCE_SUN_LEVEL = daylight(WORLD.sun.elevation).sunLevel;
/** Fog and horizon colour in deep dusk. */
const DUSK_FOG = new Color3(0.05, 0.06, 0.09);
/** Warm haze toward a low sun. */
const SUNSET_HAZE = new Color3(0.95, 0.62, 0.42);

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
  private readonly fill: HemisphericLight;
  private readonly scene: Scene;
  private readonly dayFog = new Color3(WORLD.fog.color.r, WORLD.fog.color.g, WORLD.fog.color.b);

  constructor(scene: Scene, quality: QualityPreset) {
    this.scene = scene;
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
    this.fill = fill;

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

  /**
   * Move the sun and set the light it and the sky give. Call `refreshSky()` afterwards for
   * reflections and skylight to follow; that re-renders the probe, so do it every few seconds,
   * not every frame.
   */
  /** Returns the camera exposure an adapted eye would use in this light. */
  setSun(elevationDeg: number, azimuthDeg: number, light: Daylight = daylight(elevationDeg)): number {
    this.toSun.copyFrom(sunDirection(elevationDeg, azimuthDeg));
    this.sun.direction = this.toSun.negate();
    this.sun.position = this.toSun.scale(1500);
    this.sky.sunPosition = this.toSun.scale(100);
    this.sun.intensity = (WORLD.sun.intensity * light.sunLevel) / REFERENCE_SUN_LEVEL;
    this.sun.diffuse.set(light.sunColor.r, light.sunColor.g, light.sunColor.b);
    // Below the horizon the sun casts nothing; skipping it also skips the shadow maps.
    this.sun.setEnabled(light.sunLevel > 1e-3);

    // The sky probe darkens by itself as the sun sinks. The hemispheric fill stands in for the
    // twilight glow after the scattering sky has gone dark.
    const sky = light.skyLevel;
    this.fill.intensity = 0.08 * Math.min(1, sky * 4) + 0.6 * light.twilight;
    // The scattering model darkens the sky itself as the sun sinks; after sunset raise its
    // exposure value as well so the sky goes on to twilight blue and then near black.
    this.sky.luminance = lerp(0.3, 0.75, smoothstep(0, -6, elevationDeg));
    const haze = smoothstep(12, 0, elevationDeg) * smoothstep(-4, 0, elevationDeg) * 0.45;
    const fog = Color3.Lerp(this.dayFog, SUNSET_HAZE, haze).scale(Math.max(sky, 0.02));
    const dusk = 1 - smoothstep(0.03, 0.5, sky);
    fog.copyFrom(Color3.Lerp(fog, DUSK_FOG.scale(Math.max(sky, 0.02) * 4), dusk));
    this.scene.fogColor.copyFrom(fog);
    this.scene.clearColor.set(fog.r, fog.g, fog.b, 1);
    return light.exposure;
  }

  /** Re-bake the sky lighting after moving the sun. */
  refreshSky(): void {
    this.probe.cubeTexture.resetRefreshCounter();
  }
}

/** Unit vector toward the sun from elevation and compass azimuth (clockwise from +Z north). */
export function sunDirection(elevationDeg: number, azimuthDeg: number): Vector3 {
  const e = (elevationDeg * Math.PI) / 180;
  const a = (azimuthDeg * Math.PI) / 180;
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).normalize();
}
