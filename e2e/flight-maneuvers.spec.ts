import { expect, test } from '@playwright/test';

interface DebugApi {
  getState: () => {
    kind: 'helicopter' | 'airplane';
    scenario: string;
    weather: string;
    cameraMode: string;
    replayActive: boolean;
    replayFrames: number;
    heli: {
      aglMeters: number;
      nrNorm: number;
      etlFactor: number;
      iasMs: number;
      onGround: boolean;
      crashed: boolean;
    };
    plane: {
      aglMeters: number;
      iasMs: number;
      onGround: boolean;
      crashed: boolean;
    };
  };
  setControlsOverride: (override: Record<string, unknown> | null) => void;
}

test.describe('Closed-Loop GPU Flight Maneuvers (v2.0.0)', () => {
  test('flies helicopter takeoff/hover, ETL cruise + Force Trim, F6 Frigate + Replay, and STOL airplane takeoff', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/');
    await page.waitForSelector('#raken-hud');
    await page.waitForTimeout(800);

    // 1. Helicopter Takeoff & Hover from ENRK H1
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 0.76,
        roll: 0,
        pitch: 0,
        yaw: 0,
        flightMode: 'helisas',
        engineCut: false,
      });
    });
    await page.waitForTimeout(1800);
    const hoverState = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(hoverState.heli.crashed).toBe(false);
    expect(hoverState.heli.aglMeters).toBeGreaterThan(2.5);
    expect(hoverState.heli.nrNorm).toBeGreaterThan(0.94);

    // 2. Forward ETL Transition & Force Trim (B)
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 0.74,
        roll: 0,
        pitch: -0.58,
        yaw: 0,
        flightMode: 'helisas',
        engineCut: false,
      });
    });
    await page.waitForTimeout(2800);
    await page.keyboard.press('KeyB'); // Capture Force Trim
    const etlState = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(etlState.heli.crashed).toBe(false);
    expect(etlState.heli.etlFactor).toBeGreaterThan(0.75);

    // 3. Moving Coast Guard Frigate (F6) + Instant 3D Replay (P) + Nordic Snowstorm (storm)
    await page.keyboard.press('F6');
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 0.65,
        roll: 0,
        pitch: -0.2,
        yaw: 0,
        flightMode: 'helisas',
        engineCut: false,
      });
    });
    await page.waitForTimeout(1200);
    const f6State = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(f6State.scenario).toBe('ship');
    expect(f6State.replayFrames).toBeGreaterThan(20);

    // Enter Instant Replay, switch camera to Chase, verify replayActive, exit cleanly
    await page.keyboard.press('KeyP');
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(500);
    const repState = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(repState.replayActive).toBe(true);
    await page.screenshot({ path: 'bilder/final_replay_frigate.png' });
    await page.keyboard.press('KeyP');
    const afterRep = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(afterRep.replayActive).toBe(false);

    // 4. STOL Bush Airplane Runway 09 Takeoff (~5.0s takeoff roll to rotate above 23 m/s)
    await page.keyboard.press('Digit2');
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 1.0,
        roll: 0,
        pitch: -0.05,
        yaw: 0,
        rotary: 0.4,
        engineCut: false,
      });
    });
    await page.waitForTimeout(4200);
    // Rotate nose up for liftoff and climb cleanly above 2.0 m AGL
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 1.0,
        roll: 0,
        pitch: 0.35,
        yaw: 0,
        rotary: 0.4,
        engineCut: false,
      });
    });
    await page.waitForTimeout(3200);

    const planeAir = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(planeAir.kind).toBe('airplane');
    expect(planeAir.plane.crashed).toBe(false);
    expect(planeAir.plane.onGround).toBe(false);
    expect(planeAir.plane.aglMeters).toBeGreaterThan(2.0);

    // 5. Helicopter Autorotation RPM Survival (F5)
    await page.keyboard.press('Digit1');
    await page.keyboard.press('F5');
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride({
        collective: 0.10,
        roll: 0,
        pitch: -0.1,
        yaw: 0,
        flightMode: 'helisas',
        engineCut: true,
      });
    });
    await page.waitForTimeout(1500);
    const autoState = await page.evaluate(() =>
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.getState()
    );
    expect(autoState.heli.crashed).toBe(false);
    expect(autoState.heli.nrNorm).toBeGreaterThan(0.88);

    // Clear test override
    await page.evaluate(() => {
      (window as unknown as { __RAKEN_DEBUG__: DebugApi }).__RAKEN_DEBUG__.setControlsOverride(null);
    });

    expect(errors).toEqual([]);
  });
});
