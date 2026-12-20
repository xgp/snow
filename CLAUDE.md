# Snow

Browser game: first-person snow groomer on a ski mountain. Babylon.js 9 + Havok, TypeScript, Vite, Vitest.
Realistic rendering and Earth physics are requirements, not nice-to-haves. Read `docs/architecture.md` before
changing physics or terrain.

## Commands

- `npm run dev`: dev server on port 5173
- `npm test`: unit tests
- `npm run build`: type-check and production build

## Rules

- SI units everywhere. Put physical constants and vehicle figures in `src/config/`, with a comment on where
  the value comes from.
- Keep physics maths in pure functions (`vehicle/trackModel.ts`, `world/terrainData.ts`) and test it in
  `test/`. Babylon classes only wire it up.
- Havok mass properties take inertia per unit mass.
- Vehicle forces are applied in `scene.onBeforePhysicsObservable`, once per fixed 1/120 s step.
- Storyline code lives in `src/story/` and talks to the rest through `EventBus` and `StoryContext`.
- Import from `@babylonjs/core` (the root index), not deep paths: Babylon 9 deep paths need side-effect
  imports that are easy to miss.
- Check visual changes in a browser, not only with the type-checker.
