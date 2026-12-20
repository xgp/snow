import { GRAVITY } from "./physics";

/**
 * Specification of the player's snow groomer. Figures are in the range of current full-size
 * hydrostatic groomers (9–13 t, 250–400 kW, about 20–25 km/h top speed); no specific model.
 *
 * Vehicle-local frame: +Z forward, +X right, +Y up. The origin sits on the ground plane under
 * the middle of the track footprint when the vehicle rests on flat ground.
 */
export const SNOWCAT = {
  /** Operating mass with shovel, fuel and driver, kg. */
  mass: 9600,
  /** Centre of mass in the local frame, m. About mid-track: the front shovel balances the rear engine. */
  centerOfMass: { x: 0, y: 1.05, z: 0 },
  /** Bounding dimensions used to approximate the inertia tensor, m. */
  inertiaBox: { width: 4.0, height: 2.4, length: 6.0 },

  engine: {
    /** Rated power, W. */
    power: 300_000,
    idleRpm: 800,
    ratedRpm: 1900,
    cylinders: 6,
  },

  drive: {
    /** Hydrostatic top speed forward / reverse, m/s. 25 km/h is the story's figure and the top of the range for groomers. */
    maxSpeedForward: 25 / 3.6,
    /** Reverse is slower on hydrostatic groomers, roughly 15 km/h. */
    maxSpeedReverse: 4.0,
    /** Maximum tractive force the hydrostatic motors can produce across both tracks, N. */
    maxTractiveForce: 90_000,
    /** Time constant of the hydrostatic speed controller, s. Smaller is stiffer. */
    speedResponse: 0.35,
    /** Integral time of the speed controller, s: removes creep when holding on a slope. */
    integralTime: 0.8,
    /** Anti-windup limit on the integrated speed error, m. */
    integralLimit: 3,
    /** Time constant of lateral grip before the track slides, s. */
    lateralResponse: 0.06,
    /** Pump slew rate: how fast the commanded track speed follows its throttle, (m/s)/s. */
    commandSlew: 4.0,
  },

  tracks: {
    /** Centre-to-centre distance between the two tracks, m. */
    gauge: 2.8,
    /** Track belt width, m. */
    width: 1.25,
    /** Length of track in contact with the ground, m. */
    contactLength: 4.0,
    /** Ground contact rays per track. */
    contactsPerTrack: 7,
  },

  suspension: {
    /** Height of the road-wheel mounts above the ground at rest, m. */
    mountHeight: 0.6,
    /** Static compression under the vehicle's own weight, m. */
    staticSag: 0.08,
    /** Extension available below the rest position, m. */
    droop: 0.22,
    /** Fraction of critical damping. */
    dampingRatio: 0.45,
  },

  aero: {
    dragCoefficient: 1.1,
    frontalArea: 9.5, // m²
  },

  /** Driver's eye position in the local frame, m. Groomers have a centre seat. */
  driverEye: { x: 0, y: 2.62, z: 0.55 },

  /**
   * Front shovel (a groomer's blade). Heights are of the cutting edge (the tooth tips) in the
   * vehicle frame, where y = 0 is the snow under the tracks. Groomer blades are 5–6 m wide.
   */
  shovel: {
    width: 5.4,
    /** Height of the blade face, m. */
    height: 1.2,
    /** Cutting edge position ahead of the track centre, m. */
    edgeZ: 3.6,
    /** Lowest and highest cutting edge height, m. Below zero the shovel digs. */
    minEdge: -0.2,
    maxEdge: 0.9,
    /** Edge height at the start: carried just clear of the snow. */
    startEdge: 0.25,
    /** Hydraulic lift speed, m/s. The story asks for a slow shovel. */
    raiseSpeed: 0.2,
  },
} as const;

/** Spring and damper rates per contact point, derived from mass and target sag. */
export function suspensionRates(spec = SNOWCAT): { stiffness: number; damping: number; restLength: number } {
  const contacts = spec.tracks.contactsPerTrack * 2;
  const loadPerContact = (spec.mass * GRAVITY) / contacts;
  const stiffness = loadPerContact / spec.suspension.staticSag;
  const sprungMassPerContact = spec.mass / contacts;
  const damping = 2 * spec.suspension.dampingRatio * Math.sqrt(stiffness * sprungMassPerContact);
  const restLength = spec.suspension.mountHeight + spec.suspension.staticSag;
  return { stiffness, damping, restLength };
}

/** Principal moments of inertia for a solid box approximation, kg·m². */
export function boxInertia(spec = SNOWCAT): { x: number; y: number; z: number } {
  const { width: w, height: h, length: l } = spec.inertiaBox;
  const m = spec.mass;
  return {
    x: (m / 12) * (h * h + l * l),
    y: (m / 12) * (w * w + l * l),
    z: (m / 12) * (w * w + h * h),
  };
}
