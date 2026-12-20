/** Rules of the game: time, the win condition and the snow to groom. All SI units. */

import { SNOWCAT } from "./snowcat";

export type DifficultyId = "easy" | "normal" | "hard" | "custom";

export interface Difficulty {
  readonly id: DifficultyId;
  readonly label: string;
  /** Time from the start until the sun is down, s. */
  readonly sunsetSeconds: number;
}

/** Start-screen presets. The story's figure is 3 minutes; the others moderate the difficulty. */
export const DIFFICULTIES: readonly Difficulty[] = [
  { id: "easy", label: "Easy", sunsetSeconds: 300 },
  { id: "normal", label: "Normal", sunsetSeconds: 180 },
  { id: "hard", label: "Hard", sunsetSeconds: 120 },
];

export const GAME = {
  /** Fraction of the run that must be smooth to win. */
  smoothTarget: 0.95,
  /** After sunset there is this much dusk to finish by headlight, s. */
  duskGraceSeconds: 20,
};

/**
 * Sun path over the game. Late afternoon in mid-winter at about 46° N: the sun sets in the
 * south-west, so it moves along the horizon as well as down. Civil dusk ends when the sun is
 * 6° below the horizon.
 */
export const SUN_PATH = {
  startElevation: 14,
  sunsetElevation: 0,
  duskEndElevation: -6,
  startAzimuth: 222,
  sunsetAzimuth: 236,
  duskEndAzimuth: 242,
  /** How often the sky's reflection probe is re-rendered while the sun moves, s. */
  probeRefreshSeconds: 2,
};

/** Angle of repose of loose snow, degrees (about 35–40°). Snow the shovel disturbs slumps to it. */
const REPOSE_DEG = 35;
/**
 * A blade's rated capacity is the wedge of material at its angle of repose against the face
 * (about 5.5 m³ here). Cohesive snow heaps well above the blade and rolls ahead of it, so a
 * groomer pushes several times that before snow spills round the ends. The multiple is tuned for
 * play: at the rated figure a big mound spills into windrows taller than itself.
 */
const ratedCapacity = (SNOWCAT.shovel.width * SNOWCAT.shovel.height ** 2) / (2 * Math.tan((REPOSE_DEG * Math.PI) / 180));
const shovelCapacity = ratedCapacity * 3.6;

export const SNOW = {
  /** Snow grid spacing, m. */
  cell: 0.5,
  /** Loose snow covering the whole run, m. */
  baseDepth: 0.25,
  /** The snow grid reaches this far beyond the run's edges and ends, under the tree wall, m. */
  margin: 2.5,
  /** Settled loose snow is 200–400 kg/m³; mounds pushed up by wind and plows sit near the top. */
  density: 350,
  /**
   * Pressure loose snow (mounds, spill, spread snow: anything above the settled base layer)
   * bears before it gives way under a track, Pa. Freshly heaped snow bears about 1–10 kPa, less
   * than this groomer's 9.4 kPa track pressure, so the tracks sink through loose snow to the
   * settled base instead of climbing onto it. The base layer bears the machine like ground.
   */
  looseBearing: 5_000,
  reposeSlope: Math.tan((REPOSE_DEG * Math.PI) / 180),
  /** Friction of a snow pile sliding over snow, pushed by the shovel (snow on snow ≈ 0.3–0.5). */
  pileFriction: 0.45,
  shovelCapacity,
  /**
   * Smoothness: squares of this size, m, compared with the mean within `smoothRadius` squares
   * (a 9 m neighbourhood, wide enough that a whole mound stands out from its surroundings).
   */
  smoothCell: 1,
  smoothRadius: 4,
  /** A square is smooth when within this of its surroundings, m. */
  smoothTolerance: 0.1,
  /** Mounds stay this far inside the run's edges and ends, m. */
  moundInset: { side: 3, bottom: 15, top: 6 },
  /**
   * Mound flanks are no steeper than this (rise over run), so a mound's radius grows with its
   * height. Wind-packed drifts and plowed-up piles are cohesive and stand at 50° and more, much
   * steeper than loose snow's angle of repose.
   */
  moundMaxSlope: Math.tan((52 * Math.PI) / 180),
  /**
   * Counts are the difficulty knob for the snow: tuned so a good route reaches the target in
   * about 150 s, leaving Normal (180 s plus dusk) winnable but tight.
   */
  mounds: {
    seed: 2024,
    small: { count: 22, height: [0.3, 0.7], radius: [1.6, 2.4] },
    big: { count: 12, height: [1.2, 2.5], radius: [3, 3.6] },
  },
} as const;

/** `?sunset=<seconds>` overrides the sunset time, for testing and custom games. */
export function readSunsetOverride(): number | null {
  const v = Number(new URLSearchParams(window.location.search).get("sunset"));
  return Number.isFinite(v) && v > 0 ? v : null;
}
