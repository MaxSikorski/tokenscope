# Tokenscope

**See how many tokens your text is, and what it'll cost, before you send it to an AI model.**

Paste a prompt or drop in a file, pick a model, and Tokenscope shows the token count, how the text splits into
tokens, how much of the context window it fills, and the estimated cost. It covers the newest models from
Anthropic, OpenAI, Google and xAI, plus the open-weight families on OpenRouter: DeepSeek, Qwen, Kimi, GLM,
MiniMax, Tencent Hy, Amazon Ergo, Mistral, Gemma and more.

**Try it: [maxsikorski.github.io/tokenscope](https://maxsikorski.github.io/tokenscope/)**

## Why I made this

I use a handful of frontier models and a growing list of open-weight ones, and I wanted one simple page that
answers "how big is this, and what will it cost?" for all of them. The tools I found each covered part of
it: one provider, or a model list that was already out of date, or my text going to a server. So I built my
own: plain HTML, CSS and JavaScript, running entirely in your browser.

## What it does

- **Exact counts where the tokenizer is public.** OpenAI's models and the open-weight families are counted with
  their real tokenizers, right in your browser. Tokenizers with an open license (Apache-2.0 or
  MIT) are stored in the repo; the rest download straight from Hugging Face with one click.
- **Honest estimates where it isn't.** Anthropic, Google and xAI don't publish their tokenizers, and some
  open-weight models aren't public on Hugging Face yet. Those counts are estimates, clearly labeled, calibrated
  against real counts where possible, and rounded up by 10%. I'd rather under-promise.
- **See the split.** A colorful token view shows exactly where each token starts and ends, with token IDs on
  hover.
- **Cost that fits how you work.** Input cost, an expected-output box, cached-input and batch prices where a
  model has them, and a "× runs" multiplier.
- **Compare at a glance.** One paste, a table of your pinned models side by side.
- **Files, not just text.** Drop in text or code files, PDFs, or a whole folder for per-file counts and a total.

## Private by design

- **Your text never leaves your browser.** No analytics, no logging, no uploads.
- **No network calls on its own.** The page only goes online when you press a button, and it tells you where
  it's going: **Refresh models** (OpenRouter's free public model list) or **Get exact count** (a tokenizer file
  from Hugging Face).
- **No accounts and no API keys** for anyone using the page.

## How the counts work

| Models | How they're counted | Label |
| --- | --- | --- |
| OpenAI | OpenAI's own `o200k` tokenizer | Exact for models known to use it; a brand-new generation shows Estimate until confirmed |
| Open-weight (DeepSeek, Qwen, Kimi, MiniMax, Tencent Hy, Amazon Ergo, Mistral, Gemma, MiMo, …) | The model's own tokenizer from Hugging Face | Exact once its tokenizer is stored or downloaded; Estimate until then, or while its repo isn't public |
| Anthropic, Google, xAI and other closed models | A reference count × a measured ratio for that model, +10% | Estimate |

Before building the page, I checked that the browser tokenizer gives exactly the same counts as the official
tokenizers for all ten families I picked. The results are in [docs/SPEC.md §10](docs/SPEC.md#10-risk-checks-done-2026-12-04).

The estimates come from real measurements. I sent the same sample texts to each closed model through OpenRouter
and compared the token counts it reported with OpenAI's `o200k`. On 2026-12-04, Claude's newer tokenizer (Claude
4.7 and later) used about 1.51× as many tokens as `o200k`, against 1.21× for Claude 4.6. That's in line with
Anthropic's own "about 30% more tokens". Gemini 4 came in at about 1.08×, Grok and GPT-6 at 1.00×. Each estimate
uses the ratio for the kind of text you pasted (prose, code, JSON, other languages or emoji) and then adds the 10%
margin. The numbers live in [`data/calibration.js`](data/calibration.js).

## Staying current

New models show up all the time, so nothing here is a hand-typed list:

- The model list and prices come from [OpenRouter](https://openrouter.ai)'s public catalog. A weekly job keeps
  the copy in this repo fresh, and the **Refresh models** button updates it anytime.
- Paste any OpenRouter model ID (like `moonshotai/kimi-k3`) to jump straight to that model.
- Open-weight models that aren't stored yet can download their exact tokenizer on demand.

## Running it

- **Online:** [maxsikorski.github.io/tokenscope](https://maxsikorski.github.io/tokenscope/). The first count
  downloads the tokenizer it needs (a few MB), and your browser caches it after that.
- **Offline:** download `tokenscope-offline.zip` from the [latest offline copy](https://github.com/MaxSikorski/tokenscope/releases/tag/latest)
  (rebuilt weekly with the newest model list), unzip it, and double-click `index.html`. Works in Chrome, Brave,
  Edge and other Chromium browsers with no server and no install.
- **From source:** `git clone https://github.com/MaxSikorski/tokenscope.git`, then open `index.html`.

## Built with

- [@huggingface/tokenizers](https://github.com/huggingface/tokenizers.js) (Apache-2.0) for counting in the browser
- [pdf.js](https://github.com/mozilla/pdf.js) (Apache-2.0) for reading PDFs
- [GSAP](https://gsap.com) ([GSAP Standard License](https://gsap.com/standard-license)) for animation
- [OpenRouter](https://openrouter.ai)'s public model catalog for models and prices
- Tokenizer files published by each model's team on [Hugging Face](https://huggingface.co)

Every library and tokenizer is stored in this repo and pinned by its SHA-256. Nothing loads from a CDN.

## License

[MIT](LICENSE) © 2026 Max Sikorski
