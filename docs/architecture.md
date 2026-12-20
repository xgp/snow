# Architecture

## Units and frames

Everything is SI: metres, kilograms, seconds, newtons, watts. One Babylon world unit is one metre. The world
is left-handed with +Y up, +Z north (uphill) and +X east. Terrain `y = 0` sits at `WORLD.baseElevation`
(1850 m) above sea level; the HUD and the air-density model add that offset.

The snowcat's local frame has +Z forward, +X right and +Y up. Its origin is on the ground plane under the
middle of the track footprint when the machine rests on flat ground.

## Frame and physics loop

`Game.start()` runs once per rendered frame:

1. `Input.update()` reads keyboard, mouse and gamepad into the two track throttles and the shovel control.
   Throttles move toward the key target at a limited rate and spring back to the centre when released.
2. `SnowCat.update()` moves the shovel, animates the throttle sticks and buttons, and refreshes telemetry.
3. `scene.render()` advances physics in fixed 1/120 s steps (`PHYSICS_HZ`), with an accumulator so the
   simulation rate does not depend on frame rate. Before each step `SnowCat.physicsStep()` computes and
   applies the track forces.
4. Cameras, audio, the day clock, the snow surface, the story and the HUD read the new state.

The Havok plugin is created with `useDeltaForWorldStep = false` and its time step set to the same 1/120 s.
`applyForce` converts force to impulse with the plugin's fixed step, so the two must match.

## Vehicle model

`src/vehicle/trackModel.ts` holds the physics as pure functions; `SnowCat.ts` feeds them from Havok raycasts.

Each track has seven contact points. Every physics step, at each point:

1. **Suspension.** A ray from the road-wheel mount finds the ground. A spring-damper gives the normal load
   `N`. Stiffness comes from the target static sag (8 cm) and damping from a damping ratio (0.45), both in
   `config/snowcat.ts`, so the rates follow mass changes.
2. **Drive.** Groomers have hydrostatic drives: each track's throttle sets its speed, not its torque
   (`trackCommand`: up to 25 km/h forward, 4 m/s back). The commanded speed ramps at a limited rate
   (`slewToward`). A PI speed controller pushes the contact's ground speed toward the commanded belt speed;
   its integral never aims past top speed. The force is capped by motor force and by engine power
   (`F ≤ P / v`) per track. With the throttles centred the drive holds the machine still on a slope, as a real
   one does.
3. **Motion resistance.** A fraction of `N` that depends on the snow (compaction, track losses).
4. **Lateral grip.** Resists side slip like static friction.
5. **Friction ellipse.** The combined force is limited by `μ·N` for the surface under the contact. Past the
   limit the contact slides and kinetic friction acts against the slip velocity. This is what makes
   skid-steering work: the track ends slide sideways while the middle drives.

Surfaces and their friction values are in `config/physics.ts`. They are approximations from published
traction tests of tracked over-snow vehicles and are meant to be tuned.

**Loose snow.** The contacts ride on the settled base layer of the play run's snow (`SNOW.baseDepth`), not on
top of loose snow: loose snow bears only about 5 kPa (`SNOW.looseBearing`), less than the tracks' ground
pressure, so `snowSupportedLoad` lets the tracks sink through mounds and piles to the base. Without this, a
terrace cut by the shovel lifted the tracks, pitched the nose up, raised the shovel edge and fed back into a
wheelie.

**Shovel load.** Snow carried on the shovel drags along the ground (`shovelResistance`, friction coefficient
`SNOW.pileFriction`), applied at the shovel's centre.

The hull, tracks and shovel also have box colliders (in the same body) so the machine stops against
trees and buildings and bottoms out on its tracks if the suspension is overloaded.

Havok takes moments of inertia **per unit mass**. `boxInertia()` returns kg·m², so `SnowCat` divides by
mass before passing them in.

## Terrain

`TerrainData` (pure, no Babylon) builds the heightfield:

1. A natural mountain from domain-warped noise: a concave alpine profile, a bowl between flanking ridges,
   rolling landforms, ridged crests higher up, and small bumps.
2. The base area is graded flat.
3. Five trails are laid out from the upper mountain to the base.
4. The groomed surface is a low-pass filtered copy of the terrain. Every trail is cut into this same surface,
   so trails that cross or merge meet with no steps.
5. Each trail is rated green, blue or black from its steepest pitch.

The render mesh and the Havok triangle-mesh collider are built from the same grid with the same triangle
split, and `heightAt()` interpolates on that split, so the game logic, the visuals and the physics agree.

