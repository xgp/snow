import type { SnowSurface } from "../config/physics";

/**
 * Force model for one track contact point. Pure functions with no Babylon types, so the
 * physics can be unit tested and reasoned about apart from the renderer.
 *
 * Each track is sampled at several contact points. At each one:
 *   1. a spring-damper gives the normal load N (suspension),
 *   2. the hydrostatic drive pushes the ground speed toward the commanded track speed,
 *   3. motion resistance opposes travel,
 *   4. lateral grip resists side slip,
 *   5. the combined tangential force is limited by a friction ellipse scaled by N.
 * When the request exceeds the ellipse the track slides, which is how a groomer loses
 * traction on ice or a steep traverse.
 */

export interface SuspensionInput {
  /** Distance from mount to ground along the suspension axis, m. */
  length: number;
  /** Mount velocity along the suspension axis, toward the ground positive, m/s. */
  closingSpeed: number;
  restLength: number;
  stiffness: number;
  damping: number;
}

/** Normal force from the suspension, N. Never pulls the vehicle down. */
export function suspensionForce(s: SuspensionInput): number {
  const compression = s.restLength - s.length;
  return Math.max(0, s.stiffness * compression + s.damping * s.closingSpeed);
}

export interface ContactInput {
  /** Normal load on this contact, N. */
  normalForce: number;
  /** Ground-relative velocity of the contact along the track direction, m/s. */
  vLong: number;
  /** Ground-relative velocity across the track, m/s. */
  vLat: number;
  /** Track belt speed commanded by the hydrostatic drive, m/s. */
  commandedSpeed: number;
  /** Time integral of (commanded − actual) track speed, m. Zero for a pure proportional drive. */
  speedIntegral?: number;
  /** Integral time of the speed controller, s. */
  integralTime?: number;
  /** Share of the vehicle's mass this contact moves, kg. */
  massShare: number;
  /** Drive force this contact may use, from engine power and motor limits, N. */
  driveLimit: number;
  /** Parking brake engaged: tracks locked. */
  brake: boolean;
  surface: SnowSurface;
  speedResponse: number;
  lateralResponse: number;
}

export interface ContactForce {
  /** Force along the track direction, N. */
  long: number;
  /** Force across the track, N. */
  lat: number;
  /** True when grip was exceeded and the contact is sliding. */
  sliding: boolean;
}

export function contactForce(c: ContactInput): ContactForce {
  const N = c.normalForce;
  if (N <= 0) return { long: 0, lat: 0, sliding: false };

  // Hydrostatic drive: a speed controller on the track. With the stick centred it holds the
  // machine still, as a real hydrostatic transmission does on a slope.
  const target = c.brake ? 0 : c.commandedSpeed;
  const driveLimit = c.brake ? Infinity : c.driveLimit;
  const integral = c.brake || !c.integralTime ? 0 : (c.speedIntegral ?? 0) / c.integralTime;
  let long = clampAbs((c.massShare * (target - c.vLong + integral)) / c.speedResponse, driveLimit);

  // Lateral grip behaves like static friction until the limit.
  let lat = (-c.massShare * c.vLat) / c.lateralResponse;

  // Friction ellipse. Within it the track grips; beyond it the belt slides over the snow and
  // kinetic friction acts against the slip velocity (belt speed relative to the ground).
  // This is what lets a skid-steered track turn: the ends of the track slide sideways.
  const maxLong = c.surface.muLongitudinal * N;
  const maxLat = c.surface.muLateral * N;
  let sliding = false;
  if (Math.hypot(long / maxLong, lat / maxLat) > 1) {
    sliding = true;
    const slipLong = c.vLong - target;
    const slipLat = c.vLat;
    const slip = Math.hypot(slipLong, slipLat);
    if (slip > 1e-6) {
      long = clampAbs((-maxLong * slipLong) / slip, driveLimit);
      lat = (-maxLat * slipLat) / slip;
    } else {
      const e = Math.hypot(long / maxLong, lat / maxLat);
      long /= e;
      lat /= e;
    }
  }

  // Motion resistance: snow compaction and track losses, smoothed through zero speed.
  long -= c.surface.rollingResistance * N * Math.tanh(c.vLong / 0.2);
  return { long, lat, sliding };
}

/** Drive force one track can deliver at a ground speed, limited by motor force and engine power. */
export function trackDriveLimit(maxTractiveForce: number, power: number, speed: number): number {
  const perTrackForce = maxTractiveForce / 2;
  const perTrackPower = power / 2;
  return Math.min(perTrackForce, perTrackPower / Math.max(Math.abs(speed), 0.5));
}

/**
 * Left and right track speeds from joystick inputs, as a hydrostatic groomer does it:
 * throttle sets the mean track speed, steer adds a difference. Steering with the throttle
 * centred counter-rotates the tracks for a pivot turn.
 */
export function trackSpeeds(
  throttle: number,
  steer: number,
  maxForward: number,
  maxReverse: number,
  maxSteer: number,
): { left: number; right: number } {
  const v = throttle >= 0 ? throttle * maxForward : throttle * maxReverse;
  // Steering in reverse feels natural when the machine turns the way the stick points.
  const d = steer * maxSteer * (v < -0.1 ? -1 : 1);
  let left = v + d;
  let right = v - d;
  const limit = Math.max(Math.abs(left), Math.abs(right));
  const cap = v >= 0 ? maxForward : maxReverse;
  if (limit > cap) {
    left *= cap / limit;
    right *= cap / limit;
  }
  return { left, right };
}

function clampAbs(x: number, limit: number): number {
  return x > limit ? limit : x < -limit ? -limit : x;
}
