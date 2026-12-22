import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { outDir, rtlUrl } from './fixture.mjs';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.mjs',
  outputDir: join(outDir, 'artifacts'),
  // One chain and one wallet per node: the flows mine blocks and spend the same funds, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 420000,
  expect: { timeout: 20000 },
  reporter: [['list'], ['./reporter.mjs'], ['html', { outputFolder: join(outDir, 'report'), open: 'never' }]],
  use: {
    baseURL: rtlUrl,
    // The Chrome already on the machine, as Karma uses: Playwright's own browsers are never downloaded.
    channel: 'chrome',
    viewport: { width: 1600, height: 1000 },
    actionTimeout: 20000,
    navigationTimeout: 30000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
