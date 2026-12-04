# Tests

## Offline checks
- `uv run tools/fetch_tokenizers.py --self-test` checks the script's pure functions offline.
- `uv run tools/fetch_tokenizers.py verify` checks generated files against the manifest offline, after a fetch.
- `node test/count_parity.mjs` compares the browser tokenizer runtime with the Rust sample counts recorded by fetch. Run after a complete fetch.

## Unit tests (`node --test test/unit/`)
- `classify.test.mjs`, `router.test.mjs`, `estimate.test.mjs`, `pricing.test.mjs`, `core.test.mjs`, `worker.test.mjs`: classification, routing (including browser-cached tokenizers routing as exact), estimation, pricing, rounding, worker lifecycle (including a preloaded cached tokenizer), tokenizer reconstruction.
- `catalog-transform.test.mjs`: runs `update_catalog.transform()` (through `uv run --no-project python`, the same code `--offline test/catalog_fixture.json --no-hf` runs, without writing `data/catalog.js`) and `js/catalog-transform.js` on the fixture and requires identical output; also the price rules and keeping bundled tokenizers by Hugging Face repo.

## Browser tests (`TS_PORT=8812 UV_CACHE_DIR="$PWD/.uv-cache" npx playwright test`)
Every spec runs in Playwright's own Chromium in two projects: `file` (opens `index.html` from disk) and `http` (a local `uv run --no-project python -m http.server` on `TS_PORT`). No test reaches the real network: every outside host is aborted (`test/support.mjs`), and openrouter.ai and huggingface.co are answered by route mocks where a test needs them.

| Spec | What it covers |
| --- | --- |
| `engine.spec.mjs` | worker counts for every sample match the recorded counts |
| `input.spec.mjs` | item 1: character/word/line counts, 250 ms debounce (fake clock), Clear, dropped files with a per-file table, binary files skipped (NUL byte, bad UTF-8), folder walk through `webkitGetAsEntry`, PDF text and PDF without a text layer, the 50 MB question, the file picker, zeros (not a pending mark) when every dropped file is skipped or empty |
| `picker.spec.mjs` | item 2: grouped by lab, newest first, badges, click to select, OpenRouter id / `:batch` / `~alias` jumps, unknown id offers Refresh, arrow keys and Enter with no matches |
| `results.spec.mjs` | item 3: estimate format with raw count, category and "not calibrated yet" (calibration blocked), calibrated estimates for a measured model (its own per-category ratio) and for an unmeasured model in a measured generation (the generation ratio), each with the calibration date, expected values computed from `data/calibration.js` and `expected_counts.json`, unpadded exact counts, context gauge at 80% and 100%, cost with output / cached share / runs, Batch toggle, long-prompt tier and near-threshold notes, time-of-day prices (fixed clock), the :batch id and Batch toggle (unchecking returns base prices, cleared on model change), an explicit :tee variant keeps its price with Batch on |
| `token-view.spec.mjs` | item 4: one chip per token, `·` and `↵` plus a line break, neighbours never share a color, hover (glow, scale, tooltip with id and index), first 20,000 then Show all, estimate reason, toggle, tooltip placed next to its chip (it lives on <body>), price settings leave the chips untouched |
| `compare.spec.mjs` | item 5: default pins (rule re-derived in the test; "mythos" models never pinned), row contents, user pins first and saved in `ts.pins`, sorting, one count per tokenizer, click to focus, — for the cost of a row still counting |
| `exact-download.spec.mjs` | item 6: Get exact count with a mocked huggingface.co, SHA-256 and git-blob SHA-1 checks, refusal on a mismatch, IndexedDB cache used offline on the next visit, tiktoken.model message, download progress stays with its own model |
| `refresh.spec.mjs` | item 7: header badge, Refresh with a mocked openrouter.ai, tokenizers kept by repo, saved catalog after reload, unknown id found by a refresh, failed refresh |
| `explainer.spec.mjs` | item 8: collapsed explainer ("not calibrated yet" with calibration blocked, the run date with it present), footer links, privacy note by the input |
| `network.spec.mjs` | item 9: zero requests to non-local hosts during load, typing, model changes and toggles; the buttons name their hosts |
| `contrast.spec.mjs` | token chip text is at least 4.5:1 on all 11 tints, at rest and hovered, in dark and light |
| `header.spec.mjs` | theme toggle on `<html>` with the `theme` key, logo reload, 1100px tool area that stacks on a phone, blocked localStorage doesn't stop the page |

`test/support.mjs` holds the shared helpers (page URL per project, network blocking, file drops, a tiny PDF writer). `openPage(page, info, { calibration: false })` gives the uncalibrated state in both projects: the HTTP request for `data/calibration.js` gets a 404 and an init script pins `TS.calibration` to null (file:// requests can't be routed).

## Looking at the page
`node test/screenshots.mjs` writes full-page screenshots (dark and light, 1280×900 and 375×812, a sample pasted, an exact model selected) to `test/screenshots/` (git-ignored).

`npm test` runs the unit and browser suites. `test/fixtures/samples.js` contains the sample text for the offline engine page; regenerate it if the samples change.
- `uv run tools/calibrate.py --self-test` exercises calibration selection, pricing, refusals, and the fake HTTP layer offline without a key.
- `uv run tools/calibrate.py --dry-run` prints the selected models and estimated cost without a key or requests. A live calibration is paid and requires an OpenRouter key.
- `node --test test/unit/` runs `unit/classify.test.mjs`, `router.test.mjs`, `estimate.test.mjs`, `pricing.test.mjs`, `core.test.mjs`, and `worker.test.mjs` for classification, routing, estimation, pricing, rounding, worker lifecycle and tokenizer reconstruction.
- `TS_PORT=8811 UV_CACHE_DIR="$PWD/.uv-cache" npx playwright test` runs `engine.spec.mjs` in Playwright Chromium over both `file://` and local HTTP. The HTTP server uses `uv run --no-project python`; no browser download is needed.
- `npm test` runs the unit and browser suites. `test/fixtures/samples.js` contains the sample text for the offline browser page; regenerate it if the samples change.
