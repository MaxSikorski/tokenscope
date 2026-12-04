import { defineConfig } from '@playwright/test';
const port = Number(process.env.TS_PORT || 8805);
const fileOnly = process.argv.includes('--project=file');
export default defineConfig({
  testDir: './test',
  testMatch: '*.spec.mjs',
  timeout: 120000,
  expect: { timeout: 30000 },
  use: { browserName: 'chromium' },
  projects: [{ name: 'file' }, { name: 'http' }],
  webServer: fileOnly ? undefined : {
    command: `uv run --no-project python -m http.server ${port} --bind 127.0.0.1`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    stderr: "ignore",
    timeout: 30000
  }
});
