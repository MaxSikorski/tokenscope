# Tokenscope — spec

Written 2026-12-04. Status: agreed design; risk checks done (§10); tokenizer generations, content-type ratios and tiered prices added 2026-12-04 (§3.2, §4.2, §6); app not built yet.

## 1. What it is

A web page where you paste text or drop files, pick a model, and see:

- how many tokens it is,
- how the text splits into tokens (for models whose tokenizer is known),
- how much of the model's context window it fills,
- what it would cost to send.

It covers the newest models from every major lab (Anthropic, OpenAI, Google, xAI, Amazon) and the open-weight
families on OpenRouter (DeepSeek, Qwen, Kimi, GLM, MiniMax, Tencent Hy, Ergo, Llama, Mistral, Gemma, …).

Hosted on GitHub Pages as `maxsikorski.github.io/tokenscope`, public but not promoted. Also runs from a
downloaded copy by double-clicking `index.html`.

## 2. Ground rules

1. **Offline by default.** The page makes no network request on its own. Every outside call is started by a
   button the user presses, and says where it goes.
2. **Pasted text never leaves the browser.** No analytics, no logging, no upload. Say so on the page.
3. **No secrets in the site.** Max's OpenRouter key is never in the repo or the page. Paid calls happen only in
   a script Max runs on his own machine (§7).
4. **Vanilla, no build step.** Plain HTML, CSS and JavaScript. Libraries and tokenizer files are stored in the
   repo, pinned by SHA-256, never loaded from a CDN.
5. **Works from `file://` in Chromium browsers.** That means no `fetch()` of local files and no ES-module
   imports of local files: stored data ships as classic `.js` files that set a global, and they are loaded on
   demand by adding a `<script>` tag. Safari from `file://` is best effort; the hosted site works everywhere.
6. **Honest numbers.** Every count carries a badge: **Exact**, or **Estimate** (with the +10% margin, §6).
7. **Sikorski Design System** (`~/Projects/base-LLM-any-project-template/docs/STYLE_DESIGN_GUIDE.md`): copy its
   blocks, use its offline variant (§5.4 of the guide), pass `tools/check_design_conformance.py`.

## 3. Where the data comes from

### 3.1 Model catalog — OpenRouter, free, no key

`GET https://openrouter.ai/api/v1/models` is public, needs no key, sends `Access-Control-Allow-Origin: *`, and
is about 0.9 MB. Checked 2026-12-04: 470 models. Fields used per model:

| Field | Use |
| --- | --- |
| `id`, `name`, `created` | picker, newest-first sorting, "newest flagship" choice |
| `context_length`, `top_provider.max_completion_tokens` | context gauge |
| `pricing.prompt`, `pricing.completion` (USD per token, as strings) | cost |
| `pricing.input_cache_read` (346 of 470 models) | cached-input price |
| `pricing.overrides` (85 of 470 models): a list of `{min_prompt_tokens, prompt, completion, input_cache_read, …}` (long-prompt tiers) or `{utc_start, utc_end, prompt, …}` (time-of-day prices, HHMM in UTC, may wrap past midnight) | tiered and time-of-day prices (§4.2) |
| `architecture.tokenizer` (`GPT`, `Claude`, `Gemini`, `Grok`, `Qwen`, `DeepSeek`, `Other`, `Router`, …) | counter routing |
| `is_open_weight`, `hugging_face_id` (all 181 open-weight models have one) | where to get an exact tokenizer |

Notes from the 2026-12-04 snapshot:

- `Other` is the largest tokenizer group (139). It covers GLM, Kimi, MiniMax, Tencent Hy and Ergo, so routing
  must lean on `hugging_face_id`, not on `architecture.tokenizer`.
- Variants such as `:batch` and `:tee` share the base model's tokenizer. Group them under one picker entry.
- `Router` entries (`~google/gemini-neon-latest`, `~moonshotai/kimi-pro-latest`, …) are "latest" aliases.
  Show them as aliases of the model they currently point to, not as separate models.
- Some `hugging_face_id` repos are not public yet (`zai-org/GLM-5.4` returned 401). Those fall back to an
  estimate.

The catalog ships as `data/catalog.js` (a dated snapshot) and is refreshed in two ways:

- **Weekly GitHub Action** (§8), free, so the hosted site is at most a week old.
- **"Refresh models" button** on the page. It calls the same free endpoint from the visitor's own browser and
  keeps the result in browser storage. It costs Max nothing, so no rate-limiting is needed.

