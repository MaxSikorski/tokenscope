# Tests

- `uv run tools/fetch_tokenizers.py --self-test` checks the script's pure functions offline.
- `uv run tools/fetch_tokenizers.py verify` checks generated files against the manifest offline, after a fetch.
- `node test/count_parity.mjs` compares the browser tokenizer runtime with the Rust sample counts recorded by fetch. Run after a complete fetch.
- `uv run tools/calibrate.py --self-test` exercises calibration selection, pricing, refusals, and the fake HTTP layer offline without a key.
- `uv run tools/calibrate.py --dry-run` prints the selected models and estimated cost without a key or requests. A live calibration is paid and requires an OpenRouter key.
