/**
 * Format seconds as m:ss.
 *
 * Countdowns round up, so the clock shows 0:01 until time has really run out and never reads 0:00
 * while there is still time left. Elapsed times round down, so a 35.0 s game reads 0:35 even when
 * the frame that ended it landed a few milliseconds later.
 */
export function formatTime(seconds: number, mode: "countdown" | "elapsed" = "countdown"): string {
  const s = Math.max(0, mode === "countdown" ? Math.ceil(seconds) : Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
