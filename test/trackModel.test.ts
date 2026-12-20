import { describe, expect, it } from "vitest";
import { GRAVITY, SURFACES } from "../src/config/physics";
import { SNOWCAT, suspensionRates } from "../src/config/snowcat";
import { contactForce, suspensionForce, trackDriveLimit, trackSpeeds } from "../src/vehicle/trackModel";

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

  it("counter-rotates the tracks to pivot when steering with the stick centred", () => {
    const s = trackSpeeds(0, 1, D.maxSpeedForward, D.maxSpeedReverse, D.maxSteerSpeed);
    expect(s.left).toBeCloseTo(-s.right);
    expect(s.left).toBeGreaterThan(0);
  });

  it("never commands a track beyond top speed", () => {
    const s = trackSpeeds(1, 1, D.maxSpeedForward, D.maxSpeedReverse, D.maxSteerSpeed);
    expect(Math.max(Math.abs(s.left), Math.abs(s.right))).toBeCloseTo(D.maxSpeedForward);
    expect(s.left).toBeGreaterThan(s.right);
  });
});
