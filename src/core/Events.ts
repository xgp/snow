import type { DifficultyId } from "../config/game";

/**
 * Typed event bus. Systems announce what happened (the sun set, the cat tipped over) and the
 * story layer listens, so story code never reaches into vehicle or world internals.
 */
export type ResetReason = "player" | "rollover" | "out-of-bounds" | "new-run";

export interface GameResult {
  won: boolean;
  /** Fraction of the run smooth at the end, 0..1. */
  smooth: number;
  target: number;
  /** Seconds of daylight left at the end (0 after sunset). */
  daylightLeft: number;
  /** Seconds of dusk left at the end. */
  duskLeft: number;
  /** Seconds played. */
  elapsed: number;
  difficulty: DifficultyId;
}

export interface GameEventMap {
  "vehicle:reset": { reason: ResetReason };
  "vehicle:rollover": { rollDeg: number; pitchDeg: number };
  "story:message": { text: string; seconds?: number };
  /** Show the start screen. `selected` is the difficulty to offer first. */
  "story:briefing": { selected: DifficultyId };
  /** The player chose a difficulty and started. */
  "story:begin": { difficulty: DifficultyId };
  /** The player asked to play again from the result screen. */
  "story:again": Record<string, never>;
  "sun:set": Record<string, never>;
  "dusk:over": Record<string, never>;
  "snow:smoothness": { fraction: number; target: number };
  "game:won": GameResult;
  "game:lost": GameResult;
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private readonly handlers = new Map<keyof GameEventMap, Set<Handler<never>>>();

  on<K extends keyof GameEventMap>(type: K, handler: Handler<GameEventMap[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(handler as Handler<never>);
    return () => set.delete(handler as Handler<never>);
  }

  emit<K extends keyof GameEventMap>(type: K, payload: GameEventMap[K]): void {
    this.handlers.get(type)?.forEach((h) => (h as Handler<GameEventMap[K]>)(payload));
  }
}
