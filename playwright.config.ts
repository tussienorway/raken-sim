import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:8796',
    viewport: { width: 1360, height: 768 },
    headless: true,
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=gl',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
      ],
    },
  },
  webServer: {
    command: 'PORT=8796 node server/index.mjs',
    url: 'http://127.0.0.1:8796/api/hardware',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
