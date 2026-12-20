/**
 * Real-world physical constants. All units are SI: metres, kilograms, seconds, newtons, watts.
 * Babylon's world is left-handed with +Y up; one world unit is one metre.
 */

/** Standard gravity, m/s². */
export const GRAVITY = 9.80665;

/** Fixed physics rate. Vehicle forces are computed once per physics step at this rate. */
export const PHYSICS_HZ = 120;
export const PHYSICS_DT = 1 / PHYSICS_HZ;

/** Air density at sea level, kg/m³ (ISA, 15 °C). */
export const AIR_DENSITY_SEA_LEVEL = 1.225;

/** Atmospheric scale height used for the exponential density approximation, m. */
export const ATMOSPHERE_SCALE_HEIGHT = 8500;

/** Air density at a given elevation above sea level, kg/m³. */
export function airDensity(elevationM: number): number {
  return AIR_DENSITY_SEA_LEVEL * Math.exp(-elevationM / ATMOSPHERE_SCALE_HEIGHT);
}

/**
 * Collision filter bits. Each collider belongs to one layer; raycasts and colliders choose which
 * layers they collide with.
 */
export const Layers = {
  TERRAIN: 1 << 0,
  OBSTACLE: 1 << 1,
  VEHICLE: 1 << 2,
  QUERY: 1 << 3,
} as const;

/**
 * Snow surface properties as a tracked vehicle with grousers sees them.
 *
 * Values are approximations drawn from published traction tests of tracked over-snow vehicles
 * (traction coefficient roughly 0.3 in fresh powder to 0.6–0.7 on well-compacted snow). They are
 * starting points to tune against how a real groomer behaves, not measured data.
 */
export interface SnowSurface {
  readonly id: SurfaceId;
  readonly label: string;
  /** Peak traction coefficient along the track (drive/brake). */
  readonly muLongitudinal: number;
  /** Peak friction coefficient across the track (side slip). */
  readonly muLateral: number;
  /** Motion resistance as a fraction of normal load (compaction + internal track losses). */
  readonly rollingResistance: number;
}

export type SurfaceId = "groomed" | "packed" | "powder" | "ice" | "rock";

export const SURFACES: Readonly<Record<SurfaceId, SnowSurface>> = {
  groomed: { id: "groomed", label: "Groomed", muLongitudinal: 0.62, muLateral: 0.5, rollingResistance: 0.04 },
  packed: { id: "packed", label: "Packed powder", muLongitudinal: 0.52, muLateral: 0.42, rollingResistance: 0.07 },
  powder: { id: "powder", label: "Powder", muLongitudinal: 0.35, muLateral: 0.3, rollingResistance: 0.14 },
  ice: { id: "ice", label: "Ice", muLongitudinal: 0.15, muLateral: 0.12, rollingResistance: 0.02 },
  rock: { id: "rock", label: "Rock", muLongitudinal: 0.65, muLateral: 0.55, rollingResistance: 0.03 },
};
