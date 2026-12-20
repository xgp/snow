import { clamp } from "../util/noise";

/**
 * Driver controls, read from keyboard, mouse and gamepad and combined into one state.
 *
 * The groomer has two throttle sticks, one per track, that spring back to the centre when let
 * go. Steering is only by running the tracks at different speeds. A separate switch moves the
 * front shovel up and down.
 */
export interface DriveControls {
  /** Left track throttle: -1 full back … +1 full forward. */
  left: number;
  /** Right track throttle: -1 full back … +1 full forward. */
  right: number;
  /** Shovel switch: -1 lower, 0 hold, +1 raise. */
  shovel: number;
}

type ActionKey = "toggleCamera" | "toggleLights" | "cycleSnowfall" | "reset" | "help" | "inspector";

const ACTION_BINDINGS: Record<string, ActionKey> = {
  KeyV: "toggleCamera",
  KeyX: "toggleLights",
  KeyN: "cycleSnowfall",
  KeyT: "reset",
  KeyH: "help",
  F1: "inspector",
};

/** Keys that move the throttles and the shovel. */
export const DRIVE_KEYS = {
  leftForward: "KeyQ",
  leftBack: "KeyZ",
  rightForward: "KeyE",
  rightBack: "KeyC",
  shovelUp: "KeyW",
  shovelDown: "KeyS",
} as const;

/** Rates at which a throttle stick moves toward the key's position, per second. */
const STICK_PUSH_RATE = 2.5;
/** Springs pull the stick back to centre faster than a hand pushes it. */
const STICK_RETURN_RATE = 4;

/** Where each stick and the shovel switch are pushed, from the keys held down. */
export function keyboardTargets(isDown: (code: string) => boolean): DriveControls {
  const K = DRIVE_KEYS;
  const axis = (plus: string, minus: string) => (isDown(plus) ? 1 : 0) - (isDown(minus) ? 1 : 0);
  return {
    left: axis(K.leftForward, K.leftBack),
    right: axis(K.rightForward, K.rightBack),
    shovel: axis(K.shovelUp, K.shovelDown),
  };
}

/**
 * Move a spring-centred stick toward its target. Keys are digital, so this makes the stick
 * travel like a hand pushing it, and spring back to centre when released.
 */
export function moveStick(current: number, target: number, dt: number): number {
  const returning = Math.abs(target) < Math.abs(current) || Math.sign(target) !== Math.sign(current);
  const rate = (returning ? STICK_RETURN_RATE : STICK_PUSH_RATE) * dt;
  return current + clamp(target - current, -rate, rate);
}

export class Input {
  readonly controls: DriveControls = { left: 0, right: 0, shovel: 0 };
  /** Mouse look delta accumulated since the last frame, radians. */
  readonly look = { yaw: 0, pitch: 0 };
  /** When false the throttles and shovel read as released (menus, result screen). */
  enabled = true;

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

  /** Forget queued key presses, e.g. when a menu closes. */
  clearPressed(): void {
    this.pressed.clear();
  }

  /** Read devices and update controls. Call once per rendered frame. */
  update(dt: number): void {
    const target = keyboardTargets((code) => this.keys.has(code));
    let leftDirect: number | null = null;
    let rightDirect: number | null = null;

    // Gamepad: left stick Y is the left throttle, right stick Y the right one; triggers move the shovel.
    const pad = navigator.getGamepads?.().find((g) => g?.connected) ?? null;
    if (pad) {
      const dead = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
      const ly = dead(-(pad.axes[1] ?? 0));
      const ry = dead(-(pad.axes[3] ?? 0));
      if (ly !== 0) leftDirect = ly;
      if (ry !== 0) rightDirect = ry;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.1 || lt > 0.1) target.shovel = Math.sign(rt - lt);
    }

    if (!this.enabled) {
      target.left = 0;
      target.right = 0;
      target.shovel = 0;
      leftDirect = rightDirect = null;
    }
    // An analogue stick is already a stick; keys need easing to behave like one.
    this.controls.left = leftDirect ?? moveStick(this.controls.left, target.left, dt);
    this.controls.right = rightDirect ?? moveStick(this.controls.right, target.right, dt);
    this.controls.shovel = target.shovel;
  }

  /** Take the look delta and reset it. */
  takeLook(): { yaw: number; pitch: number } {
    const out = { ...this.look };
    this.look.yaw = 0;
    this.look.pitch = 0;
    return out;
  }
}
