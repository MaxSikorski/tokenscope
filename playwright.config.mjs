import { defineConfig } from '@playwright/test';
const port = Number(process.env.TS_PORT || 8805);
export default defineConfig({
  testDir: './test', testMatch: 'engine.spec.mjs', timeout: 120000,
  use: { browserName: 'chromium' },
  projects: [{ name: 'file' }, { name: 'http' }],
  webServer: process.argv.includes('--project=file') ? undefined : { command: `uv run --no-project python -m http.server ${port} --bind 127.0.0.1`, url: `http://127.0.0.1:${port}`, reuseExistingServer: false, timeout: 30000 }
});