### 3.2 Tokenizers

**One runtime for everything:** `@huggingface/tokenizers` 0.2.0 (Apache-2.0, zero dependencies, 37 KB
minified). Checked 2026-12-04: on the five sample texts it gives the same count as the official Rust
`tokenizers` library for all ten families below, and OpenAI's own `gpt-oss` `tokenizer.json` gives the same count
as `tiktoken`'s `o200k_base`. So no separate tiktoken library is needed.

| Kind | How it is counted | Badge |
| --- | --- | --- |
| OpenAI (`GPT`) | `o200k_base`, from OpenAI's own `openai/gpt-oss-safeguard-20b` `tokenizer.json` | Exact for models known to use it; Estimate for a new generation until confirmed |
| Open-weight with a standard `tokenizer.json` (DeepSeek V4.1, MiniMax M3.1, Tencent Hy4, Ergo, Mistral Large 4, Gemma 4, MiMo, …) | stored or downloaded `tokenizer.json` | Exact |
| Qwen4 | ships `tokenizer-compat/tokenizer.json` next to its `tiktoken.model`; use that | Exact |
| Kimi K3.x | ships only `tiktoken.model` plus Python. `tools/fetch_tokenizers.py` reads the split pattern from the Python file as text (never runs it) and converts the ranks to a `tokenizer.json` with `transformers`' `TikTokenConverter`. Checked: same counts as `tiktoken` and in the browser | Exact |
| Closed (Claude, Gemini, Grok, Nova, closed Qwen/GLM, …) | reference count × calibrated ratio for the input's content type and the model's tokenizer generation (§6) | Estimate |
| Anything unknown | `o200k_base` × 1.0 | Estimate |

**Tokenizer generations.** A lab can change its tokenizer between model generations, and OpenRouter keeps
older models listed. So a closed family is split into generations, and each model belongs to exactly one.
Anthropic's docs (pricing, token counting and models overview pages, checked 2026-12-04) say Claude 4.7 and later
use a newer tokenizer that makes about 30% more tokens for the same text than earlier Claude models (roughly
1×–1.35× depending on content; 1M tokens ≈ 555k words, against ≈ 750k before). On OpenRouter that means:

| Generation | Claude models on OpenRouter (2026-12-04) |
| --- | --- |
| `claude-1` (old tokenizer) | Opus 4.1, 4.5, 4.6; Sonnet 4.5, 4.6; Haiku 4.5 |
| `claude-2` (tokenizer from Opus 4.7 on) | Opus 4.7, 4.8, 5, 5.5; Sonnet 5, 5.5; Haiku 5.5; Fable 5, 5.1, 5.2 |

The generation table lives in `data/generations.js`, keyed by model-ID pattern, so it can grow without code
changes. Rules: a model that matches no pattern joins its family's **newest** generation (new models almost
always ship on the newest tokenizer, and erring high is the safe side). When a lab is known to have changed its
tokenizer, the table gets a new generation and calibration measures it. For other closed families (Gemini, Grok,
Nova, …) there is one generation each until data shows otherwise: calibration flags a family whose measured
models differ by more than 10% from each other, and that is the signal to split it.

**Licenses decide what's stored (Max, 2026-12-04).** A tokenizer file comes under its model's license, and
storing it in this public repo means redistributing it. So only tokenizers whose model license is Apache-2.0
or MIT are stored in the repo: o200k (Apache-2.0), Qwen4 (Apache-2.0), DeepSeek V4.1 (MIT), Gemma 4 (Apache-2.0)
and MiMo V2.6 (MIT), about 52 MB. Models under their own licenses (Kimi K3.1, MiniMax M3.1, Tencent Hy4, Amazon
Ergo, Mistral Large 4 on 2026-12-04) use **Get exact count**: the visitor's browser downloads the file straight
from Hugging Face and caches it, so nothing is redistributed. `tools/fetch_tokenizers.py fetch --include-local`
can also store them on Max's own machine in git-ignored `tokenizers/local/`, which the page loads when present.
Every stored file's license is recorded in `vendor/MANIFEST.json` and `data/tokenizers.js`.

Stored files are lazy-loaded, one `.js` wrapper each, hashes in `vendor/MANIFEST.json`. Each is minified and
stored as a JSON string (`JSON.parse` of a string is faster than a JS object literal). Measured 2026-12-04: 108
MB for all ten, of which the five stored ones are about 52 MB. GitHub Pages serves them gzipped, so a
visitor downloads 2–5 MB for the one they pick.

