import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the real API + web app with a seeded database and demo media.
 * Locally: start Postgres, run migrations + seed + `pnpm media:samples`, then `pnpm test:e2e`.
 * The demo-media service (CC0 files + demo add-on providers) is started automatically.
 * Set PW_EXECUTABLE_PATH to use an installed Chrome instead of Playwright's bundled Chromium.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env.PW_EXECUTABLE_PATH || undefined,
      args: ['--autoplay-policy=no-user-gesture-required'],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : [
        { command: 'pnpm --filter @nexus/api demo-media', url: 'http://localhost:8090/health', reuseExistingServer: true, timeout: 300_000 },
        { command: 'pnpm --filter @nexus/api dev', url: 'http://localhost:4000/api/v1/health', reuseExistingServer: true, timeout: 120_000 },
        { command: 'pnpm --filter @nexus/web dev', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 120_000 },
      ],
});
