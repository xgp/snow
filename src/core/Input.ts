import { clamp } from "../util/noise";

/**
 * Driver controls, read from keyboard, mouse and gamepad and combined into one state.
 *
 * Keyboard and gamepad map onto the same controls a groomer driver uses: one joystick for
 * speed and steering, plus blade and tiller switches.
 */
export interface DriveControls {
  /** -1 full reverse … +1 full forward. */
  throttle: number;
  /** -1 left … +1 right. */
  steer: number;
  /** -1 lower … +1 raise. */
  blade: number;
  parkingBrake: boolean;
}

type ActionKey = "toggleTiller" | "toggleCamera" | "toggleLights" | "cycleSnowfall" | "reset" | "help" | "inspector";

const ACTION_BINDINGS: Record<string, ActionKey> = {
  KeyR: "toggleTiller",
  KeyC: "toggleCamera",
  KeyL: "toggleLights",
  KeyN: "cycleSnowfall",
  KeyT: "reset",
  KeyH: "help",
  F1: "inspector",
};

export class Input {
  readonly controls: DriveControls = { throttle: 0, steer: 0, blade: 0, parkingBrake: false };
  /** Mouse/stick look delta accumulated since the last frame, radians. */
  readonly look = { yaw: 0, pitch: 0 };

  private readonly keys = new Set<string>();
  private readonly pressed = new Set<ActionKey>();
  private readonly canvas: HTMLCanvasElement;
  private readonly mouseSensitivity = 0.0022;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    window.addEventListener("keydown", (e) => {
      if (e.code === "F1") e.preventDefault();
      if (!e.repeat && ACTION_BINDINGS[e.code]) this.pressed.add(ACTION_BINDINGS[e.code]);
      this.keys.add(e.code);
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => this.keys.clear());
    canvas.addEventListener("click", () => {
      if (document.pointerLockElement !== canvas) void canvas.requestPointerLock();
    });
    document.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement !== this.canvas) return;
      this.look.yaw += e.movementX * this.mouseSensitivity;
      this.look.pitch += e.movementY * this.mouseSensitivity;
    });
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** True once per key press. */
  consume(action: ActionKey): boolean {
    return this.pressed.delete(action);
  }

  /** Read devices and update controls. Call once per rendered frame. */
  update(dt: number): void {
    const k = (code: string) => this.keys.has(code);
    let throttleTarget = (k("KeyW") || k("ArrowUp") ? 1 : 0) - (k("KeyS") || k("ArrowDown") ? 1 : 0);
    let steerTarget = (k("KeyD") || k("ArrowRight") ? 1 : 0) - (k("KeyA") || k("ArrowLeft") ? 1 : 0);
    let blade = (k("KeyE") ? 1 : 0) - (k("KeyQ") ? 1 : 0);
    let brake = k("Space");

    const pad = navigator.getGamepads?.().find((g) => g?.connected) ?? null;
    if (pad) {
      const dead = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
      const ly = dead(-pad.axes[1]);
      const lx = dead(pad.axes[0]);
      if (ly !== 0) throttleTarget = ly;
      if (lx !== 0) steerTarget = lx;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.1 || lt > 0.1) blade = rt - lt;
      if (pad.buttons[0]?.pressed) brake = true;
      this.look.yaw += dead(pad.axes[2] ?? 0) * 2.2 * dt;
      this.look.pitch += dead(pad.axes[3] ?? 0) * 1.6 * dt;
    }

    // Keyboard is digital; ease toward the target so it behaves like a joystick being pushed.
    const ease = (cur: number, target: number, rate: number) => cur + clamp(target - cur, -rate * dt, rate * dt);
    this.controls.throttle = ease(this.controls.throttle, throttleTarget, 2.5);
    this.controls.steer = ease(this.controls.steer, steerTarget, 4);
    this.controls.blade = blade;
    this.controls.parkingBrake = brake;
  }

  /** Take the look delta and reset it. */
  takeLook(): { yaw: number; pitch: number } {
    const out = { ...this.look };
    this.look.yaw = 0;
    this.look.pitch = 0;
    return out;
  }
}
