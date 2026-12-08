# Coding Standards — Raken Flight Simulator

1. **Strict TypeScript:** `strict: true`, `noUnusedLocals: true`, `noUnusedParameters: true`, `noFallthroughCasesInSwitch: true`. Zero `any` in production modules.
2. **Pure Simulation & Replay Separation:** `src/physics/` and `src/replay/` MUST remain 100% DOM-free and Three.js-free so Vitest executes deterministic 240 Hz unit tests in Node without browser mocks.
3. **Coordinate Frame Convention:** Right-handed body & world coordinates: `+X` Right, `+Y` Up, `-Z` Forward. Rotations follow right-hand rule around `+Y` (CCW from above = nose left).
4. **Input Hardware Integrity:** Raw Linux `evdev` must never re-introduce `joydev` `flat=15` deadzones, never auto-center non-spring axes (collective/throttle, rotary), and never trigger momentary actions from latched initial toggle switches.
5. **User-Facing Text:** All UI labels, scenario briefs, EFIS annunciators, and crash/completion messages are written in clean, idiomatic Norwegian.
6. **Named Constants & Concise Comments:** Explain *why* physical/aerodynamic constants and sign conventions hold; avoid magic numbers where physical quantities apply.
7. **Verification Before Tagging:** Every release tag (`vX.Y.Z`) requires `npm run test:unit`, `npm run build`, and `npm run test:e2e` to exit `0` with matching `package.json` version.
