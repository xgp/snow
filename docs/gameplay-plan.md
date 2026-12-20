# Gameplay plan: groom the slope before dark

Approved plan for turning the scaffold into the game. Story: it is late afternoon, the player sits in a
tracked snowcat at the bottom of a snow-covered slope with small and big mounds on it, and must make the
slope smooth for skiers before the sun goes down.

## Decisions

- Throttles spring back. E/C drive the right track forward/backward while held; Q/Z the left. Release
  stops that track (with realistic ramp, not instant). Steering is only via the throttles; A/D, arrows and
  Space-brake are removed. Gamepad: left/right stick Y are the left/right throttles.
- Tracked snowcat stays. The front blade is called the shovel: yellow, with teeth.
- The full mountain stays as scenery; play happens on one run of about 400 m x 45 m.
- Win: 95% of the run is smooth (configurable in `src/config/`).
- Time: sunset over a configurable duration (start-screen presets Easy 5 min, Normal 3 min, Hard 2 min;
  `?sunset=<seconds>` override), then a dusk grace period (~20 s, configurable).
- Kept extras: chase camera (moved to V), engine audio, snowfall toggle (N). Tiller removed.

## Steps

### 1. Controls and driving
- Keys: Q/Z left throttle, E/C right throttle, W/S shovel up/down (slow, about 0.2 m/s), X headlights,
  V camera, N snowfall, T reset, H help, F1 inspector.
- Replace `trackSpeeds(throttle, steer)` with per-track commands from the two throttles.
- Top speed 25 km/h (`maxSpeedForward` 6.94 m/s).
- Remove the tiller (key, model parts, HUD field, events).
- Tests: each key drives its own track; opposite keys pivot; 25 km/h cap; release stops the track.

### 2. Play run on the full mountain
- Pick one run as the play run, ~400 m x 45 m, with flatter and steeper sections, max about 30°.
- Continuous tree wall down both sides, plus a line across top and bottom; colliders joined so the cat
  cannot squeeze between trunks.
- Cat starts at the bottom of the run facing uphill. Keep load time about where it is.
- Tests: slope varies along the run and stays under ~30°.

### 3. Pushable snow (`world/snowField.ts`, pure)
- Snow depth grid at 0.5 m over the play run; small mounds 0.3-0.7 m and big 1.2-2.5 m from a fixed seed.
- Shovel rule per physics step: snow above the shovel's bottom edge is scraped up and carried; carried snow
  fills low cells the shovel passes; overflow spills off the shovel ends. Volume is conserved.
- Resistance force on the cat proportional to carried load.
- Track contacts take ground height as terrain height + snow depth (do not rebuild the Havok mesh). Trees
  and the garage still collide through Havok.
- Rendering: snow surface mesh over the run, updating only dirty regions.
- Smoothness: a 1 m cell is smooth when within 10 cm of its surrounding surface; report % of run cells.
- Tests: volume conservation; a pass at fixed shovel height leaves a flat surface; smoothness on known
  layouts.

### 4. Sunset clock (`world/DayCycle.ts`)
- Sun from ~14° elevation to 0° over the chosen duration, then the dusk grace period.
- Sun dims and warms, sky reddens and darkens, environment probe refreshed every couple of seconds.
- Dusk is dark enough that the headlights matter. Check the frame rate in a browser.

### 5. Story cycle (`src/story/`)
- Start screen (story text, difficulty) -> grooming (win immediately at target %) -> dusk warning ("Sun's
  down, finish by headlight") -> result screen (won/lost, % smooth, time left, Play again).
- Play again resets snow, cat and clock.
- Events on `EventBus`: sunset, dusk over, smoothness changed, game won, game lost. Replace `FreeRoam`.

### 6. Cab and shovel visuals
- White interior, black seat, no driver body drawn.
- Windscreen across the full front, no front posts, lower dashboard and hood.
- Right side: two white throttle sticks with red handles, tilting with each track's throttle.
- Left side: two rounded rectangular yellow buttons with shovel up/down icons, lit while W/S is held.
- Yellow toothed shovel visible from the seat.

### 7. HUD, docs, verification
- HUD: sunset countdown with sun dial (switching to the dusk countdown), % smooth bar with target marked,
  left/right throttle bars, shovel height.
- Update help panel, README and `docs/architecture.md`.
- Play full runs in a browser at each difficulty; tune mound count so Normal is winnable but tight.

Order: 1, 2, 4, 6 are independent; 3 after 2; then 5; then 7. Tests and type-check pass after each step.
