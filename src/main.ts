import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import './styles.css';
import { AircraftVisualController } from './cockpit/aircraftView';
import { AvionicsCanvas, type AircraftKind, type MfdMode } from './cockpit/avionicsCanvas';
import { CockpitCameraController } from './cockpit/cockpitCamera';
import { FlightSoundEngine } from './audio/soundEngine';
import { InterlinkManager } from './input/interlinkManager';
import { AirplanePhysics, createInitialAirplaneState } from './physics/airplane';
import { HelicopterPhysics, createInitialHelicopterState } from './physics/helicopter';
import { vec3 } from './physics/math3d';
import type { WindConfig } from './physics/wind';
import { ScenarioManager } from './scenarios/scenarios';
import { CalibrationWizard } from './ui/calibrationWizard';
import { HudOverlay } from './ui/hud';
import { AeroVectorVisualizer } from './world/aeroVisualizer';
import { RotorVfxSystem } from './world/rotorVfx';
import { WEATHER_PRESETS, createSkyDome } from './world/skyShader';
import { buildBasicWorldScene } from './world/terrainMesh';
import { HELIPADS, RUNWAY_ENRK, getShipPose, sampleWorldSurface } from './world/worldData';

const FIXED_DT = 1 / 240;

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9ed0f2);
  scene.fog = new THREE.FogExp2(0x9ed0f2, 0.00014);

  const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.12, 18000);
  const skyDome = createSkyDome(scene);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.22,
    0.32,
    0.88
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  const hemiLight = new THREE.HemisphereLight(0xcbe8ff, 0x3b4d36, 0.85);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff7e6, 2.6);
  sunLight.position.set(1600, 1400, 900);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 300;
  sunLight.shadow.camera.left = -45;
  sunLight.shadow.camera.right = 45;
  sunLight.shadow.camera.top = 45;
  sunLight.shadow.camera.bottom = -45;
  sunLight.shadow.bias = -0.0005;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const world = buildBasicWorldScene(scene);
  const rotorVfx = new RotorVfxSystem(scene);
  const aeroViz = new AeroVectorVisualizer(scene);
  const scenarios = new ScenarioManager(scene);
  const soundEngine = new FlightSoundEngine();
  const avionics = new AvionicsCanvas();
  const aircraftView = new AircraftVisualController(scene);
  await aircraftView.loadModels(avionics);

  // Unlock procedural WebAudio cleanly on first user interaction
  const unlockAudio = () => soundEngine.unlock();
  window.addEventListener('pointerdown', unlockAudio, { once: false });
  window.addEventListener('keydown', unlockAudio, { once: false });

  const camCtrl = new CockpitCameraController(canvas);
  const interlink = new InterlinkManager();
  await interlink.init();

  const heliPhysics = new HelicopterPhysics(
    createInitialHelicopterState(vec3(HELIPADS[0].x, HELIPADS[0].y + 0.96, HELIPADS[0].z), 0, false)
  );
  const planePhysics = new AirplanePhysics(
    createInitialAirplaneState(vec3(-480, RUNWAY_ENRK.elevation + 1.4, 0), 90, false)
  );

  let activeKind: AircraftKind = 'helicopter';
  let activeScenario = 'free';
  let activeWeather = 'day';
  let windCfg: WindConfig = { speedMs: 3.5, fromDeg: 290, turbulence: 0.2 };
  let landingLightOn = false;
  let aeroVectorsVisible = false;
  let muted = false;
  let mfdMode: MfdMode = 'auto';
  let simTimeSec = 0;

  const wizard = new CalibrationWizard(interlink, {
    getWindKnots: () => windCfg.speedMs * 1.94384,
    setWindKnots: (kt) => {
      windCfg = { ...windCfg, speedMs: kt / 1.94384 };
    },
  });

  const resetCurrentScenario = () => {
    if (activeKind === 'helicopter') {
      if (activeScenario === 'rig') {
        const rig = HELIPADS.find((p) => p.id === 'RIG')!;
        heliPhysics.reset(
          createInitialHelicopterState(vec3(rig.x - 320, rig.y + 115, rig.z + 520), 32, true, 24)
        );
        interlink.setEngineCut(false);
      } else if (activeScenario === 'alpine') {
        const alp = HELIPADS.find((p) => p.id === 'ALPINE')!;
        heliPhysics.reset(
          createInitialHelicopterState(vec3(alp.x + 380, alp.y + 95, alp.z + 480), 320, true, 22)
        );
        interlink.setEngineCut(false);
      } else if (activeScenario === 'auto') {
        heliPhysics.reset(
          createInitialHelicopterState(vec3(-180, 560, 480), 15, true, 28, true)
        );
        interlink.setEngineCut(true);
      } else if (activeScenario === 'ship') {
        const sp = getShipPose(simTimeSec);
        heliPhysics.reset(
          createInitialHelicopterState(
            vec3(sp.deckX - 240, sp.deckY + 75, sp.deckZ + 220),
            sp.headingDeg,
            true,
            22
          )
        );
        interlink.setEngineCut(false);
      } else {
        const pad = HELIPADS[0];
        heliPhysics.reset(createInitialHelicopterState(vec3(pad.x, pad.y + 0.96, pad.z), 0, false));
        interlink.setEngineCut(false);
      }
      scenarios.startScenario(
        activeScenario as 'free' | 'hover' | 'rig' | 'alpine' | 'auto' | 'ship',
        heliPhysics.state.headingDeg
      );
    } else {
      planePhysics.reset(
        createInitialAirplaneState(vec3(-480, RUNWAY_ENRK.elevation + 1.4, 0), 90, false)
      );
      scenarios.startScenario(
        activeScenario as 'free' | 'hover' | 'rig' | 'alpine' | 'auto' | 'ship',
        planePhysics.state.headingDeg
      );
    }
  };

  const applyWeather = (id: string) => {
    activeWeather = id;
    const preset = WEATHER_PRESETS[id] ?? WEATHER_PRESETS.day;
    skyDome.applyPreset(preset);
    scene.background = preset.horizonColor.clone();
    scene.fog = new THREE.FogExp2(preset.horizonColor.getHex(), preset.fogDensity);
    sunLight.intensity = preset.sunIntensity;
    sunLight.color.copy(preset.sunColor);
    hemiLight.intensity = preset.hemiIntensity;
    windCfg = {
      speedMs: preset.windSpeedMs,
      fromDeg: preset.windFromDeg,
      turbulence: preset.turbulence,
    };
    if (id === 'night') landingLightOn = true;
  };
  applyWeather('day');

  const hud = new HudOverlay(interlink, {
    onSelectAircraft: (k) => {
      activeKind = k;
      resetCurrentScenario();
    },
    onSelectScenario: (id) => {
      activeScenario = id;
      hud.setScenarioSelect(id);
      resetCurrentScenario();
    },
    onSelectWeather: (id) => {
      applyWeather(id);
      hud.setWeatherSelect(id);
    },
    onCycleFlightMode: () => interlink.cycleFlightMode(),
    onToggleEngineCut: () => interlink.toggleEngineCut(),
    onCaptureTrim: (reset) => interlink.toggleOrCaptureForceTrim(reset),
    onColdStart: () => {
      activeKind = 'helicopter';
      const pad = HELIPADS[0];
      heliPhysics.reset(
        createInitialHelicopterState(vec3(pad.x, pad.y + 0.96, pad.z), 0, false, 0, true, true)
      );
      interlink.setEngineCut(true);
    },
    onCycleCamera: () => camCtrl.cycleMode(),
    onToggleAeroVectors: () => {
      aeroVectorsVisible = !aeroVectorsVisible;
      aeroViz.setVisible(aeroVectorsVisible);
    },
    onToggleLights: () => {
      landingLightOn = !landingLightOn;
    },
    onToggleMute: () => {
      muted = !muted;
      soundEngine.setMuted(muted);
    },
    onReset: () => resetCurrentScenario(),
    onOpenCalibration: () => wizard.toggle(),
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Digit1') {
      activeKind = 'helicopter';
      resetCurrentScenario();
    } else if (e.code === 'Digit2') {
      activeKind = 'airplane';
      resetCurrentScenario();
    } else if (e.code === 'KeyC') {
      camCtrl.cycleMode();
    } else if (e.code === 'KeyR') {
      resetCurrentScenario();
    } else if (e.code === 'KeyK') {
      wizard.toggle();
    } else if (e.code === 'KeyF') {
      interlink.cycleFlightMode();
    } else if (e.code === 'KeyX') {
      interlink.toggleEngineCut();
    } else if (e.code === 'KeyB') {
      interlink.toggleOrCaptureForceTrim(e.altKey);
    } else if (e.code === 'KeyG') {
      activeKind = 'helicopter';
      const pad = HELIPADS[0];
      heliPhysics.reset(
        createInitialHelicopterState(vec3(pad.x, pad.y + 0.96, pad.z), 0, false, 0, true, true)
      );
      interlink.setEngineCut(true);
    } else if (e.code === 'KeyL') {
      landingLightOn = !landingLightOn;
    } else if (e.code === 'KeyV') {
      aeroVectorsVisible = !aeroVectorsVisible;
      aeroViz.setVisible(aeroVectorsVisible);
    } else if (e.code === 'KeyM') {
      muted = !muted;
      soundEngine.setMuted(muted);
    } else if (e.code === 'KeyH') {
      hud.toggleStickBox();
    } else if (e.code === 'Space') {
      interlink.tareCenterNow();
    } else if (e.code === 'KeyT') {
      const order = ['day', 'sunset', 'fog', 'night'];
      const next = order[(order.indexOf(activeWeather) + 1) % order.length];
      applyWeather(next);
      hud.setWeatherSelect(next);
    } else if (e.code === 'F1') {
      e.preventDefault();
      activeScenario = 'free';
      hud.setScenarioSelect('free');
      resetCurrentScenario();
    } else if (e.code === 'F2') {
      e.preventDefault();
      activeScenario = 'hover';
      hud.setScenarioSelect('hover');
      resetCurrentScenario();
    } else if (e.code === 'F3') {
      e.preventDefault();
      activeScenario = 'rig';
      hud.setScenarioSelect('rig');
      resetCurrentScenario();
    } else if (e.code === 'F4') {
      e.preventDefault();
      activeScenario = 'alpine';
      hud.setScenarioSelect('alpine');
      resetCurrentScenario();
    } else if (e.code === 'F5') {
      e.preventDefault();
      activeScenario = 'auto';
      hud.setScenarioSelect('auto');
      resetCurrentScenario();
    } else if (e.code === 'F6') {
      e.preventDefault();
      activeScenario = 'ship';
      hud.setScenarioSelect('ship');
      resetCurrentScenario();
    } else if (e.code === 'Tab') {
      e.preventDefault();
      const order: MfdMode[] = ['auto', 'map', 'hover'];
      mfdMode = order[(order.indexOf(mfdMode) + 1) % order.length];
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    bloomPass.setSize(window.innerWidth, window.innerHeight);
  });

  // Expose lightweight debug telemetry hook for automated E2E verification
  (window as unknown as Record<string, unknown>).__RAKEN_DEBUG__ = {
    getState: () => ({
      kind: activeKind,
      scenario: activeScenario,
      weather: activeWeather,
      cameraMode: camCtrl.mode,
      heli: heliPhysics.state,
      plane: planePhysics.state,
      hardware: interlink.getHardwareStatus(),
    }),
  };

  let lastTs = performance.now();
  let accumulator = 0;
  let fpsAvg = 60;

  function frame(now: number): void {
    requestAnimationFrame(frame);
    const frameDt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    if (frameDt > 0.0005) {
      fpsAvg = fpsAvg * 0.92 + (1 / frameDt) * 0.08;
    }

    const controls = interlink.sampleControls(frameDt);
    if (controls.resetTriggered) resetCurrentScenario();
    if (controls.cameraTriggered) camCtrl.cycleMode();

    accumulator += frameDt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 12) {
      if (activeKind === 'helicopter') {
        heliPhysics.step(FIXED_DT, controls, windCfg, sampleWorldSurface, simTimeSec);
      } else {
        planePhysics.step(FIXED_DT, controls, windCfg, sampleWorldSurface, simTimeSec);
      }
      simTimeSec += FIXED_DT;
      accumulator -= FIXED_DT;
      steps++;
    }

    const activePos = activeKind === 'helicopter' ? heliPhysics.state.pos : planePhysics.state.pos;
    const activeQuat = activeKind === 'helicopter' ? heliPhysics.state.quat : planePhysics.state.quat;
    const activeG = activeKind === 'helicopter' ? heliPhysics.state.gLoad : planePhysics.state.gLoad;
    const shake =
      activeKind === 'helicopter'
        ? heliPhysics.state.vibrationLevel
        : planePhysics.state.stallSeverity;

    // Follow aircraft with tight shadow frustum for crisp cockpit & skid shadows
    const preset = WEATHER_PRESETS[activeWeather] ?? WEATHER_PRESETS.day;
    sunLight.target.position.set(activePos.x, activePos.y, activePos.z);
    sunLight.position.copy(sunLight.target.position).addScaledVector(preset.sunDir, 220);

    const rotorWorldPos = aircraftView.getMainRotorWorldPos();
    const surfUnder = sampleWorldSurface(activePos.x, activePos.z, simTimeSec);
    world.update(
      simTimeSec,
      windCfg.fromDeg,
      windCfg.speedMs,
      preset,
      rotorWorldPos,
      activeKind === 'helicopter' ? heliPhysics.state.rotorThrustN : 0,
      activeKind === 'helicopter' ? heliPhysics.state.aglMeters : planePhysics.state.aglMeters,
      new THREE.Vector3(activePos.x, activePos.y, activePos.z)
    );
    aircraftView.update(
      activeKind,
      heliPhysics.state,
      planePhysics.state,
      controls,
      frameDt,
      landingLightOn,
      simTimeSec
    );
    rotorVfx.update(
      activeKind === 'helicopter',
      heliPhysics.state,
      rotorWorldPos,
      aircraftView.container.quaternion,
      surfUnder,
      frameDt,
      simTimeSec
    );
    aeroViz.update(
      activeKind,
      heliPhysics.state,
      planePhysics.state,
      rotorWorldPos,
      aircraftView.container.quaternion
    );
    soundEngine.update(activeKind, heliPhysics.state, planePhysics.state, simTimeSec);
    const scHud = scenarios.update(activeKind, heliPhysics.state, planePhysics.state, frameDt, simTimeSec);
    camCtrl.update(camera, activePos, activeQuat, activeKind, activeG, shake, simTimeSec, frameDt);
    skyDome.update(camera.position, simTimeSec);

    const modeLabels = { helisas: 'HeliSAS STAB', raw: 'RÅ MEKANISK', idleup3d: '3D IDLE-UP' };
    const shipNow = getShipPose(simTimeSec);
    const activeTarget =
      activeScenario === 'ship'
        ? { x: shipNow.deckX, y: shipNow.deckY, z: shipNow.deckZ }
        : activeScenario === 'rig'
          ? { x: HELIPADS[4].x, y: HELIPADS[4].y, z: HELIPADS[4].z }
          : activeScenario === 'alpine'
            ? { x: HELIPADS[3].x, y: HELIPADS[3].y, z: HELIPADS[3].z }
            : activeScenario === 'auto'
              ? { x: RUNWAY_ENRK.centerX, y: RUNWAY_ENRK.elevation, z: RUNWAY_ENRK.centerZ }
              : { x: HELIPADS[0].x, y: HELIPADS[0].y, z: HELIPADS[0].z };

    avionics.update({
      kind: activeKind,
      heli: heliPhysics.state,
      plane: planePhysics.state,
      flightModeLabel: modeLabels[controls.flightMode],
      nightMode: activeWeather === 'night',
      trimActive: interlink.getForceTrim().active,
      mfdMode,
      timeSec: simTimeSec,
      windFromDeg: windCfg.fromDeg,
      windSpeedMs: windCfg.speedMs,
      targetPos: activeTarget,
    });

    wizard.tick();
    hud.update({
      kind: activeKind,
      heli: heliPhysics.state,
      plane: planePhysics.state,
      controls,
      flightMode: controls.flightMode,
      trimActive: interlink.getForceTrim().active,
      cameraLabel: camCtrl.getModeLabel(),
      aeroVisible: aeroVectorsVisible,
      lightOn: landingLightOn,
      muted,
      fps: fpsAvg,
      scenarioTitle: scHud.title,
      scenarioProgressHtml: scHud.html,
    });

    composer.render();
  }

  requestAnimationFrame(frame);
}

bootstrap().catch((err) => console.error(err));
