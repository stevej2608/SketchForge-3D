# SketchForge 3D — solar fork (stj-dev)

This fork adds a **solar planner** to SketchForge: sun and shadow simulation, panel placement, and monthly yield.

- **Plan:** `claude/solar-plan.md`. Read only the phase you're working on plus its "Sessions" entry; don't read the whole file.
- **Code map:** `claude/code-layout.md`. Read it only if you need to find your way around.

## Progress
Tick a box when its session is done and committed. Session numbers match the "Sessions" table in the plan.

- [x] 1. Phase M: clickable solar GUI mock-up (fake data)
- [x] 2a. Phase 0: move geometry builders to `lib/shapeGeometry.ts`
- [x] 2b. Phase 0: "1:100 (architectural, m)" scale option
- [x] 2c. Phase 1: solar engine in `lib/solar/` (sun position, irradiance, climate, yield) + tests
- [x] 3. Phase 2: site settings (lat/long, timezone, north) in project + `.skf`
- [x] 4. Phase 3: real sun view, with the mock time bar and sun path wired to the engine
- [x] 5. Phase 4: `planarFaces.ts` (group mesh into roof faces) + tests
- [x] 6. Phase 4: shading worker + heat map + monthly kWh/m²
- [x] 7. Phase 5: panel type library (clone / rename / edit)
- [x] 8. Phase 5: Place Panels mode + yield sidebar + CSV export
- [ ] 9. Phase 5: site presets (tree, fence, chimney, optional house helper)
- [x] 9b. Phase 5: save the analysis, climate and face choices (names, enabled) in the project + `.skf`
- [x] 9c. Phase 5: inclined panels (tilt + hinge edge on a wedge, sticky placement defaults, row spacing)
- [x] 9d. Phase 5: best angle with shading (tilt/direction sweep, morning/afternoon split, month or season choice)
- [x] 9e. Phase 5: panel yield traces shading from each panel's own surface and plane
- [ ] 10. Phase 6 (later): MCP solar tools, inverter/strings, seasonal trees

## Rules
- Put new solar code in `apps/web/src/lib/solar/` (pure, unit-tested) and `apps/web/src/components/solar/` (UI).
- Keep edits to `SketchForgeEditor.tsx` / `WorkplaneViewport.tsx` to small hook points marked `// SOLAR:`.
- Both files are huge (8k–10k lines). Search them with grep for a symbol; never read them top to bottom.
- Pure logic goes in `lib/` with a matching `tests/unit/<name>.test.ts`.
- Before finishing: `npm run typecheck && npm test`.
- When a session is done, tick its box under Progress above, and add one line of notes for the next session in the plan's "Sessions" table.
- Also write a phase summary in `claude/`, named `phase<N>-<topic>-summary.md` (e.g. `phase4-shading-summary.md`). Follow the style of the existing ones: a title and one paragraph (session, commit, date, what now works), then **Files** (table), how it works, a result on a test model where there is one, **Decisions**, **Checked** (tests run, what was or wasn't checked in the app) and **For later phases**. Commit it as `docs: add phase <N> <topic> summary`.
- When starting a phase, read the summaries of the phases it depends on (listed in the plan's "Sessions" table) before the code.
- Test models and reference data: `tests/fixtures/solar/`. Read its README; models are listed in `models/models.json`. Use these, not the debian-server.
