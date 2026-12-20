# Architecture

## Units and frames

Everything is SI: metres, kilograms, seconds, newtons, watts. One Babylon world unit is one metre. The world
is left-handed with +Y up, +Z north (uphill) and +X east. Terrain `y = 0` sits at `WORLD.baseElevation`
(1850 m) above sea level; the HUD and the air-density model add that offset.

The snowcat's local frame has +Z forward, +X right and +Y up. Its origin is on the ground plane under the
middle of the track footprint when the machine rests on flat ground.

## Frame and physics loop

`Game.start()` runs once per rendered frame:

1. `Input.update()` reads keyboard, mouse and gamepad into joystick-like controls.
2. `SnowCat.update()` animates the blade and tiller and refreshes telemetry.
3. `scene.render()` advances physics in fixed 1/120 s steps (`PHYSICS_HZ`), with an accumulator so the
   simulation rate does not depend on frame rate. Before each step `SnowCat.physicsStep()` computes and
   applies the track forces.
4. Cameras, audio, story and HUD read the new state.

The Havok plugin is created with `useDeltaForWorldStep = false` and its time step set to the same 1/120 s.
`applyForce` converts force to impulse with the plugin's fixed step, so the two must match.

## Vehicle model

`src/vehicle/trackModel.ts` holds the physics as pure functions; `SnowCat.ts` feeds them from Havok raycasts.

Each track has seven contact points. Every physics step, at each point:

1. **Suspension.** A ray from the road-wheel mount finds the ground. A spring-damper gives the normal load
   `N`. Stiffness comes from the target static sag (8 cm) and damping from a damping ratio (0.45), both in
   `config/snowcat.ts`, so the rates follow mass changes.
2. **Drive.** Groomers have hydrostatic drives: the joystick sets track speed, not torque. A PI speed
   controller pushes the contact's ground speed toward the commanded belt speed. The force is capped by motor
   force and by engine power (`F ≤ P / v`) per track. With the stick centred the drive holds the machine
   still on a slope, as a real one does.
3. **Motion resistance.** A fraction of `N` that depends on the snow (compaction, track losses).
4. **Lateral grip.** Resists side slip like static friction.
5. **Friction ellipse.** The combined force is limited by `μ·N` for the surface under the contact. Past the
   limit the contact slides and kinetic friction acts against the slip velocity. This is what makes
   skid-steering work: the track ends slide sideways while the middle drives.

Surfaces and their friction values are in `config/physics.ts`. They are approximations from published
traction tests of tracked over-snow vehicles and are meant to be tuned.

The hull, tracks, blade and tiller also have box colliders (in the same body) so the machine stops against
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
| Snowcat built from boxes      | `vehicle/SnowCatModel.ts`     | glTF under `public/assets/models/`; parent it to `root` and point `blade` and `tillerDrum` at its nodes |
| Spruce from cones             | `world/Forest.ts`             | glTF tree; placement and colliders stay the same |
| Generated snow normal map     | `world/Terrain.ts`            | Scanned snow albedo/normal/roughness textures    |
| Synthesised engine sound      | `audio/EngineAudio.ts`        | Recorded diesel loops; keep `update(rpm, load, speed)` |

Load glTF with `@babylonjs/loaders` (already a dependency): `ImportMeshAsync("/assets/models/snowcat.glb", scene)`.

## Not built yet

These are natural next steps; none is needed for the current sandbox.

- **Grooming state**: a grid that records where the tiller has been, driving a corduroy texture and the
  surface type (`TerrainData.surfaceAt` is the hook).
- **Winch**: real groomers winch up the steepest pitches; a Havok distance constraint to an anchor would do it.
- **Terrain chunks and LOD**: the terrain is one mesh; split it to scale past 2 km.
- **Time of day**: `Environment.refreshSky()` re-bakes lighting after the sun moves.
- **Snow deformation**: track ruts and blade berms.
