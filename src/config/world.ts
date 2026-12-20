/** World layout and rendering settings. */

export type Quality = "low" | "medium" | "high";

export interface QualityPreset {
  /** Terrain grid samples per side (render mesh and physics collider). */
  terrainSamples: number;
  shadowMapSize: number;
  shadowCascades: number;
  treeCount: number;
  msaaSamples: number;
  hardwareScaling: number;
}

export const QUALITY_PRESETS: Readonly<Record<Quality, QualityPreset>> = {
  low: { terrainSamples: 257, shadowMapSize: 1024, shadowCascades: 2, treeCount: 2500, msaaSamples: 1, hardwareScaling: 1.5 },
  medium: { terrainSamples: 513, shadowMapSize: 2048, shadowCascades: 3, treeCount: 6000, msaaSamples: 4, hardwareScaling: 1 },
  high: { terrainSamples: 1025, shadowMapSize: 4096, shadowCascades: 4, treeCount: 12000, msaaSamples: 4, hardwareScaling: 1 },
};

export const WORLD = {
  /** Seed for every procedural generator. Same seed, same mountain. */
  seed: 1337,
  /** Side length of the square terrain, m. */
  terrainSize: 2048,
  /** Vertical relief from base area to summit, m. */
  relief: 620,
  /** Elevation of terrain y = 0 above sea level, m. Used for HUD altitude and air density. */
  baseElevation: 1850,
  /** Slope above which snow does not hold and rock shows, degrees. */
  rockSlopeDeg: 48,
  /** Elevation (terrain y) where trees thin out to nothing. */
  treeLine: 520,

  /**
   * The run the player grooms: a straight strip up the fall line in the middle of the bowl, walled
   * by trees. 400 m × 45 m is about what a groomer can cover in a few minutes at up to 25 km/h.
   */
  playRun: {
    /** Centreline x and bottom z, m. Chosen where the hill averages about 10°. */
    x: 0,
    zBottom: -200,
    length: 400,
    width: 45,
    /**
     * Relative steepness from bottom to top at evenly spaced points. The run drops as much as the
     * hill does over its length; these values only share that drop out into flatter benches and
     * steeper pitches. Groomed pistes top out near 30° (black-run steepness).
     */
    steepness: [0.2, 0.25, 1.4, 2.7, 1.9, 0.35, 0.25, 0.8, 2.8, 2.5, 0.6, 0.3],
  },

  sun: {
    /** Degrees above the horizon. */
    elevation: 28,
    /** Compass bearing of the sun, degrees clockwise from north (+Z). */
    azimuth: 160,
    /** Illuminance scale for the directional light. */
    intensity: 4.0,
  },

  fog: {
    density: 0.00028,
    color: { r: 0.74, g: 0.8, b: 0.9 },
  },
} as const;

export function readQuality(): Quality {
  const q = new URLSearchParams(window.location.search).get("quality");
  return q === "low" || q === "high" ? q : "medium";
}
