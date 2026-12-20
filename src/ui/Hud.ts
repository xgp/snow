import { formatTime } from "../story/Story";
import type { SnowCatTelemetry } from "../vehicle/SnowCat";
import type { DayPhase } from "../world/sunPath";

const HELP = `
<h2>Controls</h2>
<table>
<tr><td>Q / Z</td><td>Left throttle forward / back (left track)</td></tr>
<tr><td>E / C</td><td>Right throttle forward / back (right track)</td></tr>
<tr><td>W / S</td><td>Shovel up / down</td></tr>
<tr><td>X</td><td>Headlights</td></tr>
<tr><td>V</td><td>Cab view / outside view</td></tr>
<tr><td>N</td><td>Cycle snowfall</td></tr>
<tr><td>Mouse</td><td>Look around (click to capture, Esc to release)</td></tr>
<tr><td>T</td><td>Back to the bottom of the run</td></tr>
<tr><td>F1</td><td>Babylon inspector</td></tr>
<tr><td>H</td><td>Show / hide this help</td></tr>
</table>
<p>The throttles spring back when you let go. Both forward drives straight; one forward and one back
turns on the spot. Set the shovel just above the snow under the tracks to spread a mound thin;
lower it to cut deeper. A gamepad works too: left and right sticks are the throttles, triggers move the shovel.</p>`;

/** What the HUD shows besides the vehicle's telemetry. */
export interface HudState {
  /** False on the start and result screens: hide the game gauges. */
  playing: boolean;
  phase: DayPhase;
  toSunset: number;
  duskLeft: number;
  sunElevation: number;
  startElevation: number;
  smooth: number;
  target: number;
  fps: number;
  pointerLocked: boolean;
  headlights: boolean;
}

/** HTML overlay: instruments, sunset clock, smoothness, messages, help. Plain DOM keeps it crisp. */
export class Hud {
  private readonly root: HTMLDivElement;
  private readonly top: HTMLDivElement;
  private readonly fields: Record<string, HTMLElement> = {};
  private readonly message: HTMLDivElement;
  private readonly help: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private messageUntil = 0;

  constructor() {
    this.root = document.createElement("div");
    this.root.id = "hud";
    this.root.innerHTML = `
      <div class="cluster">
        <div class="throttles" title="Throttles">
          <div class="bar"><i data-f="thrL"></i></div>
          <div class="bar"><i data-f="thrR"></i></div>
          <label>L · R</label>
        </div>
        <div class="gauge big"><span data-f="speed">0</span><label>km/h</label></div>
        <div class="gauge"><span data-f="rpm">800</span><label>rpm</label></div>
        <div class="gauge"><span data-f="pitch">0°</span><label>pitch</label></div>
        <div class="gauge"><span data-f="roll">0°</span><label>roll</label></div>
        <div class="gauge wide"><span data-f="shovel">—</span><label>shovel edge</label></div>
        <div class="gauge"><span data-f="load">0</span><label>m³ on shovel</label></div>
        <div class="gauge"><span data-f="lights">off</span><label>lights</label></div>
      </div>
      <div class="status" data-f="status"></div>
      <div class="fps" data-f="fps"></div>`;
    document.body.appendChild(this.root);

    this.top = document.createElement("div");
    this.top.id = "hud-top";
    this.top.innerHTML = `
      <div class="clock">
        <svg viewBox="0 0 100 56" class="dial">
          <path d="M6 50 A44 44 0 0 1 94 50" class="arc" />
          <line x1="0" y1="50" x2="100" y2="50" class="horizon" />
          <circle r="6" cx="6" cy="50" class="sun" data-f="sun" />
        </svg>
        <div><span data-f="clock">3:00</span><label data-f="clockLabel">to sunset</label></div>
      </div>
      <div class="smooth">
        <div class="track"><i data-f="smoothFill"></i><b data-f="smoothTarget"></b></div>
        <label><span data-f="smoothPct">0%</span> smooth · target <span data-f="smoothGoal">95%</span></label>
      </div>`;
    document.body.appendChild(this.top);

    for (const el of [this.root, this.top]) {
      el.querySelectorAll<HTMLElement>("[data-f]").forEach((e) => (this.fields[e.dataset.f!] = e));
    }

    this.message = document.createElement("div");
    this.message.id = "hud-message";
    document.body.appendChild(this.message);

    this.help = document.createElement("div");
    this.help.id = "hud-help";
    this.help.innerHTML = HELP;
    this.help.hidden = true;
    document.body.appendChild(this.help);

    this.prompt = document.createElement("div");
    this.prompt.id = "hud-prompt";
    this.prompt.textContent = "Click to look around with the mouse · H for help";
    document.body.appendChild(this.prompt);
  }

