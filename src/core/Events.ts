/**
 * Typed event bus. Systems announce what happened (a trail finished, the cat tipped over) and
 * the story layer listens, so story code never reaches into vehicle or world internals.
 */
export interface GameEventMap {
  "vehicle:reset": { reason: "player" | "rollover" | "out-of-bounds" };
  "vehicle:rollover": { rollDeg: number; pitchDeg: number };
  "vehicle:surface": { surface: string };
  "tiller:toggled": { on: boolean };
  "story:message": { text: string; seconds?: number };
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
