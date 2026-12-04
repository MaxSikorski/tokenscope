# Tokenizer spike (2026-12-04)

Throwaway scripts behind docs/SPEC.md §3.2 and §10 risks 1, 3 and 5. They become `tools/fetch_tokenizers.py`.

- `fetch.py <outdir> <repo>...` finds and downloads each repo's tokenizer file from Hugging Face.
- `ref.py <tokdir> <samples>` counts with the official Rust `tokenizers` and `tiktoken`:
  `uv run --with tokenizers --with tiktoken python ref.py tok ../../data/samples`
- `js.cjs <tokenizers.cjs> <tokdir> <samples>` counts with `@huggingface/tokenizers` in Node.
- `kimi.py <kimi dir> <samples>` converts Kimi's `tiktoken.model` to `tokenizer.json` (reads the pattern as text,
  runs none of the repo's code) and checks it against `tiktoken`.
