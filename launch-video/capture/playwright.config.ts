import { defineConfig } from '@playwright/test'

/** Captures real StorePro screens for the launch video. See capture.spec.ts. */
export default defineConfig({
  testDir: '.',
  testMatch: 'capture.spec.ts',
  workers: 1,
  timeout: 10 * 60_000,
  reporter: [['list']],
  outputDir: '../../test-results/launch-video'
})
