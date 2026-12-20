import type { EventBus } from "../core/Events";
import type { SnowCat } from "../vehicle/SnowCat";
import type { TerrainData } from "../world/terrainData";

/**
 * Where the storyline plugs in.
 *
 * A story is a sequence of chapters. Each chapter gets the game context when it starts, an
 * update every frame, and says when it is complete. Chapters talk to the player through
 * events (`story:message`) and read the world through the context, so they never need to
 * change engine, physics or rendering code.
 *
 * Replace `FreeRoam` with the real chapters once the storyline is written.
 */
export interface StoryContext {
  readonly events: EventBus;
  readonly snowcat: SnowCat;
  readonly terrain: TerrainData;
}

export interface Chapter {
  readonly id: string;
  readonly title: string;
  start(ctx: StoryContext): void;
  update(dt: number, ctx: StoryContext): void;
  isComplete(ctx: StoryContext): boolean;
  /** Called once after `isComplete` returns true. */
  end?(ctx: StoryContext): void;
}

export class StoryDirector {
  private readonly chapters: Chapter[];
  private readonly ctx: StoryContext;
  private index = -1;

  constructor(ctx: StoryContext, chapters: Chapter[]) {
    this.ctx = ctx;
    this.chapters = chapters;
  }

  get current(): Chapter | undefined {
    return this.chapters[this.index];
  }

  begin(): void {
    this.advance();
  }

  update(dt: number): void {
    const ch = this.current;
    if (!ch) return;
    ch.update(dt, this.ctx);
    if (ch.isComplete(this.ctx)) {
      ch.end?.(this.ctx);
      this.advance();
    }
  }

  private advance(): void {
    this.index++;
    const ch = this.current;
    if (!ch) return;
    this.ctx.events.emit("story:message", { text: ch.title, seconds: 5 });
    ch.start(this.ctx);
  }
}

/** Placeholder chapter: drive anywhere. Never completes. */
export const FreeRoam: Chapter = {
  id: "free-roam",
  title: "Free drive: take the cat out on the mountain.",
  start(ctx) {
    const names = ctx.terrain.trails.map((t) => t.name).join(", ");
    setTimeout(() => ctx.events.emit("story:message", { text: `Groomed trails: ${names}`, seconds: 6 }), 6000);
  },
  update() {},
  isComplete() {
    return false;
  },
};
