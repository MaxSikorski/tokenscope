# Tests

- `uv run tools/fetch_tokenizers.py --self-test` checks the script's pure functions offline.
- `uv run tools/fetch_tokenizers.py verify` checks generated files against the manifest offline, after a fetch.
- `node test/count_parity.mjs` compares the browser tokenizer runtime with the Rust sample counts recorded by fetch. Run after a complete fetch.
- `node --test test/unit/` runs `unit/classify.test.mjs`, `router.test.mjs`, `estimate.test.mjs`, `pricing.test.mjs`, `core.test.mjs`, and `worker.test.mjs` for classification, routing, estimation, pricing, rounding, worker lifecycle and tokenizer reconstruction.
- `TS_PORT=8811 UV_CACHE_DIR="$PWD/.uv-cache" npx playwright test` runs `engine.spec.mjs` in Playwright Chromium over both `file://` and local HTTP. The HTTP server uses `uv run --no-project python`; no browser download is needed.
- `npm test` runs the unit and browser suites. `test/fixtures/samples.js` contains the sample text for the offline browser page; regenerate it if the samples change.
