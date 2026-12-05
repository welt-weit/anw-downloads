import { defineConfig } from '@playwright/test'

// Real Chromium with the extension loaded. The round trip through the platform runs only when
// ANW_TEST_API, ANW_TEST_TOKEN and ANW_TEST_PROPOSAL are set (a local API and a test token);
// nothing secret is kept in this repository.
//
// Two projects: `browser` (behaviour, run in the release workflow) and `visual` (pictures compared
// with saved ones; this machine's fonts, so local only — `yarn test:visual`).
export default defineConfig({
  testDir: 'tests/browser',
  timeout: 30_000,
  workers: 1,
  reporter: 'list',
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}-{platform}{ext}',
  projects: [
    { name: 'browser', testIgnore: /(\.visual|\/local)\.spec\.js$/ },
    // Against a local platform (anw-api + anw-portal running); `yarn test:local`, never in CI.
    { name: 'local', testMatch: /local\.spec\.js$/, timeout: 120_000 },
    { name: 'visual', testMatch: /\.visual\.spec\.js$/, timeout: 60_000 },
  ],
})
