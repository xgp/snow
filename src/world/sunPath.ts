import { SUN_PATH } from "../config/game";
import { clamp, lerp, smoothstep } from "../util/noise";

/**
 * Where the sun is and what light it gives during the game. Pure functions: `DayCycle` applies
 * the result to the scene.
 */

export type DayPhase = "day" | "dusk" | "dark";

export interface SunState {
  elevationDeg: number;
  azimuthDeg: number;
  phase: DayPhase;
  /** Seconds until sunset (0 once set). */
  toSunset: number;
  /** Seconds of dusk left (the full dusk before sunset, 0 once dark). */
  duskLeft: number;
}

/** Sun position `elapsed` seconds into a game whose sun sets at `sunsetSeconds`. */
export function sunAt(elapsed: number, sunsetSeconds: number, duskSeconds: number, path = SUN_PATH): SunState {
  if (elapsed < sunsetSeconds) {
    const t = elapsed / sunsetSeconds;
    return {
      elevationDeg: lerp(path.startElevation, path.sunsetElevation, t),
      azimuthDeg: lerp(path.startAzimuth, path.sunsetAzimuth, t),
      phase: "day",
      toSunset: sunsetSeconds - elapsed,
      duskLeft: duskSeconds,
    };
  }
  const d = clamp((elapsed - sunsetSeconds) / duskSeconds, 0, 1);
  return {
    elevationDeg: lerp(path.sunsetElevation, path.duskEndElevation, d),
    azimuthDeg: lerp(path.sunsetAzimuth, path.duskEndAzimuth, d),
    phase: d < 1 ? "dusk" : "dark",
    toSunset: 0,
    duskLeft: Math.max(0, sunsetSeconds + duskSeconds - elapsed),
  };
}

/** Relative air mass along the line of sight to the sun (Kasten & Young 1989). */
export function airMass(elevationDeg: number): number {
  const h = Math.max(elevationDeg, -0.5);
  return 1 / (Math.sin((h * Math.PI) / 180) + 0.50572 * Math.pow(h + 6.07995, -1.6364));
}

/**
 * Vertical optical depth of clear mountain air per colour channel. Rayleigh scattering goes as
 * λ⁻⁴, so blue is lost first and the low sun turns orange, then red.
 */
const OPTICAL_DEPTH = { r: 0.07, g: 0.14, b: 0.3 };

export interface Daylight {
  /** Direct sun colour, brightest channel 1. */
  sunColor: { r: number; g: number; b: number };
  /** Direct sun brightness relative to a high sun (luminance of the transmitted light), 0..1. */
  sunLevel: number;
  /** Skylight relative to the game's starting sun, 0..1: the scattering sky, then twilight. */
  skyLevel: number;
  /** Twilight glow left after the scattering sky has gone dark, relative to the start. */
  twilight: number;
  /**
   * Camera exposure. Eyes adapt as the light fades, though not fully: exposure follows skylight
   * to the power -0.6, from 1 at the start up to a limit, so dusk still looks dark.
   */
  exposure: number;
}

/**
 * Brightness of Babylon's Preetham sky for a sun at this elevation, relative to a zenith sun.
 * Same constants as its shader: the sky fades out as the sun nears a zenith angle of 92.3°.
 */
export function scatteringSky(elevationDeg: number): number {
  const zenith = ((90 - elevationDeg) * Math.PI) / 180;
  return Math.max(0, 1 - Math.exp(-(1.611 - zenith) / 1.5));
}

const MAX_EXPOSURE = 3.5;

export function daylight(elevationDeg: number, referenceElevation = SUN_PATH.startElevation): Daylight {
  const m = airMass(elevationDeg);
  const t = (tau: number) => Math.exp(-tau * (m - 1));
  const r = t(OPTICAL_DEPTH.r);
  const g = t(OPTICAL_DEPTH.g);
  const b = t(OPTICAL_DEPTH.b);
  const peak = Math.max(r, g, b);
  // The disc drops below the horizon over about half a degree.
  const disc = smoothstep(-0.6, 0.4, elevationDeg);
  const scattered = scatteringSky(elevationDeg) / scatteringSky(referenceElevation);
  // Civil twilight: the sky keeps a glow the scattering model lacks until the sun is 6° down.
  const glow = 0.06 * smoothstep(-6.5, -1, elevationDeg);
  const skyLevel = Math.min(1, Math.max(scattered, glow));
  return {
    sunColor: { r: r / peak, g: g / peak, b: b / peak },
    sunLevel: (0.2126 * r + 0.7152 * g + 0.0722 * b) * disc,
    skyLevel,
    twilight: Math.max(0, glow - scattered),
    exposure: clamp(Math.pow(Math.max(skyLevel, 1e-3), -0.6), 1, MAX_EXPOSURE),
  };
}
