import { beforeEach, describe, expect, it } from "vitest";
import { DIFFICULTIES, GAME, type Difficulty } from "../src/config/game";
import { EventBus, type GameEventMap, type GameResult } from "../src/core/Events";
import { GroomingStory, type StoryClock, type StoryContext } from "../src/story/Story";
import type { SnowCatTelemetry } from "../src/vehicle/SnowCat";
import { sunAt, type DayPhase, type SunState } from "../src/world/sunPath";

/**
 * Stand-in for `DayCycle` without the lighting: the same sun path, and the same `sun:set` and
 * `dusk:over` announcements when the phase changes.
 */
class FakeClock implements StoryClock {
  starts = 0;
  running = false;
  private time = 0;
  private sunset = 180;
  private dusk = 20;
  private last: DayPhase = "day";
  private state: SunState = sunAt(0, 180, 20);

  constructor(private readonly events: EventBus) {}

  start(sunsetSeconds: number, duskSeconds: number): void {
    this.starts++;
    this.sunset = sunsetSeconds;
    this.dusk = duskSeconds;
    this.time = 0;
    this.last = "day";
    this.state = sunAt(0, sunsetSeconds, duskSeconds);
    this.running = true;
  }

  stop(): void {
    this.running = false;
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
  get elapsed(): number {
    return this.time;
  }

  advance(dt: number): void {
    if (!this.running) return;
    this.time += dt;
    this.state = sunAt(this.time, this.sunset, this.dusk);
    if (this.state.phase !== this.last) {
      if (this.last === "day") this.events.emit("sun:set", {});
      if (this.state.phase === "dark") {
        this.running = false;
        this.events.emit("dusk:over", {});
      }
      this.last = this.state.phase;
    }
  }
}

const CUSTOM: Difficulty = { id: "custom", label: "Custom", sunsetSeconds: 15 };

interface Harness {
  story: GroomingStory;
  events: EventBus;
  clock: FakeClock;
  smooth: { value: number };
  resets: { count: number };
  controls: boolean[];
  log: { [K in keyof GameEventMap]?: GameEventMap[K][] };
  messages(): string[];
  /** Run the game loop: clock, then story, at 60 Hz. */
  play(seconds: number): void;
}

function harness(difficulties: readonly Difficulty[] = [...DIFFICULTIES, CUSTOM]): Harness {
  const events = new EventBus();
  const clock = new FakeClock(events);
  const smooth = { value: 0.94 };
  const resets = { count: 0 };
  const controls: boolean[] = [];
  const log: Harness["log"] = {};
  const record = <K extends keyof GameEventMap>(type: K) =>
    events.on(type, (p) => {
      const list = (log[type] ?? []) as GameEventMap[K][];
      list.push(p);
      (log as Record<string, unknown>)[type] = list;
    });
  for (const t of ["story:briefing", "story:message", "snow:smoothness", "game:won", "game:lost"] as const) record(t);

  const ctx: StoryContext = {
    events,
    telemetry: {} as SnowCatTelemetry,
    clock,
    difficulties,
    smoothFraction: () => smooth.value,
    resetRun: () => {
      resets.count++;
    },
    setControlsEnabled: (on) => {
      controls.push(on);
    },
  };
  const story = new GroomingStory(ctx, "normal");
  const dt = 1 / 60;
  return {
    story,
    events,
    clock,
    smooth,
    resets,
    controls,
    log,
    messages: () => (log["story:message"] ?? []).map((m) => m.text),
    play(seconds) {
      for (let t = 0; t < seconds - 1e-9; t += dt) {
        clock.advance(dt);
        story.update();
      }
    },
  };
}

describe("story phases", () => {
  let h: Harness;
  beforeEach(() => {
    h = harness();
  });

  it("opens on the start screen with the controls off and the run reset", () => {
    h.story.begin();
    expect(h.story.phase).toBe("briefing");
    expect(h.controls.at(-1)).toBe(false);
    expect(h.resets.count).toBe(1);
    expect(h.log["story:briefing"]).toEqual([{ selected: "normal" }]);
    expect(h.clock.running).toBe(false);
  });

  it("does nothing on the start screen until the player begins", () => {
    h.story.begin();
    h.smooth.value = 1;
    h.play(5);
    expect(h.story.phase).toBe("briefing");
    expect(h.log["game:won"]).toBeUndefined();
    expect(h.log["snow:smoothness"]).toBeUndefined();
  });

  it("starts the clock with the chosen difficulty and hands over the controls", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "hard" });
    expect(h.story.phase).toBe("grooming");
    expect(h.clock.running).toBe(true);
    expect(h.clock.toSunset).toBeCloseTo(120, 6);
    expect(h.controls.at(-1)).toBe(true);
    expect(h.resets.count).toBe(2);
    expect(h.messages()[0]).toMatch(/Sunset in 2:00/);
  });

  it("ignores a second begin while a game is running", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "normal" });
    h.play(30);
    h.events.emit("story:begin", { difficulty: "easy" });
    expect(h.clock.starts).toBe(1);
    expect(h.clock.elapsed).toBeCloseTo(30, 6);
  });

  it("keeps the previous difficulty when asked for one that is not on offer", () => {
    const only = harness(DIFFICULTIES);
    only.story.begin();
    only.events.emit("story:begin", { difficulty: "custom" });
    expect(only.clock.toSunset).toBeCloseTo(180, 6);
  });

  it("wins the moment the run reaches the target, before sunset", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "normal" });
    h.play(100);
    expect(h.story.phase).toBe("grooming");
    h.smooth.value = GAME.smoothTarget;
    h.play(1 / 60);

    expect(h.story.phase).toBe("result");
    expect(h.clock.running).toBe(false);
    expect(h.controls.at(-1)).toBe(false);
    const [r] = h.log["game:won"] as GameResult[];
    expect(r.won).toBe(true);
    expect(r.difficulty).toBe("normal");
    expect(r.smooth).toBe(GAME.smoothTarget);
    expect(r.target).toBe(GAME.smoothTarget);
    expect(r.elapsed).toBeCloseTo(100 + 1 / 60, 3);
    expect(r.daylightLeft).toBeCloseTo(80 - 1 / 60, 3);
    expect(h.log["game:lost"]).toBeUndefined();
  });

  it("does not win just below the target", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "normal" });
    h.smooth.value = GAME.smoothTarget - 0.001;
    h.play(10);
    expect(h.story.phase).toBe("grooming");
  });

  it("moves to dusk at sunset and warns the player", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "hard" });
    h.play(119.9);
    expect(h.story.phase).toBe("grooming");
    h.play(0.2);
    expect(h.story.phase).toBe("dusk");
    expect(h.controls.at(-1)).toBe(true);
    expect(h.messages().at(-1)).toMatch(/Sun's down, finish by headlight/);
  });

  it("can still be won by headlight during dusk", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "hard" });
    h.play(130);
    expect(h.story.phase).toBe("dusk");
    h.smooth.value = 0.97;
    h.play(1 / 60);
    const [r] = h.log["game:won"] as GameResult[];
    expect(r.daylightLeft).toBe(0);
    expect(r.duskLeft).toBeCloseTo(GAME.duskGraceSeconds - 10, 1);
  });

  it("is lost when dusk runs out", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "hard" });
    h.play(120 + GAME.duskGraceSeconds + 0.5);

    expect(h.story.phase).toBe("result");
    expect(h.controls.at(-1)).toBe(false);
    const [r] = h.log["game:lost"] as GameResult[];
    expect(r.won).toBe(false);
    expect(r.smooth).toBe(0.94);
    expect(r.daylightLeft).toBe(0);
    expect(r.duskLeft).toBe(0);
    expect(r.elapsed).toBeCloseTo(120 + GAME.duskGraceSeconds, 1);
    expect(h.log["game:won"]).toBeUndefined();
  });

  it("reports only one result, and ignores clock events once it is over", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "normal" });
    h.smooth.value = 1;
    h.play(1);
    h.events.emit("sun:set", {});
    h.events.emit("dusk:over", {});
    h.play(5);
    expect(h.story.phase).toBe("result");
    expect(h.log["game:won"]).toHaveLength(1);
    expect(h.log["game:lost"]).toBeUndefined();
  });

  it("ignores sunset and dusk events on the start screen", () => {
    h.story.begin();
    h.events.emit("sun:set", {});
    h.events.emit("dusk:over", {});
    expect(h.story.phase).toBe("briefing");
    expect(h.log["game:lost"]).toBeUndefined();
  });

  it("goes back to the start screen on Play again, offering the last difficulty", () => {
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "easy" });
    h.play(320 + 1);
    expect(h.story.phase).toBe("result");
    const resetsBefore = h.resets.count;

    h.events.emit("story:again", {});
    expect(h.story.phase).toBe("briefing");
    expect(h.resets.count).toBe(resetsBefore + 1);
    expect(h.controls.at(-1)).toBe(false);
    expect(h.log["story:briefing"]?.at(-1)).toEqual({ selected: "easy" });

    // A fresh game starts with a full clock and its own reminders.
    h.smooth.value = 0.94;
    h.events.emit("story:begin", { difficulty: "hard" });
    expect(h.story.phase).toBe("grooming");
    expect(h.clock.toSunset).toBeCloseTo(120, 6);
  });
});

