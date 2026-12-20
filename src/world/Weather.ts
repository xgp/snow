import { Color4, DynamicTexture, ParticleSystem, Vector3, type Camera, type Scene } from "@babylonjs/core";

/** Snowfall levels the player can cycle through. Intensity scales particle count and fog. */
export const SNOWFALL_LEVELS = [0, 0.25, 0.6, 1] as const;

/**
 * Falling snow around the active camera. Flakes fall at about 1 m/s, the terminal velocity of
 * real snowflakes, and drift with the wind.
 */
export class Weather {
  private readonly system: ParticleSystem;
  private readonly scene: Scene;
  private readonly baseFogDensity: number;
  private levelIndex = 0;
  readonly wind = new Vector3(1.2, 0, 0.4); // m/s

  constructor(scene: Scene) {
    this.scene = scene;
    this.baseFogDensity = scene.fogDensity;

    const flake = new DynamicTexture("flake", { width: 32, height: 32 }, scene, false);
    const ctx = flake.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.4, "rgba(255,255,255,0.7)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
    flake.hasAlpha = true;
    flake.update();

    const ps = new ParticleSystem("snowfall", 6000, scene);
    ps.particleTexture = flake;
    ps.createBoxEmitter(new Vector3(-0.2, -1, -0.2), new Vector3(0.2, -1, 0.2), new Vector3(-40, 15, -40), new Vector3(40, 25, 40));
    ps.minSize = 0.015;
    ps.maxSize = 0.04;
    ps.minLifeTime = 18;
    ps.maxLifeTime = 24;
    ps.minEmitPower = 0.8;
    ps.maxEmitPower = 1.2;
    ps.color1 = new Color4(1, 1, 1, 0.9);
    ps.color2 = new Color4(0.95, 0.97, 1, 0.7);
    ps.colorDead = new Color4(1, 1, 1, 0);
    ps.gravity = this.wind.clone();
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.updateSpeed = 1 / 60;
    ps.emitter = Vector3.Zero();
    ps.emitRate = 0;
    ps.start();
    this.system = ps;
  }

  get intensity(): number {
    return SNOWFALL_LEVELS[this.levelIndex];
  }

  cycle(): number {
    this.levelIndex = (this.levelIndex + 1) % SNOWFALL_LEVELS.length;
    this.apply();
    return this.intensity;
  }

  update(camera: Camera): void {
    (this.system.emitter as Vector3).copyFrom(camera.globalPosition);
  }

  private apply(): void {
    const i = this.intensity;
    this.system.emitRate = i * 300;
    // Falling snow scatters light: visibility drops sharply in heavy snowfall.
    this.scene.fogDensity = this.baseFogDensity * (1 + i * 12);
  }
}
