import {
  DefaultRenderingPipeline,
  Engine,
  HavokPlugin,
  ImageProcessingConfiguration,
  Scene,
  Vector3,
  WebGPUEngine,
  type AbstractEngine,
  type PhysicsEngineV2,
} from "@babylonjs/core";
import HavokPhysics from "@babylonjs/havok";
import havokWasmUrl from "@babylonjs/havok/lib/esm/HavokPhysics.wasm?url";
import { EngineAudio } from "../audio/EngineAudio";
import { GRAVITY, PHYSICS_DT, PHYSICS_HZ } from "../config/physics";
import { QUALITY_PRESETS, WORLD, readQuality } from "../config/world";
import { FreeRoam, StoryDirector } from "../story/Story";
import { Hud } from "../ui/Hud";
import { CameraRig } from "../vehicle/CameraRig";
import { SnowCat } from "../vehicle/SnowCat";
import { Environment } from "../world/Environment";
import { Forest } from "../world/Forest";
import { Props } from "../world/Props";
import { Terrain } from "../world/Terrain";
import { TerrainData } from "../world/terrainData";
import { Weather } from "../world/Weather";
import { EventBus } from "./Events";
import { Input } from "./Input";

type StatusFn = (text: string) => void;

/** Lets the browser paint the loading text between heavy steps. */
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/**
 * Owns the engine, scene and every system, and runs the frame loop.
 *
 * Frame order: read input → vehicle controls → scene.render() (which runs the fixed-rate
 * physics steps, each preceded by the vehicle's force calculation) → cameras, audio, HUD.
 */
export class Game {
  private constructor(
    readonly engine: AbstractEngine,
    readonly scene: Scene,
    readonly events: EventBus,
    readonly input: Input,
    readonly snowcat: SnowCat,
    readonly cameras: CameraRig,
    readonly env: Environment,
    readonly terrain: TerrainData,
    readonly weather: Weather,
    readonly hud: Hud,
    readonly audio: EngineAudio,
    readonly story: StoryDirector,
  ) {}

  static async create(canvas: HTMLCanvasElement, status: StatusFn): Promise<Game> {
    const quality = QUALITY_PRESETS[readQuality()];

    status("Starting graphics engine…");
    const engine = await createEngine(canvas);
    engine.setHardwareScalingLevel(quality.hardwareScaling / Math.min(window.devicePixelRatio, 2));
    const scene = new Scene(engine);
    Scene.MaxDeltaTime = 100; // after a stall, don't try to catch up more than 0.1 s of physics

    status("Loading physics…");
    const havok = await HavokPhysics({ locateFile: () => havokWasmUrl });
    // Fixed world step so applied forces and the solver agree on dt.
    const plugin = new HavokPlugin(false, havok);
    scene.enablePhysics(new Vector3(0, -GRAVITY, 0), plugin);
    const physics = scene.getPhysicsEngine() as PhysicsEngineV2;
    physics.setTimeStep(PHYSICS_DT);
    physics.setSubTimeStep(1000 / PHYSICS_HZ);

    status("Raising the mountain…");
    await nextFrame();
    const terrainData = new TerrainData({
      seed: WORLD.seed,
      size: WORLD.terrainSize,
      samples: quality.terrainSamples,
      relief: WORLD.relief,
      rockSlopeDeg: WORLD.rockSlopeDeg,
    });

    status("Lighting the sky…");
    await nextFrame();
    const env = new Environment(scene, quality);
    const terrain = new Terrain(scene, terrainData);
    env.addShadowCaster(terrain.mesh, false);

    status("Planting trees…");
    await nextFrame();
    const forest = new Forest(scene, terrainData, quality.treeCount);
    env.addShadowCaster(forest.mesh, false);
    const props = new Props(scene, terrainData);
    props.casters.forEach((m) => env.addShadowCaster(m));

    status("Fuelling the snowcat…");
    await nextFrame();
    const events = new EventBus();
    const base = terrainData.base;
    const spawn = { position: new Vector3(base.x, base.y + 0.3, base.z), yaw: 0 };
    const snowcat = new SnowCat(scene, terrainData, events, spawn);
    snowcat.model.meshes.forEach((m) => env.addShadowCaster(m, false));

    const cameras = new CameraRig(scene, snowcat.root, canvas);
    createPostProcessing(scene, cameras, quality.msaaSamples);

    const input = new Input(canvas);
    const hud = new Hud();
    const audio = new EngineAudio();
    const weather = new Weather(scene);
    const story = new StoryDirector({ events, snowcat, terrain: terrainData }, [FreeRoam]);

    events.on("story:message", ({ text, seconds }) => hud.showMessage(text, seconds));
    events.on("vehicle:rollover", () => hud.showMessage("Rolled over. Press T to recover at the base.", 6));
    events.on("vehicle:reset", ({ reason }) => {
      if (reason === "out-of-bounds") hud.showMessage("Left the ski area. Back to the base.");
    });
    events.on("tiller:toggled", ({ on }) => hud.showMessage(on ? "Tiller engaged" : "Tiller off", 1.5));
    canvas.addEventListener("click", () => audio.start());
    window.addEventListener("resize", () => engine.resize());

    status("Ready");
    await scene.whenReadyAsync();
    console.info(`[snow] terrain ${quality.terrainSamples}² samples, ${forest.count} trees`);

    const game = new Game(engine, scene, events, input, snowcat, cameras, env, terrainData, weather, hud, audio, story);
    story.begin();
    return game;
  }