Not available without a Hugging Face login on 2026-12-04 (these fall back to an estimate until public):
`zai-org/GLM-5.4`, `stepfun-ai/Step-5`, `meta-models/Muse-Spark-Open` (gated).

Any other open-weight model (picked from the catalog or pasted by ID) shows the estimate at once, plus a button:
**"Get exact count — download 8.2 MB tokenizer from Hugging Face"**. The app lists the repo's files through the
Hugging Face API to find the right one (`tokenizer.json`, `tokenizer-compat/tokenizer.json`, or a known adapter
format), downloads it, checks that it parses, and keeps it in IndexedDB. From then on, that model is exact and
offline.

## 4. The page

Layout follows the design guide: house header with theme toggle, short intro in the 600px column, then a wider
tool area (about 1100px on desktop, stacked on a phone).

### 4.1 Input

- Large text box, and a drop zone for the whole tool area.
- **Text and code files**: `.txt .md .json .jsonl .csv .tsv .log .xml .yaml .yml .toml .html .css .js .ts
  .py .rb .go .rs .java .c .cpp .h .sh .sql` and any other file that decodes as UTF-8 text.
- **PDF**: text extracted with a stored copy of pdf.js. Scanned PDFs with no text layer say so.
- **Several files or a folder**: a per-file table (name, size, tokens) plus a total. Binary files are skipped and
  listed as skipped. Above 50 MB of total text, ask before counting.
- Clear button. Character, word and line counts always shown.
- Counting runs off the main thread (a worker created from a Blob URL, which works from `file://`), so large
  inputs don't freeze the page.

### 4.2 Model in focus

- Searchable picker grouped by lab, newest first, with the badge (Exact or Estimate) next to each name.
- **Paste an OpenRouter ID** (`moonshotai/kimi-k3`, `anthropic/claude-opus-5.5`, …) into the same box to jump
  straight to it. An unknown ID offers "Refresh models" to look it up.
- Results card:
  - **Tokens.** Big number. For estimates: `~11,000 tokens · est. +10%`, with the raw estimate and the
    calibration date in small print.
  - **Context gauge.** Percent of the context window, warning at 80% and 100%.
  - **Cost.** Input cost; an **Expected output** box (default 0, quick picks 1k / 4k / 16k) that adds output
    cost; **Cached input** price where listed; **Batch price** toggle where a `:batch` variant exists;
    **× runs** box (default 1) multiplying the whole thing.
  - **Tiered prices.** Providers bill on the full prompt, which includes a small fixed chat wrapper, so the
    tier check uses the count (padded, for estimates) **plus** that model's measured wrapper overhead from
    calibration (its generation's, if the model wasn't measured; 50 tokens if nothing is known). The tier is the
    override with the highest `min_prompt_tokens` that this total reaches, whatever order the list comes in. The
    whole request is priced at that tier, as the providers bill it. The card says so next to the cost, for example "Long-prompt price: over 100k tokens, $0.50/M input". Near
    a threshold (within 10% below it), the card warns that the price may jump. Example: Claude Haiku 5.5 is
    $0.10/M input up to 100k prompt tokens and $0.50/M beyond, so getting this wrong understates the cost 5×.
    The compare table and the × runs total use the same rule.
  - **Time-of-day prices.** Some models (MiniMax and Tencent Hy on 2026-12-04) charge different prices by UTC
    time of day. The card uses the window that contains the current time, says "price changes by time of day",
    and shows the other window's price and when it starts. Long-prompt tiers and time windows can't be combined
    on one model in today's data; if both appear, the time window picks the base prices and the long-prompt tier
    applies on top.
- Prices are shown to sensible precision (`$0.0042`, not `$0.004213999`).

### 4.3 Token view

- **On by default for Exact models.** Hidden for estimates, because their splits would be made up. Instead it
  says why.
- Each token is a rounded chip. Whitespace is shown as `·` and newlines as `↵`. Hover shows the token ID and
  index.
- **Color:** this is the one place the black-and-white page gets color, and it should feel friendly and lively
  while staying elegant. Use a palette in the spirit of Apple's system colors (blue, indigo, purple, pink, red,
  orange, yellow, green, mint, teal, cyan) as translucent tints that cycle by token. Each has a tuned set for
  dark mode and one for light mode, with text contrast checked in both. Hovering a chip brightens it with a soft
  glow. Everything around the token view stays black, white and gray.
