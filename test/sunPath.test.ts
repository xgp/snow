import { describe, expect, it } from "vitest";
import { SNOW, SUN_PATH } from "../src/config/game";
import { SNOWCAT } from "../src/config/snowcat";
import { GRAVITY } from "../src/config/physics";
import { snowSupportedLoad } from "../src/vehicle/trackModel";
import { daylight, sunAt } from "../src/world/sunPath";

describe("sun path", () => {
  it("sets at the chosen time and ends dusk after the grace period", () => {
    const start = sunAt(0, 180, 20);
    expect(start.elevationDeg).toBeCloseTo(SUN_PATH.startElevation, 5);
    expect(start.phase).toBe("day");
    expect(start.toSunset).toBeCloseTo(180, 5);

    const sunset = sunAt(180, 180, 20);
    expect(sunset.elevationDeg).toBeCloseTo(SUN_PATH.sunsetElevation, 5);

    const dusk = sunAt(190, 180, 20);
    expect(dusk.phase).toBe("dusk");
    expect(dusk.duskLeft).toBeCloseTo(10, 5);
    expect(dusk.elevationDeg).toBeLessThan(0);

    expect(sunAt(201, 180, 20).phase).toBe("dark");
  });

  it("goes down steadily", () => {
    let last = Infinity;
    for (let t = 0; t <= 200; t += 5) {
      const e = sunAt(t, 180, 20).elevationDeg;
      expect(e).toBeLessThan(last);
      last = e;
    }
  });
});

describe("daylight", () => {
  it("is dimmer and redder as the sun sinks", () => {
    const high = daylight(14);
    const low = daylight(3);
    expect(low.sunLevel).toBeLessThan(high.sunLevel);
    expect(low.skyLevel).toBeLessThan(high.skyLevel);
    expect(low.sunColor.b / low.sunColor.r).toBeLessThan(high.sunColor.b / high.sunColor.r);
  });

  it("has no direct sun after sunset, and only a faint sky at the end of dusk", () => {
    expect(daylight(-2).sunLevel).toBe(0);
    expect(daylight(-6).skyLevel).toBeLessThan(0.05);
    expect(daylight(SUN_PATH.startElevation).skyLevel).toBeCloseTo(1, 5);
  });

  it("raises exposure as it gets dark, within limits", () => {
    expect(daylight(SUN_PATH.startElevation).exposure).toBeCloseTo(1, 5);
    expect(daylight(0).exposure).toBeGreaterThan(daylight(8).exposure);
    expect(daylight(-6).exposure).toBeLessThanOrEqual(3.5);
  });
});

describe("loose snow under the tracks", () => {
  it("cannot carry the snowcat, so the tracks sink to the settled base", () => {
    const footprint = 2 * SNOWCAT.tracks.width * SNOWCAT.tracks.contactLength;
    expect(SNOW.looseBearing * footprint).toBeLessThan(SNOWCAT.mass * GRAVITY);
  });

  it("supports at most the loose-snow cap until the base takes the load", () => {
    expect(snowSupportedLoad(50_000, 0, 2_000)).toBe(2_000);
    expect(snowSupportedLoad(50_000, 8_000, 2_000)).toBe(8_000);
    expect(snowSupportedLoad(1_000, 0, 2_000)).toBe(1_000);
  });
});