## Play run and snow

`TerrainData` takes an optional `playRun` (`WORLD.playRun`): a straight run with a fixed pitch profile
(`steepness`, cosine-interpolated) cut into the mountain, flat across, with scenery trails bent away from it.
`Forest` walls it in with rows of trees and an invisible fence of box colliders on both sides and at both
ends.

`world/snowField.ts` (pure) holds the snow as a depth grid over the run (`SNOW.cell`, 0.5 m):

- `fillBase` lays the settled base layer; `scatterMounds` places the mounds from a seeded random generator,
  with flanks no steeper than `SNOW.moundMaxSlope`; `addMound` adds a raised-cosine mound.
- `shovelStep(edge, capacity)` is called each physics step with the shovel's cutting edge in world space. It
  scrapes snow above the edge onto the shovel, fills nodes below the edge from what it carries (deepest gap
  first), spills anything past `capacity` beyond the shovel ends, and slumps steep piles to the angle of
  repose. Snow volume is conserved.
- `smoothFraction` scores the run: the area is split into `SNOW.smoothCell` squares, and a square is smooth
  when its mean snow surface is within `SNOW.smoothTolerance` of the mean of the squares within
  `SNOW.smoothRadius` of it. A summed-area table keeps this cheap.

`world/SnowSurface.ts` renders the grid as chunk meshes, rebuilds only the chunks the shovel touched, and
re-scores the run four times a second.

## Day cycle

`world/sunPath.ts` (pure) gives the sun's elevation and azimuth for a time into the game: it falls from
`SUN_PATH.startElevation` (14°) to 0° at the chosen sunset time, then to `SUN_PATH.duskEndElevation` (−6°)
over the dusk grace period. `daylight()` turns elevation into sun colour and brightness from the air mass
(Kasten–Young) and per-channel optical depths, a skylight level that follows Babylon's Preetham sky with a
civil-twilight glow, and a camera exposure for eyes partly adapting to the dark.

`world/DayCycle.ts` is the game clock. It moves the sun through `Environment.setSun()`, sets exposure,
re-bakes the sky probe every `SUN_PATH.probeRefreshSeconds`, and emits `sun:set` and `dusk:over`.

## Story

`story/Story.ts` holds `GroomingStory`: briefing (start screen and difficulty choice), grooming, dusk and
result. It wins as soon as `smoothFraction` reaches `GAME.smoothTarget` and loses on `dusk:over`. The play
again button resets the snow, the snowcat, the headlights and the clock through `StoryContext.resetRun()`
and returns to the start screen.

## Rendering

- `Environment`: Preetham sky material on a skybox, captured by a reflection probe into
  `scene.environmentTexture`. Real-time filtering on every PBR material turns that probe into diffuse and
  specular skylight. Cascaded shadow maps from the sun, and exponential fog.
- `Game.createPostProcessing`: HDR pipeline with ACES tone mapping, bloom, MSAA (FXAA on low), sharpen,
  vignette and grain.
- Quality presets in `config/world.ts` scale terrain resolution, shadow maps, tree count and MSAA.

## Replacing procedural art

Everything visible is generated in code so the project runs with no assets. To raise fidelity:

| Stand-in                      | Where                         | Replace with                                     |
| ----------------------------- | ----------------------------- | ------------------------------------------------ |
| Snowcat built from boxes      | `vehicle/SnowCatModel.ts`     | glTF under `public/assets/models/`; parent it to `root` and point `shovel` and the throttle sticks at its nodes |
| Spruce from cones             | `world/Forest.ts`             | glTF tree; placement and colliders stay the same |
| Generated snow normal map     | `world/Terrain.ts`            | Scanned snow albedo/normal/roughness textures    |
| Synthesised engine sound      | `audio/EngineAudio.ts`        | Recorded diesel loops; keep `update(rpm, load, speed)` |

Load glTF with `@babylonjs/loaders` (already a dependency): `ImportMeshAsync("/assets/models/snowcat.glb", scene)`.

## Not built yet

These are natural next steps; none is needed for the current sandbox.

- **Tiller and corduroy**: a grid that records where a tiller has been, driving a corduroy texture and the
  surface type (`TerrainData.surfaceAt` is the hook).
- **Winch**: real groomers winch up the steepest pitches; a Havok distance constraint to an anchor would do it.
- **Terrain chunks and LOD**: the terrain is one mesh; split it to scale past 2 km.
- **Track ruts**: the tracks do not yet press the snow grid.
