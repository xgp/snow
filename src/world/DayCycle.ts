import { SUN_PATH } from "../config/game";
import type { EventBus } from "../core/Events";
import type { Environment } from "./Environment";
import { sunAt, type DayPhase, type SunState } from "./sunPath";

/**
 * The game clock: late afternoon to the end of dusk. While running it moves the sun down to the
 * horizon over the chosen time, then on through a short dusk, dimming and reddening the light.
 * It announces `sun:set` and `dusk:over` on the event bus.
 */
export class DayCycle {
  private readonly env: Environment;
  private readonly events: EventBus;
  /** Exposure follows the light as eyes adapt; set once post-processing exists. */
  imaging: { exposure: number } | null = null;
  private sunsetSeconds = 180;
  private duskSeconds = 20;
  private time = 0;
  private running = false;
  private sinceRefresh = 0;
  private lastPhase: DayPhase = "day";
  private state: SunState;

  constructor(env: Environment, events: EventBus) {
    this.env = env;
    this.events = events;
    this.state = sunAt(0, this.sunsetSeconds, this.duskSeconds);
    this.apply(true);
  }

  get elapsed(): number {
    return this.time;
  }

  get phase(): DayPhase {
    return this.state.phase;
  }

  get toSunset(): number {
    return this.state.toSunset;
  }

  get duskLeft(): number {
    return this.state.duskLeft;
  }

  get sunsetDuration(): number {
    return this.sunsetSeconds;
  }

  get duskDuration(): number {
    return this.duskSeconds;
  }

  get sunElevation(): number {
    return this.state.elevationDeg;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Back to late afternoon and start the clock. */
  start(sunsetSeconds: number, duskSeconds: number): void {
    this.sunsetSeconds = sunsetSeconds;
    this.duskSeconds = duskSeconds;
    this.reset();
    this.running = true;
  }

  /** Freeze the clock (and the light) where it is. */
  stop(): void {
    this.running = false;
  }

  /** Back to late afternoon, stopped. */
  reset(): void {
    this.running = false;
    this.time = 0;
    this.lastPhase = "day";
    this.state = sunAt(0, this.sunsetSeconds, this.duskSeconds);
    this.apply(true);
  }

  update(dt: number): void {
    if (!this.running) return;
    this.time += dt;
    this.state = sunAt(this.time, this.sunsetSeconds, this.duskSeconds);
    this.sinceRefresh += dt;
    this.apply(this.sinceRefresh >= SUN_PATH.probeRefreshSeconds);

    const phase = this.state.phase;
    if (phase !== this.lastPhase) {
      if (this.lastPhase === "day") this.events.emit("sun:set", {});
      if (phase === "dark") {
        this.running = false;
        this.events.emit("dusk:over", {});
      }
      this.lastPhase = phase;
    }
  }

  private apply(refresh: boolean): void {
    const exposure = this.env.setSun(this.state.elevationDeg, this.state.azimuthDeg);
    if (this.imaging) this.imaging.exposure = exposure;
    if (refresh) {
      this.env.refreshSky();
      this.sinceRefresh = 0;
    }
  }
}
