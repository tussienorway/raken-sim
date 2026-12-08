# Spesifikasjon — Raken Flight Simulator (`v1.0.0` → `v2.0.0`)

## 1. Overordnet Mål
En realistisk 240 Hz 3D helikopter- og flysimulator med førstepersons 3D-cockpit bygget spesifikt rundt fysisk **Great Planes RealFlight InterLink Plus (`061c:0010`)**.

## 2. Koordinatsystem & Maskinvarebro
- **Koordinater:** Høyrehendt (`+X` høyre, `+Y` opp, `-Z` fremover).
- **Rå Linux `evdev`:** `server/evdev_interlink.py` leser `/dev/input/event*` direkte (24-byte `EV_ABS`/`EV_KEY`) og strømmer over WebSocket `/ws/interlink` uten `joydev` sin 12 % `flat=15`-dødsone.
- **Kalibrering:** Fjærsentrerte akser (`roll`, `pitch`, `yaw`) auto-tareres fra første øyeblikksbilde innen `[70, 185]`. Collective (`ABS_Z`) og dreiehjul (`ABS_RX`) auto-sentreres aldri.

## 3. Fysikk & Flydynamikk (`240 Hz`)
- **Helikopter (Airbus H125-klasse):**
  - 12-asimut × 5-radial BEMT rotordisk (inkl. asimutal syklisk fjæring i `v1.1.0`)
  - Tip-Path-Plane (TPP) flapping (`beta0`, `beta1c`, `beta1s`) + Starflex navstivhet
  - In-Ground-Effect (IGE), Effective Translational Lift (ETL + 3/rev vibrasjon), Vortex Ring State (VRS + Vuichard lateral redning), hovedrotor reaksjonsmoment, halerotor anti-torque & LTE, sprag-clutch autorotasjon, og Cold-&-Dark turbinoppstart med statisk blade droop (`v1.1.0`)
  - 4-punkts fjær/demper meier med dynamisk rollover
- **STOL Bush-Fly:** 6-panels strip-teori med propwash på haleplan, flaps, stall og 3-punkts halehjulunderstell (`7200 N` PT6A-klasse skyvekraft og realistisk rullemotstand `brakeFactor = 6` for Rullebane 09 avgang).

## 4. Avionikk, Verden & Scenarioer
- **1P 3D-Cockpit:** Blender-genererte `heli_h125.glb` & `plane_bush.glb` med bevegelige stikker/pedaler og glass-cockpit EFIS/MFD (oppgradert i `v1.2.0` med Flight Path Vector `⊖` og Taktisk Moving-Map).
- **Verden:** Norsk fjord, `ENRK` rullebane med PAPI-lys, `H1`/`H2`, Sykehustak (`HOSP`), Trolltind 680m (`ALPINE`), bevegelig Nordsjø-plattform (`RIG`), og seilende Kystvakt-fregatt `KV Nordkapp` (`SHIP`, `F6` i `v1.2.0`).
- **Replay & Vær (`v1.3.0`):** 45s Black-Box Flight Data Recorder (`P`) og Nordnorsk Snøbyge (`storm`).

## 5. Forhåndsavtalte TDD-Grensesnitt (Seams)
1. **Input & Force-Trim:** `captureForceTrim`, `resetForceTrim`, `applyForceTrim`, `mapAxisValue`, `__RAKEN_DEBUG__.setControlsOverride`.
2. **Helikopterfysikk:** `HelicopterPhysics.step` → `HelicopterState`.
3. **Verden & Skip:** `sampleWorldSurface` & `getShipPose` i `src/world/worldData.ts`.
4. **Black-Box Recorder:** `FlightRecorder` (`recordFrame`, `sampleAt`, `getDuration`).
5. **GPU E2E:** `window.__RAKEN_DEBUG__` for lukket-sløyfe flymanøvrer i Playwright.