describe("story messages", () => {
  it("reports smoothness only when it changes by at least 0.1%", () => {
    const h = harness();
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "normal" });
    h.play(1);
    h.smooth.value = 0.9405;
    h.play(1);
    h.smooth.value = 0.942;
    h.play(1);
    const reports = (h.log["snow:smoothness"] ?? []).map((r) => r.fraction);
    expect(reports).toEqual([0.94, 0.942]);
    expect(h.log["snow:smoothness"]?.[0].target).toBe(GAME.smoothTarget);
  });

  it("reminds at one minute and twenty seconds of daylight left", () => {
    const h = harness();
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "easy" });
    h.play(239);
    expect(h.messages().some((m) => /One minute/.test(m))).toBe(false);
    h.play(2);
    expect(h.messages().filter((m) => /One minute/.test(m))).toHaveLength(1);
    h.play(40);
    expect(h.messages().filter((m) => /touching the ridge/.test(m))).toHaveLength(1);
  });

  it("skips reminders that would come before a short game gets going", () => {
    const h = harness();
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "custom" });
    h.play(CUSTOM.sunsetSeconds - 1);
    expect(h.messages().some((m) => /One minute|touching the ridge/.test(m))).toBe(false);
  });

  it("gives each new game its reminders again", () => {
    const h = harness();
    h.story.begin();
    h.events.emit("story:begin", { difficulty: "hard" });
    h.play(120 + GAME.duskGraceSeconds + 1);
    h.events.emit("story:again", {});
    h.events.emit("story:begin", { difficulty: "hard" });
    h.play(61);
    expect(h.messages().filter((m) => /One minute/.test(m))).toHaveLength(2);
  });
});
