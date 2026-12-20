import { describe, expect, it } from "vitest";
import { GRAVITY, SURFACES } from "../src/config/physics";
import { SNOWCAT, suspensionRates } from "../src/config/snowcat";
import { DRIVE_KEYS, keyboardTargets, moveStick } from "../src/core/Input";
import { contactForce, shovelResistance, slewToward, suspensionForce, trackCommand, trackDriveLimit } from "../src/vehicle/trackModel";

const D = SNOWCAT.drive;

describe("suspension", () => {
  it("carries the machine's weight at the static sag", () => {
    const r = suspensionRates();
    const contacts = SNOWCAT.tracks.contactsPerTrack * 2;
    const perContact = suspensionForce({ length: SNOWCAT.suspension.mountHeight, closingSpeed: 0, ...r });
    expect(perContact * contacts).toBeCloseTo(SNOWCAT.mass * GRAVITY, 0);
  });

  it("never pulls the vehicle toward the ground", () => {
    const r = suspensionRates();
    expect(suspensionForce({ length: 2, closingSpeed: -5, ...r })).toBe(0);
  });
});

/** Static check: can the tracks hold the machine still, facing straight up a slope? */
function holdsOnSlope(slopeDeg: number, surface: keyof typeof SURFACES): boolean {
  const theta = (slopeDeg * Math.PI) / 180;
  const N = SNOWCAT.mass * GRAVITY * Math.cos(theta);
  const downhill = SNOWCAT.mass * GRAVITY * Math.sin(theta);
  const f = contactForce({
    normalForce: N,
    vLong: -0.001, // just starting to creep downhill
    vLat: 0,
    commandedSpeed: 0,
    massShare: SNOWCAT.mass,
    driveLimit: D.maxTractiveForce,
    brake: false,
    surface: SURFACES[surface],
    speedResponse: 1e-6, // a stiff controller asks for maximum effort

    lateralResponse: D.lateralResponse,
  });
  return f.long >= downhill;
}

describe("traction", () => {
  it("holds on a steep groomed slope but not on the same slope of ice", () => {
    expect(holdsOnSlope(25, "groomed")).toBe(true);
    expect(holdsOnSlope(25, "ice")).toBe(false);
  });

  it("loses grip beyond the friction angle of the surface", () => {
    const frictionAngle = (Math.atan(SURFACES.powder.muLongitudinal) * 180) / Math.PI;
    expect(holdsOnSlope(frictionAngle - 3, "powder")).toBe(true);
    expect(holdsOnSlope(frictionAngle + 3, "powder")).toBe(false);
  });

  it("limits combined long and lateral force to the friction ellipse", () => {
    const N = 10_000;
    const f = contactForce({
      normalForce: N,
      vLong: 0,
      vLat: 5,
      commandedSpeed: 6,
      massShare: 2000,
      driveLimit: 1e9,
      brake: false,
      surface: SURFACES.groomed,
      speedResponse: D.speedResponse,
      lateralResponse: D.lateralResponse,
    });
    const e = Math.hypot(f.long / (SURFACES.groomed.muLongitudinal * N), f.lat / (SURFACES.groomed.muLateral * N));
    expect(f.sliding).toBe(true);
    expect(e).toBeCloseTo(1, 6);
  });

  it("produces no force without ground contact", () => {
    const f = contactForce({
      normalForce: 0,
      vLong: 3,
      vLat: 1,
      commandedSpeed: 6,
      massShare: 1000,
      driveLimit: 1e5,
      brake: false,
      surface: SURFACES.groomed,
      speedResponse: 0.3,
      lateralResponse: 0.05,
    });
    expect(f).toEqual({ long: 0, lat: 0, sliding: false });
  });
});

