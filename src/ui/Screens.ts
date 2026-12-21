import type { Difficulty, DifficultyId } from "../config/game";
import type { EventBus, GameResult } from "../core/Events";
import { formatTime } from "../util/time";

const STORY = `
<p>It is late afternoon. You sit in the snowcat at the bottom of the run. The slope is covered in snow,
with small and big mounds all over it.</p>
<p>Level them with the shovel and make the run smooth for tomorrow's skiers before the sun goes down.</p>`;

const CONTROLS = `
<table>
<tr><td>Q / Z</td><td>Left throttle forward / back</td></tr>
<tr><td>E / C</td><td>Right throttle forward / back</td></tr>
<tr><td>W / S</td><td>Shovel up / down</td></tr>
<tr><td>X</td><td>Headlights</td></tr>
</table>
<p class="hint">Both throttles forward drives straight; one forward and one back turns on the spot.
Let go and the throttle springs back. H shows all controls.</p>`;

/**
 * Start and result screens: plain DOM over the canvas. They raise `story:begin` and
 * `story:again`; the story decides what happens.
 */
export class Screens {
  private readonly events: EventBus;
  private readonly start: HTMLDivElement;
  private readonly result: HTMLDivElement;
  private readonly difficulties: readonly Difficulty[];
  private selected: DifficultyId = "normal";

  constructor(events: EventBus, difficulties: readonly Difficulty[], target: number) {
    this.events = events;
    this.difficulties = difficulties;

    this.start = document.createElement("div");
    this.start.id = "start-screen";
    this.start.className = "screen";
    this.start.hidden = true;
    this.start.innerHTML = `
      <div class="panel">
        <h1>Before dark</h1>
        ${STORY}
        <p>Get ${Math.round(target * 100)}% of the run smooth. After sunset you have a short dusk to finish by headlight.</p>
        <h2>How long until sunset?</h2>
        <div class="choices">${difficulties
          .map((d) => `<button data-d="${d.id}"><b>${d.label}</b><span>${formatTime(d.sunsetSeconds)}</span></button>`)
          .join("")}</div>
        <h2>Controls</h2>
        ${CONTROLS}
        <button class="go" data-go>Start the engine</button>
      </div>`;
    document.body.appendChild(this.start);
    this.start.querySelectorAll<HTMLButtonElement>("[data-d]").forEach((b) =>
      b.addEventListener("click", () => this.select(b.dataset.d as DifficultyId)),
    );
    this.start.querySelector("[data-go]")!.addEventListener("click", () => {
      this.start.hidden = true;
      this.events.emit("story:begin", { difficulty: this.selected });
    });

    this.result = document.createElement("div");
    this.result.id = "result-screen";
    this.result.className = "screen";
    this.result.hidden = true;
    document.body.appendChild(this.result);

    events.on("story:briefing", ({ selected }) => this.showStart(selected));
    events.on("game:won", (r) => this.showResult(r));
    events.on("game:lost", (r) => this.showResult(r));
  }

  get isOpen(): boolean {
    return !this.start.hidden || !this.result.hidden;
  }

  private select(id: DifficultyId): void {
    this.selected = id;
    this.start.querySelectorAll<HTMLButtonElement>("[data-d]").forEach((b) => b.classList.toggle("on", b.dataset.d === id));
  }

  private showStart(selected: DifficultyId): void {
    if (document.pointerLockElement) document.exitPointerLock();
    this.result.hidden = true;
    this.select(this.difficulties.some((d) => d.id === selected) ? selected : this.difficulties[0].id);
    this.start.hidden = false;
  }

  private showResult(r: GameResult): void {
    if (document.pointerLockElement) document.exitPointerLock();
    const pct = (f: number) => `${(Math.floor(f * 1000) / 10).toFixed(1)}%`;
    const label = this.difficulties.find((d) => d.id === r.difficulty)?.label ?? "";
    const timeLine = r.won
      ? r.daylightLeft > 0
        ? `${formatTime(r.daylightLeft)} of daylight to spare.`
        : `Finished by headlight with ${Math.ceil(r.duskLeft)} s of dusk to spare.`
      : "It is too dark to keep grooming.";
    this.result.innerHTML = `
      <div class="panel ${r.won ? "won" : "lost"}">
        <h1>${r.won ? "The run is ready" : "Out of daylight"}</h1>
        <p>${r.won ? "Smooth snow for the first skiers in the morning." : "The skiers will find mounds on the run tomorrow."}</p>
        <div class="stats">
          <div><b>${pct(r.smooth)}</b><span>smooth (target ${pct(r.target)})</span></div>
          <div><b>${formatTime(r.elapsed, "elapsed")}</b><span>time on the run</span></div>
          <div><b>${label}</b><span>difficulty</span></div>
        </div>
        <p>${timeLine}</p>
        <button class="go" data-again>Play again</button>
      </div>`;
    this.result.querySelector("[data-again]")!.addEventListener("click", () => this.events.emit("story:again", {}));
    this.result.hidden = false;
  }
}
