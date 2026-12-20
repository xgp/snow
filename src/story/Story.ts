import { GAME, type Difficulty, type DifficultyId } from "../config/game";
import type { EventBus, GameResult } from "../core/Events";
import type { SnowCatTelemetry } from "../vehicle/SnowCat";
import type { DayPhase } from "../world/sunPath";

/**
 * The storyline: groom the run before dark.
 *
 * It is late afternoon. The player sits in a snowcat at the bottom of a run covered in mounds of
 * snow and has until the sun goes down, plus a short dusk, to make it smooth for the skiers.
 *
 *   briefing (start screen, choose difficulty)
 *     → grooming (clock running; won the moment the run is smooth enough)
 *     → dusk (sun down, finish by headlight)
 *     → result (won or lost) → Play again → briefing
 *
 * Story code reads the world through `StoryContext` and talks through the event bus, so it never
 * touches physics or rendering.
 */

/** The game clock as the story sees it. */
export interface StoryClock {
  start(sunsetSeconds: number, duskSeconds: number): void;
  stop(): void;
  readonly phase: DayPhase;
  readonly toSunset: number;
  readonly duskLeft: number;
  readonly elapsed: number;
}

export interface StoryContext {
  readonly events: EventBus;
  readonly telemetry: SnowCatTelemetry;
  readonly clock: StoryClock;
  /** Difficulty presets on offer, in order. */
  readonly difficulties: readonly Difficulty[];
  /** Fraction of the run that is smooth, 0..1, as last scored. */
  smoothFraction(): number;
  /** Put the snow, the snowcat and the clock back to the start. */
  resetRun(): void;
  /** Hand the throttles and shovel to the player, or take them away. */
  setControlsEnabled(on: boolean): void;
}

export type StoryPhase = "briefing" | "grooming" | "dusk" | "result";

/** Reminders as daylight runs out, by seconds left. */
const REMINDERS: readonly [number, string][] = [
  [60, "One minute of daylight left."],
  [20, "The sun is touching the ridge."],
];

export class GroomingStory {
  private readonly ctx: StoryContext;
  private current: StoryPhase = "briefing";
  private difficulty: Difficulty;
  private lastReported = -1;
  private remindersDone = 0;

  constructor(ctx: StoryContext, initial: DifficultyId) {
    this.ctx = ctx;
    this.difficulty = ctx.difficulties.find((d) => d.id === initial) ?? ctx.difficulties[0];
    const e = ctx.events;
    e.on("story:begin", ({ difficulty }) => this.play(difficulty));
    e.on("story:again", () => this.brief());
    e.on("sun:set", () => this.sunset());
    e.on("dusk:over", () => {
      if (this.current === "grooming" || this.current === "dusk") this.finish(false);
    });
  }

  get phase(): StoryPhase {
    return this.current;
  }

  get target(): number {
    return GAME.smoothTarget;
  }

  /** Open on the start screen. */
  begin(): void {
    this.brief();
  }

  update(): void {
    if (this.current !== "grooming" && this.current !== "dusk") return;
    const smooth = this.ctx.smoothFraction();
    if (Math.abs(smooth - this.lastReported) >= 0.001) {
      this.lastReported = smooth;
      this.ctx.events.emit("snow:smoothness", { fraction: smooth, target: this.target });
    }
    if (smooth >= this.target) {
      this.finish(true);
      return;
    }
    const left = this.ctx.clock.toSunset;
    while (this.current === "grooming" && this.remindersDone < REMINDERS.length && left <= REMINDERS[this.remindersDone][0]) {
      const [seconds, text] = REMINDERS[this.remindersDone++];
      // Skip reminders that would come before the game has even got going on a short clock.
      if (this.ctx.clock.elapsed > 10 && seconds < this.difficulty.sunsetSeconds) this.say(text, 4);
    }
  }

  private brief(): void {
    this.current = "briefing";
    this.ctx.setControlsEnabled(false);
    this.ctx.resetRun();
    this.ctx.events.emit("story:briefing", { selected: this.difficulty.id });
  }

  private play(id: DifficultyId): void {
    if (this.current !== "briefing") return;
    this.difficulty = this.ctx.difficulties.find((d) => d.id === id) ?? this.difficulty;
    this.ctx.resetRun();
    this.ctx.clock.start(this.difficulty.sunsetSeconds, GAME.duskGraceSeconds);
    this.ctx.setControlsEnabled(true);
    this.current = "grooming";
    this.lastReported = -1;
    this.remindersDone = 0;
    this.say(`Sunset in ${formatTime(this.difficulty.sunsetSeconds)}. Level the mounds before dark.`, 5);
  }

  private sunset(): void {
    if (this.current !== "grooming") return;
    this.current = "dusk";
    this.say(`Sun's down, finish by headlight. ${Math.round(GAME.duskGraceSeconds)} s of dusk left. X for headlights.`, 7);
  }

  private finish(won: boolean): void {
    const clock = this.ctx.clock;
    clock.stop();
    this.ctx.setControlsEnabled(false);
    this.current = "result";
    const result: GameResult = {
      won,
      smooth: this.ctx.smoothFraction(),
      target: this.target,
      daylightLeft: clock.toSunset,
      duskLeft: clock.duskLeft,
      elapsed: clock.elapsed,
      difficulty: this.difficulty.id,
    };
    this.ctx.events.emit(won ? "game:won" : "game:lost", result);
  }

  private say(text: string, seconds: number): void {
    this.ctx.events.emit("story:message", { text, seconds });
  }
}

/** m:ss */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