  start(): void {
    let fps = 60;
    this.engine.runRenderLoop(() => {
      const dt = Math.min(this.engine.getDeltaTime() / 1000, 0.1);
      fps += (this.engine.getFps() - fps) * 0.05;
      this.handleActions();
      this.input.update(dt);
      this.snowcat.setControls(this.input.controls);
      this.snowcat.update(dt);

      this.scene.render();

      const t = this.snowcat.telemetry;
      this.cameras.update(dt, this.input.takeLook(), this.snowcat.body.getLinearVelocity(), t.rpm);
      this.weather.update(this.scene.activeCamera!);
      this.audio.update(t.rpm, t.engineLoad, t.speed);
      this.story.update(dt);
      this.hud.update(t, fps, this.input.pointerLocked);
    });
  }

  private handleActions(): void {
    const i = this.input;
    if (i.consume("toggleTiller")) this.snowcat.toggleTiller();
    if (i.consume("toggleCamera")) this.cameras.toggle();
    if (i.consume("help")) this.hud.toggleHelp();
    if (i.consume("toggleLights")) {
      const on = !this.snowcat.model.headlights[0].isEnabled();
      this.snowcat.model.setHeadlights(on);
    }
    if (i.consume("cycleSnowfall")) {
      const level = this.weather.cycle();
      this.hud.showMessage(level === 0 ? "Snowfall: none" : `Snowfall: ${Math.round(level * 100)}%`, 1.5);
    }
    if (i.consume("reset")) {
      const b = this.terrain.base;
      this.snowcat.reset(new Vector3(b.x, b.y + 0.3, b.z), 0);
    }
    if (i.consume("inspector")) {
      if (this.scene.debugLayer.isVisible()) this.scene.debugLayer.hide();
      else void this.scene.debugLayer.show({ overlay: true });
    }
  }
}

/** WebGL2 by default; `?webgpu` opts into WebGPU where the browser supports it. */
async function createEngine(canvas: HTMLCanvasElement): Promise<AbstractEngine> {
  const wantWebGPU = new URLSearchParams(window.location.search).has("webgpu");
  if (wantWebGPU && (await WebGPUEngine.IsSupportedAsync)) {
    const gpu = new WebGPUEngine(canvas, { antialias: false, powerPreference: "high-performance" });
    await gpu.initAsync();
    return gpu;
  }
  return new Engine(canvas, false, { stencil: true, powerPreference: "high-performance" }, false);
}

function createPostProcessing(scene: Scene, cameras: CameraRig, msaa: number): DefaultRenderingPipeline {
  const p = new DefaultRenderingPipeline("post", true, scene, [cameras.cockpit, cameras.chase]);
  p.samples = msaa;
  p.fxaaEnabled = msaa <= 1;

  // Filmic tone mapping handles the huge dynamic range of sunlit snow without clipping to white.
  p.imageProcessingEnabled = true;
  p.imageProcessing.toneMappingEnabled = true;
  p.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  p.imageProcessing.exposure = 1.0;
  p.imageProcessing.contrast = 1.12;
  p.imageProcessing.vignetteEnabled = true;
  p.imageProcessing.vignetteWeight = 1.1;

  p.bloomEnabled = true;
  p.bloomThreshold = 0.9;
  p.bloomWeight = 0.18;
  p.bloomKernel = 64;
  p.bloomScale = 0.5;

  p.sharpenEnabled = true;
  p.sharpen.edgeAmount = 0.2;

  p.grainEnabled = true;
  p.grain.intensity = 3;
  p.grain.animated = true;
  return p;
}
