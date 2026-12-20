import { Game } from "./core/Game";

const canvas = document.getElementById("render-canvas") as HTMLCanvasElement;
const loading = document.getElementById("loading")!;
const status = document.getElementById("loading-status")!;

Game.create(canvas, (text) => (status.textContent = text))
  .then((game) => {
    game.start();
    loading.classList.add("done");
    // Expose for poking at from the browser console during development.
    if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  })
  .catch((err: unknown) => {
    console.error(err);
    status.textContent = `Failed to start: ${err instanceof Error ? err.message : String(err)}`;
  });
