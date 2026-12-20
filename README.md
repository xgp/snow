# Snow

A first-person snow groomer game that runs in the browser, built on [Babylon.js](https://www.babylonjs.com/) with
[Havok](https://doc.babylonjs.com/features/featuresDeepDive/physics/havokPlugin) physics.

You drive a 9.6-tonne hydrostatic snowcat from the driver's seat across a procedurally generated ski mountain.
The aim is realism: physically based rendering, a physical sky, and vehicle physics in SI units with Earth
gravity, real snow friction, engine power limits and suspension.

The storyline is still to come. The project is a working sandbox with a clear place for it (see
[Adding the story](#adding-the-story)).

## Running it

Requires Node.js 20 or later.

```sh
npm install
npm run dev        # http://localhost:5173
```

| Command             | What it does                              |
| ------------------- | ----------------------------------------- |
| `npm run dev`       | Dev server with hot reload                |
| `npm run build`     | Type-check and build to `dist/`           |
| `npm run preview`   | Serve the production build                |
| `npm test`          | Unit tests (physics model, terrain)       |
| `npm run typecheck` | TypeScript only                           |

URL options: `?quality=low|medium|high` (default `medium`) and `?webgpu` to use WebGPU where supported.

## Controls

| Key           | Action                                                    |
| ------------- | --------------------------------------------------------- |
| W / S         | Joystick forward / back: sets track speed                 |
| A / D         | Steer; with the stick centred the tracks counter-rotate   |
| Space         | Parking brake                                             |
| Q / E         | Lower / raise the blade                                   |
| R             | Tiller on / off                                           |
| L             | Work lights                                               |
| N             | Cycle snowfall                                            |
| Mouse         | Look around (click to capture the mouse, Esc to release)  |
| C             | Cab view / outside view                                   |
| T             | Recover at the base area                                  |
| H             | Help                                                      |
| F1            | Babylon inspector (development)                           |

A gamepad works too: left stick drives, right stick looks, triggers move the blade.

## What is in the box

- **Mountain**: 2 × 2 km of procedural terrain with about 600 m of vertical relief, five groomed runs cut into
  it, a graded base area with the groomer garage, trail-edge poles, and several thousand snow-loaded spruce
  with trunk colliders. Steep faces past 48° show bare rock.
- **Snowcat**: one Havok rigid body with realistic mass and inertia, riding on 14 raycast track contacts. Each
  contact has a spring-damper, a hydrostatic speed controller, motion resistance, and a friction ellipse whose
  limits depend on the snow under it (groomed, packed, powder, ice, rock). It holds on slopes, slides when
  grip runs out, skid-steers, and can roll over.
- **Rendering**: PBR materials, a Preetham scattering sky baked into the scene's image-based lighting,
  cascaded sun shadows, altitude fog, ACES tone mapping, bloom, MSAA and film grain.
- **Cab view**: the driver's head moves with the machine, sways against acceleration and picks up engine
  vibration. The instrument cluster shows speed, rpm, heading, elevation, pitch, roll and surface.
- **Sound**: synthesised diesel and track noise that follow engine speed and load.
- **Weather**: falling snow at real snowflake fall speeds, with visibility dropping as it gets heavier.

All art is procedural, so the project runs with no asset files. See [docs/architecture.md](docs/architecture.md)
for how to swap in real models and textures.

## Adding the story

The storyline goes in `src/story/`. A story is a list of `Chapter`s: each one starts, updates every frame, and
says when it is complete. Chapters read the world through a `StoryContext` (the snowcat's telemetry, the
terrain and its trails) and talk to the player through events such as `story:message`, so story code never
has to change physics or rendering. `FreeRoam` is the placeholder chapter.

## Layout

```
src/
  main.ts              entry point, loading screen
  core/                Game (engine, scene, loop), Input, Events
  config/              physical constants, snowcat spec, world and quality settings
  world/               terrain data and mesh, sky and lighting, forest, props, weather
  vehicle/             SnowCat physics, track force model, visual model, cameras
  audio/               engine sound
  ui/                  HUD and its stylesheet
  story/               storyline hooks
  util/                noise and maths
test/                  Vitest unit tests
docs/                  design notes
public/assets/         place for real models, textures and audio
```