describe("drive", () => {
  it("is force-limited at low speed and power-limited at high speed", () => {
    expect(trackDriveLimit(90_000, 300_000, 0.1)).toBe(45_000);
    expect(trackDriveLimit(90_000, 300_000, 6)).toBeCloseTo(150_000 / 6, 6);
  });

  it("can climb a 30° groomed slope at reduced speed but not at top speed", () => {
    const climbForce = SNOWCAT.mass * GRAVITY * Math.sin((30 * Math.PI) / 180);
    expect(trackDriveLimit(D.maxTractiveForce, SNOWCAT.engine.power, 1.5) * 2).toBeGreaterThan(climbForce);
    expect(trackDriveLimit(D.maxTractiveForce, SNOWCAT.engine.power, D.maxSpeedForward) * 2).toBeLessThan(climbForce);
  });

  it("tops out at 25 km/h forward", () => {
    expect(trackCommand(1, D.maxSpeedForward, D.maxSpeedReverse) * 3.6).toBeCloseTo(25, 6);
    expect(trackCommand(2, D.maxSpeedForward, D.maxSpeedReverse) * 3.6).toBeCloseTo(25, 6);
    expect(trackCommand(-1, D.maxSpeedForward, D.maxSpeedReverse)).toBeCloseTo(-D.maxSpeedReverse);
  });
});

/** Throttle sticks and track commands after holding `keys` for `seconds`, starting from rest. */
function drive(keys: string[], seconds: number, start = { left: 0, right: 0, cmdLeft: 0, cmdRight: 0 }) {
  const s = { ...start };
  const dt = 1 / 120;
  const held = new Set(keys);
  for (let t = 0; t < seconds; t += dt) {
    const target = keyboardTargets((c) => held.has(c));
    s.left = moveStick(s.left, target.left, dt);
    s.right = moveStick(s.right, target.right, dt);
    s.cmdLeft = slewToward(s.cmdLeft, trackCommand(s.left, D.maxSpeedForward, D.maxSpeedReverse), D.commandSlew, dt);
    s.cmdRight = slewToward(s.cmdRight, trackCommand(s.right, D.maxSpeedForward, D.maxSpeedReverse), D.commandSlew, dt);
  }
  return s;
}

describe("throttles", () => {
  const K = DRIVE_KEYS;

  it("drive each track from its own keys", () => {
    expect(drive([K.leftForward], 3)).toMatchObject({ cmdRight: 0 });
    expect(drive([K.leftForward], 3).cmdLeft).toBeCloseTo(D.maxSpeedForward);
    expect(drive([K.rightForward], 3).cmdLeft).toBe(0);
    expect(drive([K.rightForward], 3).cmdRight).toBeCloseTo(D.maxSpeedForward);
    expect(drive([K.leftBack], 3).cmdLeft).toBeCloseTo(-D.maxSpeedReverse);
    expect(drive([K.rightBack], 3).cmdRight).toBeCloseTo(-D.maxSpeedReverse);
  });

  it("drive straight with both forward and pivot with opposite keys", () => {
    const straight = drive([K.leftForward, K.rightForward], 3);
    expect(straight.cmdLeft).toBeCloseTo(straight.cmdRight);
    const pivot = drive([K.leftForward, K.rightBack], 3);
    expect(pivot.cmdLeft).toBeGreaterThan(0);
    expect(pivot.cmdRight).toBeLessThan(0);
  });

  it("ramp the track down to a stop when the key is released", () => {
    const moving = drive([K.leftForward, K.rightForward], 3);
    const shortly = drive([], 0.25, moving);
    expect(shortly.cmdLeft).toBeGreaterThan(0.5); // not instant
    const later = drive([], 3, moving);
    expect(later.left).toBe(0);
    expect(later.cmdLeft).toBe(0);
    expect(later.cmdRight).toBe(0);
  });

  it("move the shovel switch with W and S", () => {
    expect(keyboardTargets((c) => c === K.shovelUp).shovel).toBe(1);
    expect(keyboardTargets((c) => c === K.shovelDown).shovel).toBe(-1);
  });
});

describe("shovel load", () => {
  it("opposes motion in proportion to the load and vanishes at rest", () => {
    expect(shovelResistance(1000, 3, 0.5, GRAVITY)).toBeCloseTo(-0.5 * 1000 * GRAVITY, 0);
    expect(shovelResistance(2000, 3, 0.5, GRAVITY)).toBeCloseTo(2 * shovelResistance(1000, 3, 0.5, GRAVITY), 6);
    expect(shovelResistance(2000, -3, 0.5, GRAVITY)).toBeGreaterThan(0);
    expect(shovelResistance(2000, 0, 0.5, GRAVITY)).toBeCloseTo(0, 9);
  });
});
