# SketchForge 3D — solar fork (stj-dev)

This fork adds a **solar planner** to SketchForge: sun and shadow simulation, panel placement, and monthly yield.

- **Plan:** `claude/solar-plan.md`. Read only the phase you're working on plus its "Sessions" entry; don't read the whole file.
- **Code map:** `claude/code-layout.md`. Read it only if you need to find your way around.

## Progress
Tick a box when its session is done and committed. Session numbers match the "Sessions" table in the plan.

- [ ] 1. Phase M: clickable solar GUI mock-up (fake data)
- [ ] 2a. Phase 0: move geometry builders to `lib/shapeGeometry.ts`
- [ ] 2b. Phase 0: "1:100 (architectural, m)" scale option
- [ ] 2c. Phase 1: solar engine in `lib/solar/` (sun position, irradiance, climate, yield) + tests
- [ ] 3. Phase 2: site settings (lat/long, timezone, north) in project + `.skf`
- [ ] 4. Phase 3: real sun view, with the mock time bar and sun path wired to the engine
- [ ] 5. Phase 4: `planarFaces.ts` (group mesh into roof faces) + tests
- [ ] 6. Phase 4: shading worker + heat map + monthly kWh/m²
- [ ] 7. Phase 5: panel type library (clone / rename / edit)
- [ ] 8. Phase 5: Place Panels mode + yield sidebar + CSV export
- [ ] 9. Phase 5: site presets (tree, fence, chimney, optional house helper)
- [ ] 10. Phase 6 (later): MCP solar tools, inverter/strings, seasonal trees

## Rules
- Put new solar code in `apps/web/src/lib/solar/` (pure, unit-tested) and `apps/web/src/components/solar/` (UI).
- Keep edits to `SketchForgeEditor.tsx` / `WorkplaneViewport.tsx` to small hook points marked `// SOLAR:`.
- Both files are huge (8k–10k lines). Search them with grep for a symbol; never read them top to bottom.
- Pure logic goes in `lib/` with a matching `tests/unit/<name>.test.ts`.
- Before finishing: `npm run typecheck && npm test`.
- When a session is done, tick its box under Progress above, and add one line of notes for the next session in the plan's "Sessions" table.
- Reference model: the "Simple Solar" project in the shared projects on the debian-server (`http://192.168.2.196:3100`, `/api/shared-projects`). It is drawn at 1:100.
