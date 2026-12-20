# Snow

A first-person snow groomer game that runs in the browser, built on [Babylon.js](https://www.babylonjs.com/) with
[Havok](https://doc.babylonjs.com/features/featuresDeepDive/physics/havokPlugin) physics.

It is late afternoon. You sit in a 9.6-tonne snowcat at the bottom of a ski run that is covered in mounds of
snow, some small and some big. Use the yellow shovel on the front to level them and make the run smooth for
the skiers before the sun goes down. When the sun sets you have a short dusk to finish by headlight; then it
is too dark to work.

The aim is realism: physically based rendering, a physical sky that dims and reddens as the sun sinks, and
vehicle physics in SI units with Earth gravity, real snow friction, engine power limits and suspension.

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
| `npm test`          | Unit tests (physics, terrain, snow)       |
| `npm run typecheck` | TypeScript only                           |

URL options: `?quality=low|medium|high` (default `medium`), `?webgpu` to use WebGPU where supported, and
`?sunset=<seconds>` to add a custom sunset time to the difficulty choices.

## Playing

The start screen sets the difficulty: how long the sun takes to set.

| Difficulty | Sun takes |
| ---------- | --------- |
| Easy       | 5:00      |
| Normal     | 3:00      |
| Hard       | 2:00      |

You win when 95% of the run is smooth. The bar at the top of the screen shows progress against that target,
next to the time left until sunset. A square metre of the run counts as smooth when its snow surface is within
10 cm of the average around it. These values are in `src/config/game.ts`.

## Controls

The snowcat steers like a real groomer: each track has its own throttle. Push both to drive straight, one
to turn, or one forward and one back to spin on the spot. The throttles spring back to the centre when you
let go, and the tracks stop.

| Key           | Action                                                    |
| ------------- | --------------------------------------------------------- |
| Q / Z         | Left track forward / reverse                              |
| E / C         | Right track forward / reverse                             |
| W / S         | Raise / lower the shovel (slowly)                         |
| X             | Headlights                                                |
| V             | Cab view / outside view                                   |
| N             | Cycle snowfall                                            |
| Mouse         | Look around (click to capture the mouse, Esc to release)  |
| T             | Recover at the bottom of the run                          |
| H             | Help                                                      |
| F1            | Babylon inspector (development)                           |

A gamepad works too: the left and right sticks are the two throttles and the triggers move the shovel.

## What is in the box

- **Mountain**: 2 × 2 km of procedural terrain with about 600 m of vertical relief, five groomed runs cut into
  it, a graded base area with the groomer garage, trail-edge poles, and several thousand snow-loaded spruce
  with trunk colliders. Steep faces past 48° show bare rock.
- **The play run**: 400 × 45 m, flatter in places and up to about 23° in others, walled in by trees and a
  fence the snowcat cannot pass. Its snow is a 0.5 m depth grid with 34 mounds (0.3 to 2.5 m high) placed
  from a fixed seed, so every game starts the same.
- **Shovel**: scrapes snow above its edge, carries it, fills hollows in front of it and spills the rest at its
  ends. Snow volume is conserved, and piles slump to the angle of repose.
- **Snowcat**: one Havok rigid body with realistic mass and inertia, riding on 14 raycast track contacts. Each
  contact has a spring-damper, a hydrostatic speed controller, motion resistance, and a friction ellipse whose
  limits depend on the snow under it (groomed, packed, powder, ice, rock). It holds on slopes, slides when
  grip runs out, skid-steers, and can roll over.
- **Rendering**: PBR materials, a Preetham scattering sky baked into the scene's image-based lighting,
  cascaded sun shadows, altitude fog, ACES tone mapping, bloom, MSAA and film grain. The sun moves from 14°
  down to the horizon and on through dusk; its light reddens and fades with the air mass it passes through.
- **Cab view**: a white cab with a full windscreen, two white throttle sticks with red handles on the right that
  move with the throttles, and two yellow shovel buttons on the left. The driver's head moves with the
  machine, sways against acceleration and picks up engine vibration. The instrument cluster shows the two
  throttles, speed, rpm, pitch, roll, shovel height and the snow on the shovel.
- **Sound**: synthesised diesel and track noise that follow engine speed and load.
- **Weather**: falling snow at real snowflake fall speeds, with visibility dropping as it gets heavier.

All art is procedural, so the project runs with no asset files. See [docs/architecture.md](docs/architecture.md)
for how to swap in real models and textures.

## The story

The story lives in `src/story/Story.ts`. `GroomingStory` runs the briefing, grooming, dusk and result phases,
and decides the outcome. It reads the world through a `StoryContext` (the snowcat's telemetry, the day
clock, the smoothness score) and talks to the rest of the game through events on the `EventBus`, such as
`story:begin`, `sun:set`, `game:won` and `game:lost`, so story code never has to change physics or rendering.

## Layout

```
src/
  main.ts              entry point, loading screen
  core/                Game (engine, scene, loop), Input, Events
  config/              physical constants, snowcat spec, world and quality settings
  world/               terrain data and mesh, play run snow, sun path and day clock, sky and lighting,
                       forest and fences, props, weather
  vehicle/             SnowCat physics, track force model, visual model, cameras
  audio/               engine sound
  ui/                  HUD, start and result screens, stylesheet
  story/               the grooming story
  util/                noise and maths
test/                  Vitest unit tests
docs/                  design notes
public/assets/         place for real models, textures and audio
```
