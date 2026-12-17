import { defineConfig, devices } from '@playwright/test';

const PREVIEW_URL = 'http://localhost:45173';
const DEV_URL = 'http://localhost:45174';

// The same tests run against the production build and the dev server, because
// they bundle dependencies differently and an update can break just one of them
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  // The dev server bundles dependencies on first load, which is slow in CI
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'production', use: { baseURL: PREVIEW_URL } },
    { name: 'dev', use: { baseURL: DEV_URL } },
  ],
  webServer: [
    {
      // CI tests the build it is about to deploy
      command: `${process.env.CI ? '' : 'vite build && '}vite preview --port 45173 --strictPort`,
      url: PREVIEW_URL,
    },
    {
      command: 'vite --port 45174 --strictPort',
      url: DEV_URL,
    },
  ],
});
