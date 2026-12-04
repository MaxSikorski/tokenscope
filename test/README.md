# Tests

- `uv run tools/fetch_tokenizers.py --self-test` checks the script's pure functions offline.
- `uv run tools/fetch_tokenizers.py verify` checks generated files against the manifest offline, after a fetch.
- `node test/count_parity.mjs` compares the browser tokenizer runtime with the Rust sample counts recorded by fetch. Run after a complete fetch.
