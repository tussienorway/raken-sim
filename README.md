# Raken — Realistisk 3D Helikopter- og Flysimulator

**Raken** er en 240 Hz førstepersons 3D helikopter- og flysimulator bygget for **RealFlight InterLink Plus (`061c:0010`)** på Linux med rå `evdev`-telemetri, Blender-genererte 3D-cockpiter og egne GLSL fjord-/vann-/rotorshadere.

![Raken H125 1P Cockpit](bilder/final_cockpit_day.png)
![Nordsjø Oljeplattform i Sidevind](bilder/final_sunset_offshore_rig.png)

## Høydepunkter
- **0 % maskinvare-dødsone for InterLink Plus:** `server/evdev_interlink.py` leser `/dev/input/event*` direkte og strømmer til nettleseren via `/ws/interlink`, slik at Linux `joydev` sitt `flat=15`-filter omgås fullstendig.
- **240 Hz BEMT helikopterfysikk (H125-klasse):** 12-asimut × 5-radial Blade Element Momentum Theory, Tip-Path-Plane flapping, IGE bakkeeffekt, ETL translasjonsløft, Vortex Ring State (VRS), halerotor anti-torque & LTE, sprag-clutch autorotasjon, og 4-punkts meier med dynamisk rollover.
- **STOL Bush-Fly:** 6-panels vingeteori med propwash, flaps, stall og 3-punkts halehjulunderstell.
- **1.-persons 3D-cockpit & EFIS:** Bevegelige sykliske/collective/throttle/pedal-kontroller, kunstig horisont, Slip/Skid-kule, dobbelnål `NR`/`NG`-turteller og Hover-Drift radar.
- **GLSL-verden & WebAudio:** Rayleigh/Mie himmel, fjordvann med sanntids rotor-downwash-ringer, `440×440` fjordfjell, 3-lags grantrær, PAPI-lys, prosedyregenerert rotor-/BVI-/turbinlyd, 3D aero-vektor-inspektør (`V`) og 5 treningsscenarioer (`F1`–`F5`).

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
| `F1`–`F5` | Velg scenario (Fjord, Hover, Oljeplattform, Fjelltopp 680m, Autorotasjon) |
| `F` | Sykle flymodus (`HeliSAS` / `Rå Mekanisk` / `3D Idle-Up`) |
| `X` | Motor kutt (Autorotasjon) |
| `C` | Bytt kamera (`Cockpit 1P` / `Følgekamera` / `Spotter`) |
| `V` | Vis/skjul 3D rotorblad-belastning og aerodynamiske krefter |
| `T` / `L` | Bytt vær & tid på døgnet / Søkelys |
| `K` / `Space` | Åpne InterLink kalibreringsveiviser / Sentrer stikker |

## Verifisering og tester
```bash
npm run test:unit   # Vitest deterministiske fysikk- og kalibreringstester
npm run build       # TypeScript + Vite produksjonsbygg
npm run test:e2e    # Playwright WebGL2 GPU-verifisering ved 1360x768
```