- Over about 20,000 tokens, render the first 20,000 and offer "show all".

### 4.4 Compare table

- Below the results: one row per pinned model, showing tokens (with badge), context %, and cost under the same
  output, cache, batch and runs settings. Sortable by any column.
- **Default pins** are picked from the catalog on each refresh: the newest flagship from Anthropic, OpenAI,
  Google and xAI, plus the four newest open-weight flagships (by `created`, among models with the highest
  price tier in their family). The user's own pins are saved in browser storage and listed first.

### 4.5 Status and explainer

- Header badge: **Offline** / **Catalog: 2026-12-01** (snapshot date) / **Catalog: refreshed today**.
- **"How the counts work"**, collapsed by default, a few short paragraphs: exact vs estimate, what calibration
  is and when it was last run, why estimates carry +10%, and that the text never leaves the browser.
- Footer: links to the repo, the offline zip and the license.

## 5. Model routing

```
pick model
├─ stored or downloaded exact tokenizer for its family/repo?  → Exact
├─ open-weight with a public hugging_face_id?                 → Estimate now + "Get exact count" button
├─ calibration entry for this model (or its base model)?      → Estimate = reference × model ratio[content type] × 1.10
├─ calibration entry for its family's generation?             → Estimate = reference × generation ratio[content type] × 1.10
└─ nothing known                                              → Estimate = o200k × 1.00 × 1.10
```

`reference` is `o200k_base`, except where calibration shows a different reference tracks a family more closely
(for example the Gemma tokenizer for Gemini). §6 decides that from data, not by assumption.

## 6. Estimates and calibration

**Safety margin:** every estimate is multiplied by **1.10** and rounded up to two significant figures. Exact
counts are never padded.

**Calibration** measures how a closed model's token count compares with the reference:

- `data/samples/` holds a fixed set of texts, about 4,000 reference tokens in all: English prose, code (several
  languages), JSON/structured data, non-English (CJK, Cyrillic, Arabic), and emoji/mixed.
- For each model, send each sample through OpenRouter with the smallest allowed output and reasoning turned off
  where possible, then read `usage.prompt_tokens`. Subtract the model's fixed chat-wrapper overhead, measured by
  also sending a one-character prompt.
- Store per model: the ratio per sample category, an overall ratio (weighted toward prose and code), which
  reference was used, the run date, and the measured overhead.
- **The app uses the ratio for the input's content type (in v1).** Anthropic says the Claude increase ranges
  from about 1× to 1.35× depending on content, so one overall ratio could land above the 10% margin on, say,
  dense code. A small deterministic classifier in the counting worker scores the input on cheap signals
  (share of non-Latin letters, share of `{}[]":,` characters, code markers like `function`, `def`, `;`
  line endings and indentation, emoji share) and picks one of the five sample categories. Each category gets a score from 0 to 1. When the runner-up is within 0.15 of the top score, the input counts
  as mixed and uses the **highest** ratio among the categories within 0.15 of the top, so the estimate errs
  high. Multi-file input is classified per file and summed. The results card names the category used ("counted
  as code"). The classifier has its own tests on the sample texts plus edge cases.
- **Which models:** the newest few from each closed family's generation (Claude `claude-1` and `claude-2`, GPT,
  Gemini, Grok, Nova and any other closed family with current models), about 12–16, and at least one model per
  generation. Variants are measured once through their base model. A generation's ratio for each category is the
  median of its measured models.

## 7. Scripts (run with `uv`, each with `--self-test`)

| Script | Network | What it does |
| --- | --- | --- |
| `tools/update_catalog.py` | OpenRouter, free | Fetches the catalog, keeps only the fields in §3.1 (including every `pricing.overrides` tier), groups variants and aliases, writes `data/catalog.js` with the date. `--self-test` fails if any source model with overrides loses them. |
| `tools/fetch_tokenizers.py` | Hugging Face, free | Downloads the stored tokenizer set, records SHA-256 and size in `vendor/MANIFEST.json`, writes the `.js` wrappers; refuses any input whose pinned SHA-256 doesn't match. `verify` re-checks every file and pin offline; `fetch --include-local` also stores the local-only tokenizers in git-ignored `tokenizers/local/`. |
| `tools/calibrate.py` | OpenRouter, **paid** | Reads the key from the macOS Keychain (service `tokenscope-openrouter`) inside its own process, or from `OPENROUTER_API_KEY`; never prints, logs or writes it. `--dry-run` prints the model list and estimated cost without sending anything. `--max-usd` (default 0.75) aborts before starting if the estimate is higher. Picks models per §6 using `data/generations.js` (at least one per generation). Writes `data/calibration.js`: per model its generation, the reference used, a ratio per content category, an overall ratio, the wrapper overhead and the run date; per generation the median ratio per category and a `spread` flag when its models differ by more than 10%. Max runs it by hand, about monthly, then commits the result. |