  toggleHelp(): void {
    this.help.hidden = !this.help.hidden;
  }

  showMessage(text: string, seconds = 4): void {
    this.message.textContent = text;
    this.message.classList.add("visible");
    this.messageUntil = performance.now() + seconds * 1000;
  }

  update(t: SnowCatTelemetry, s: HudState): void {
    const f = this.fields;
    f.speed.textContent = Math.abs(t.speed * 3.6).toFixed(1);
    f.rpm.textContent = Math.round(t.rpm / 10) * 10 + "";
    f.pitch.textContent = `${t.pitchDeg >= 0 ? "+" : ""}${t.pitchDeg.toFixed(0)}°`;
    f.roll.textContent = `${t.rollDeg >= 0 ? "+" : ""}${t.rollDeg.toFixed(0)}°`;
    f.pitch.classList.toggle("warn", Math.abs(t.pitchDeg) > 30);
    f.roll.classList.toggle("warn", Math.abs(t.rollDeg) > 20);
    const cm = Math.round(t.shovelEdge * 100);
    f.shovel.textContent = `${cm > 0 ? "+" : ""}${cm} cm${t.shovelMoving > 0 ? " ▲" : t.shovelMoving < 0 ? " ▼" : ""}`;
    f.load.textContent = t.shovelLoad.toFixed(1);
    f.lights.textContent = s.headlights ? "on" : "off";
    setThrottle(f.thrL, t.throttleLeft);
    setThrottle(f.thrR, t.throttleRight);

    const status: string[] = [];
    if (t.sliding) status.push("SLIDING");
    if (t.contacts === 0) status.push("AIRBORNE");
    f.status.textContent = status.join("  ");
    f.fps.textContent = Number.isFinite(s.fps) ? `${s.fps.toFixed(0)} fps` : "";

    // Sunset clock: the sun dot runs down the dial to the horizon, then the clock counts dusk.
    this.top.hidden = !s.playing;
    const day = s.phase === "day";
    f.clock.textContent = day ? formatTime(s.toSunset) : formatTime(s.duskLeft);
    f.clockLabel.textContent = day ? "to sunset" : s.phase === "dusk" ? "of dusk left" : "dark";
    this.top.classList.toggle("dusk", !day);
    // The game's starting elevation is at the top of the dial, sunset at the right-hand horizon.
    const angle = (Math.PI / 2) * Math.max(-0.25, Math.min(1, s.sunElevation / s.startElevation));
    f.sun.setAttribute("cx", (50 + 44 * Math.cos(angle)).toFixed(1));
    f.sun.setAttribute("cy", (50 - 44 * Math.sin(angle)).toFixed(1));

    const pct = Math.max(0, Math.min(1, s.smooth));
    f.smoothFill.style.width = `${pct * 100}%`;
    f.smoothFill.classList.toggle("done", pct >= s.target);
    f.smoothTarget.style.left = `${s.target * 100}%`;
    f.smoothPct.textContent = `${(Math.floor(pct * 1000) / 10).toFixed(1)}%`;
    f.smoothGoal.textContent = `${Math.round(s.target * 100)}%`;

    this.prompt.hidden = s.pointerLocked || !this.help.hidden || !s.playing;
    if (this.messageUntil && performance.now() > this.messageUntil) {
      this.message.classList.remove("visible");
      this.messageUntil = 0;
    }
  }
}

/** Fill a centre-zero vertical bar: up for forward, down for back. */
function setThrottle(el: HTMLElement, v: number): void {
  const h = Math.min(1, Math.abs(v)) * 50;
  el.style.height = `${h}%`;
  el.style.bottom = v >= 0 ? "50%" : `${50 - h}%`;
  el.classList.toggle("back", v < 0);
}
