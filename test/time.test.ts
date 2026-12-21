import { describe, expect, it } from "vitest";
import { formatTime } from "../src/util/time";

describe("formatTime", () => {
  it("rounds countdowns up so the clock only reads 0:00 when time is out", () => {
    expect(formatTime(0.2)).toBe("0:01");
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(179.4)).toBe("3:00");
  });

  it("rounds elapsed time down", () => {
    expect(formatTime(35.0, "elapsed")).toBe("0:35");
    expect(formatTime(35.004, "elapsed")).toBe("0:35");
    expect(formatTime(149.9, "elapsed")).toBe("2:29");
  });

  it("never shows negative time", () => {
    expect(formatTime(-3)).toBe("0:00");
    expect(formatTime(-3, "elapsed")).toBe("0:00");
  });
});
