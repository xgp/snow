import { SURFACES } from "../config/physics";
import type { SnowCatTelemetry } from "../vehicle/SnowCat";

const HELP = `
<h2>Controls</h2>
<table>
<tr><td>W / S</td><td>Joystick forward / back (track speed)</td></tr>
<tr><td>A / D</td><td>Steer (counter-rotates the tracks when stopped)</td></tr>
<tr><td>Space</td><td>Parking brake</td></tr>
<tr><td>Q / E</td><td>Lower / raise blade</td></tr>
<tr><td>R</td><td>Tiller on / off</td></tr>
<tr><td>L</td><td>Work lights</td></tr>
<tr><td>N</td><td>Cycle snowfall</td></tr>
<tr><td>Mouse</td><td>Look around (click to capture, Esc to release)</td></tr>
<tr><td>C</td><td>Cab view / outside view</td></tr>
<tr><td>T</td><td>Reset to the base area</td></tr>
<tr><td>F1</td><td>Babylon inspector</td></tr>
<tr><td>H</td><td>Show / hide this help</td></tr>
</table>
<p>A gamepad works too: left stick drives, right stick looks, triggers move the blade.</p>`;

/** HTML overlay: instrument cluster, messages, help. Plain DOM keeps it crisp at any resolution. */
export class Hud {
  private readonly root: HTMLDivElement;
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
        <div class="gauge big"><span data-f="speed">0</span><label>km/h</label></div>
        <div class="gauge"><span data-f="rpm">800</span><label>rpm</label></div>
        <div class="gauge"><span data-f="heading">N</span><label>heading</label></div>
        <div class="gauge"><span data-f="elevation">0</span><label>m elev.</label></div>
        <div class="gauge"><span data-f="pitch">0°</span><label>pitch</label></div>
        <div class="gauge"><span data-f="roll">0°</span><label>roll</label></div>
        <div class="gauge wide"><span data-f="surface">—</span><label>surface</label></div>
        <div class="gauge wide"><span data-f="implements">—</span><label>blade · tiller</label></div>
      </div>
      <div class="status" data-f="status"></div>
      <div class="fps" data-f="fps"></div>`;
    document.body.appendChild(this.root);
    this.root.querySelectorAll<HTMLElement>("[data-f]").forEach((el) => (this.fields[el.dataset.f!] = el));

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
    this.prompt.textContent = "Click to take the controls · H for help";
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

  update(t: SnowCatTelemetry, fps: number, pointerLocked: boolean): void {
    const f = this.fields;
    f.speed.textContent = Math.abs(t.speed * 3.6).toFixed(1);
    f.rpm.textContent = Math.round(t.rpm / 10) * 10 + "";
    f.heading.textContent = compass(t.headingDeg);
    f.elevation.textContent = Math.round(t.elevation).toString();
    f.pitch.textContent = `${t.pitchDeg >= 0 ? "+" : ""}${t.pitchDeg.toFixed(0)}°`;
    f.roll.textContent = `${t.rollDeg >= 0 ? "+" : ""}${t.rollDeg.toFixed(0)}°`;
    f.pitch.classList.toggle("warn", Math.abs(t.pitchDeg) > 30);
    f.roll.classList.toggle("warn", Math.abs(t.rollDeg) > 20);
    f.surface.textContent = SURFACES[t.surface].label;
    f.implements.textContent = `${t.bladeLift < 0.05 ? "down" : `${(t.bladeLift * 100).toFixed(0)} cm`} · ${t.tillerOn ? "on" : "off"}`;
    const status: string[] = [];
    if (t.parkingBrake) status.push("PARK BRAKE");
    if (t.sliding) status.push("SLIDING");
    if (t.contacts === 0) status.push("AIRBORNE");
    f.status.textContent = status.join("  ");
    f.fps.textContent = `${fps.toFixed(0)} fps`;

    this.prompt.hidden = pointerLocked || !this.help.hidden;
    if (this.messageUntil && performance.now() > this.messageUntil) {
      this.message.classList.remove("visible");
      this.messageUntil = 0;
    }
  }
}

function compass(deg: number): string {
  const points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return `${points[Math.round(deg / 45) % 8]} ${Math.round(deg).toString().padStart(3, "0")}°`;
}
