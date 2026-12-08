import { expect, test } from '@playwright/test';

test.describe('Raken Simulator Full End-to-End GPU & InterLink Verification', () => {
  test('verifies live InterLink evdev hardware, scenarios F1-F5, aero vectors, calibration wizard, FPS >= 50, and screenshots', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // 1. Hardware check
    const hwRes = await page.request.get('/api/hardware');
    expect(hwRes.ok()).toBeTruthy();
    const hwJson = await hwRes.json();
    expect(hwJson.connected).toBe(true);
    expect(hwJson.vidPid).toBe('061c:0010');

    // 2. Load simulator at 1360x768
    await page.goto('/');
    await page.waitForSelector('#raken-hud');
    await page.waitForTimeout(1200);

    const state1 = await page.evaluate(() => {
      return (window as unknown as { __RAKEN_DEBUG__: { getState: () => Record<string, unknown> } })
        .__RAKEN_DEBUG__.getState();
    });
    expect(state1.kind).toBe('helicopter');
    expect(state1.cameraMode).toBe('cockpit');

    await page.screenshot({ path: 'bilder/final_cockpit_day.png' });

    // 3. Toggle 3D Aero Vectors (V) in Chase camera (C)
    await page.keyboard.press('KeyC');
    await page.keyboard.press('KeyV');
    await page.waitForTimeout(700);
    await page.screenshot({ path: 'bilder/final_chase_aero_vectors.png' });

    // 4. Test scenarios F2..F5
    await page.keyboard.press('F2');
    await page.waitForTimeout(400);
    await page.keyboard.press('F3');
    await page.keyboard.press('KeyT'); // sunset
    await page.waitForTimeout(700);
    await page.screenshot({ path: 'bilder/final_sunset_offshore_rig.png' });

    await page.keyboard.press('F4');
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'bilder/final_alpine_rescue.png' });

    await page.keyboard.press('F5');
    await page.waitForTimeout(500);

    // 5. Calibration wizard open & close (K)
    await page.keyboard.press('KeyK');
    await expect(page.locator('#calibration-modal')).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'bilder/final_calibration_modal.png' });
    await page.keyboard.press('KeyK');
    await expect(page.locator('#calibration-modal')).toBeHidden();

    // 6. Night cockpit + Airplane cockpit
    await page.keyboard.press('F1');
    await page.keyboard.press('KeyC'); // spot
    await page.keyboard.press('KeyC'); // cockpit
    await page.keyboard.press('KeyV'); // aero off
    await page.keyboard.press('KeyT'); // fog
    await page.keyboard.press('KeyT'); // night
    await page.waitForTimeout(700);
    await page.screenshot({ path: 'bilder/final_night_cockpit.png' });

    await page.keyboard.press('KeyT'); // storm
    await page.waitForTimeout(450);
    await page.screenshot({ path: 'bilder/final_snowstorm.png' });
    await page.keyboard.press('KeyT'); // day
    await page.keyboard.press('Digit2'); // airplane
    await page.waitForTimeout(700);
    await page.screenshot({ path: 'bilder/final_plane_cockpit.png' });

    // 7. Sustained WebGL FPS check on RTX 5060 Ti (>= 50 FPS)
    const fps = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let frames = 0;
          const t0 = performance.now();
          function step() {
            frames++;
            const elapsed = performance.now() - t0;
            if (elapsed >= 1500) resolve((frames * 1000) / elapsed);
            else requestAnimationFrame(step);
          }
          requestAnimationFrame(step);
        })
    );
    console.log('Measured GPU FPS at 1360x768:', fps.toFixed(1));
    expect(fps).toBeGreaterThanOrEqual(50);

    expect(errors).toEqual([]);
  });
});
