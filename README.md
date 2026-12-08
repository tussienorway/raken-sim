# Raken — Realistisk 3D Helikopter- og Flysimulator (`v2.0.0`)

**Raken** er en 240 Hz førstepersons 3D helikopter- og flysimulator bygget for **RealFlight InterLink Plus (`061c:0010`)** på Linux med rå `evdev`-telemetri (0 % dødsone), Blender-genererte 3D-cockpiter og egne GLSL fjord-/vann-/rotorshadere.

![Raken H125 1P Cockpit](bilder/final_cockpit_day.png)
![F6 Kystvakt-Fregatt & Replay](bilder/final_replay_frigate.png)

## Høydepunkter (`v1.0.0` → `v2.0.0`)
- **0 % maskinvare-dødsone for InterLink Plus (`v1.0.0`):** `server/evdev_interlink.py` leser `/dev/input/event*` direkte over WebSocket `/ws/interlink`, auto-tarerer fjærsentrerte akser og omgår Linux `joydev` sitt `flat=15`-filter.
- **240 Hz BEMT helikopterfysikk (`v1.0.0` + `v1.1.0`):** 12-asimut × 5-radial Blade Element Momentum Theory med ekte **asimutal syklisk fjæring** (retreating blade stall), Tip-Path-Plane flapping, IGE bakkeeffekt, ETL translasjonsløft, Vortex Ring State + **Vuichard lateral redning**, sprag-clutch autorotasjon, **Cold & Dark oppstart med statisk blade droop (`G`)**, **Force Trim (`B`)** og 4-punkts meier med dynamisk rollover.
- **STOL Bush-Fly (`v1.0.0` + `v2.0.0`):** 6-panels vingeteori (PT6A-klasse turboprop), propwash på haleplan, flaps (`ABS_RX`), stall-buffet og 3-punkts halehjulunderstell.
- **1280×512 Dual PFD/MFD & KV Nordkapp (`v1.2.0`):** Grønn **Flight Path Vector (`⊖`)**, **Taktisk Moving Map (`Tab`)** med fjordkontur, `ENRK`, helipads og live skip, dobbelnål `NR`/`NG`-turteller, Slip/Skid-kule, samt seilende **Kystvakt-fregatt (`KV Nordkapp`, `F6`)** med ekte akterdekk-landing og medføring.
- **Black-Box 3D Replay & Nordnorsk Snøbyge (`v1.3.0`):** 45 sekunders 60 Hz ringbuffer (`P`) med SLERP-interpolasjon, tidslinje-scrubber og fritt kamera, pluss `storm`-vær med 3D vinddrevet snøføyk.
- **Verifisert lukket-sløyfe (`v2.0.0`):** Full autopilot-flytest på GPU (takeoff, hover, ETL + trim, `F6` + replay, STOL-avgang og autorotasjon) og 2-akse kodegjennomgang (`Standards` + `Spec`).

## Kom i gang
```bash
npm install
npm run build
npm start
# Åpne http://127.0.0.1:8795 i Chrome (eller kjør alias: raken)
```

## Hurtigtaster
| Tast | Funksjon |
|---|---|
| `1` / `2` | Bytt mellom Helikopter H125 og STOL Bush-Fly |
| `F1`–`F6` | Scenarioer (Fjord, Hover, Oljeplattform, Fjelltopp 680m, Autorotasjon, `KV Nordkapp`) |
| `F` | Sykle flymodus (`HeliSAS` / `Rå Mekanisk` / `3D Idle-Up`) |
| `B` / `Alt+B` | Sett / nullstill Helikopter **Force Trim** |
| `G` / `X` | **Kaldstart** (Cold & Dark) / **Motor kutt** (Autorotasjon) |
| `Tab` | Bytt senter-MFD (`Auto` / `Moving Map` / `Hover Pad-Radar`) |
| `P` | **Instant 3D Reprise** (tidslinje-scrubber + fritt kamera `C`) |
| `C` / `V` | Kamera (`Cockpit 1P` / `Følge` / `Spot`) / 3D Aero-vektorer |
| `T` / `L` | Vær (`Klar dag`, `Kveldssol`, `Fjordtåke`, `Natt`, `Snøbyge`) / Søkelys |
| `K` / `Space` | InterLink kalibreringsveiviser (+ vind/expo) / Sentrer stikker |

## Verifisering og tester
```bash
npm run test:unit   # 26/26 Vitest fysikk-, kalibrerings-, scenario- og replaytester
npm run build       # TypeScript + Vite produksjonsbygg
npm test            # Full enhets- + Playwright GPU E2E-suite (60+ FPS ved 1360x768)
```
