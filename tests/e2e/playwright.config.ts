// Pruebas de punta a punta con Playwright (Docs/14 §1 y §11). Se corren con `pnpm e2e`.
// Levantan su propio backend (base mise_e2e sembrada con el seed de demo, FEL simulado) y su propio
// frontend (Vite) en puertos que no chocan con los de desarrollo.
import { defineConfig, devices } from '@playwright/test';
import { API_PORT, API_URL, ROOT, WEB_PORT, WEB_URL } from './support/env.ts';

const CI = !!process.env['CI'];
/** E2E_REUSE=1 reusa un backend y un frontend ya levantados (más rápido al escribir pruebas). */
const REUSE = process.env['E2E_REUSE'] === '1';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  // Una sola base compartida y flujos con estado (turno de caja, mesas): en serie
  fullyParallel: false,
  workers: 1,
  retries: CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: `${ROOT}/playwright-report`, open: 'never' }]],
  outputDir: `${ROOT}/test-results`,
  use: {
    baseURL: WEB_URL,
    locale: 'es-GT',
    timezoneId: 'America/Guatemala',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Todos los flujos en Chromium de escritorio (caja, cocina, administración y varios equipos)
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // El mesero en un celular emulado (390 px, táctil): solo las pruebas marcadas @movil
    { name: 'movil', use: { ...devices['Pixel 7'] }, grep: /@movil/ },
  ],
  webServer: [
    {
      command: 'node tests/e2e/support/start-backend.ts',
      cwd: ROOT,
      url: `${API_URL}/api/health`,
      // Migraciones + seed de demo de 7 días: ~2 min
      timeout: 300_000,
      reuseExistingServer: REUSE,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: `pnpm --filter @mise/frontend exec vite --port ${WEB_PORT} --strictPort --host 127.0.0.1`,
      cwd: ROOT,
      env: { MISE_API_PORT: String(API_PORT) },
      url: WEB_URL,
      timeout: 120_000,
      reuseExistingServer: REUSE,
    },
  ],
});