Max's OpenRouter key has a hard spend cap on OpenRouter's side (about $3). Expected cost per calibration run is
about $0.20–$0.50.

## 8. Publishing

- **Repo:** `tokenscope`, public, MIT license.
- **GitHub Pages:** served from the release branch.
- **Weekly Action:** Every Monday and on manual dispatch, refreshes the catalog and commits changes as the GitHub Actions bot. It fast-forwards `release` only when its head matches `main` before the refresh; otherwise it leaves `release` alone. The ZIP is a snapshot of the release branch (or main before the release branch exists); it publishes the ZIP and checksum on a rolling `latest` release. It uses the built-in token; calibration never runs in CI.
- GitHub Pages uses the 'GitHub Actions' source. `pages.yml` deploys the `release` branch on every push to it, after each successful weekly refresh, and on demand. Max sets Settings → Pages → Source: GitHub Actions once.
- **Getting a local copy:** the page links to the zip; the README also gives `git clone` instructions.

## 9. Layout

```
index.html
css/tokenscope.css
js/
  app.js            wiring and state
  catalog.js        load snapshot, refresh, grouping, default pins
  router.js         §5
  counters/         hf-tokenizer.js, estimate.js, classify.js (content type, §6), pricing.js (tiers, §4.2)
  ui/               input.js, results.js, token-view.js, compare.js, explainer.js
  worker.js         counting worker source (started from a Blob URL)
vendor/             HF tokenizer runtime, pdf.js (source-as-string), MANIFEST.json
tokenizers/         one .js wrapper per stored tokenizer
data/               catalog.js, calibration.js, generations.js, samples/
tools/              the three scripts
test/               reference-count tests per tokenizer; routing and cost-math tests
.github/workflows/weekly.yml
docs/SPEC.md
AGENTS.md, README.md, LICENSE
```

## 10. Risk checks (done 2026-12-04)

1. **Browser tokenizer runtime — passed.** `@huggingface/tokenizers` 0.2.0 matches the official Rust library on
   all ten families and `tiktoken` on o200k (§3.2). It ships only ESM/CJS, but the CJS file has no `require`
   calls, so `tools/fetch_tokenizers.py` wraps it in a classic-script shell that sets a global.
2. **`file://` in Chromium — passed.** `spikes/file-protocol/` (`node run.mjs`, Playwright's headless Chromium 151, also its Chrome for Testing build):
   lazy `<script>` load of a 10 MB tokenizer (69 ms), counting in a Blob-URL worker (about 0.2 s including
   tokenizer load), IndexedDB with a 10 MB value, localStorage, pdf.js (ESM loaded with `import()` of a Blob URL
   made from its source stored as a string, worker also from a Blob URL), and `fetch` to OpenRouter, Hugging
   Face files and the Hugging Face API. The pattern for any ESM-only library: store its source as a string in a
   classic `.js` file, then `import(URL.createObjectURL(new Blob([src])))`. Note: the Claude app's built-in
   browser shows `file://` pages as a static snapshot, so it can't run this test; use the headless runner.
3. **Kimi adapter — passed** (§3.2): converted `tokenizer.json` matches `tiktoken` and runs in the browser.
4. **OpenRouter counts — confirmed in the docs, live check waits for the key.** OpenRouter's Usage Accounting
   page says input and output counts use the model's native tokenizer. `tools/calibrate.py` starts with a self-
   check: it sends one sample to an open-weight model whose exact count we know (DeepSeek V4.1) and refuses to
   continue if the overhead-subtracted count is off by more than 1 token.
5. **Size budget — passed.** 108 MB for all ten tokenizers; after the license decision only five are stored, about 52 MB (§3.2).

## 11. Not in version 1

- Images, audio and video tokens.
- Word (`.docx`) files.
- Chat-format overhead (system prompts, tool definitions).
- Accounts, history, or anything server-side.
