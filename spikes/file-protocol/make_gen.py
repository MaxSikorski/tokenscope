# Builds gen/ for test.html (spike for docs/SPEC.md §10 risk 2).
# Usage: uv run python make_gen.py <tokenizers.min.cjs> <pdf.min.mjs> <pdf.worker.min.mjs> <tokenizer.json> <tokenizer_config.json> <sample.pdf>
# Get the inputs with: npm pack @huggingface/tokenizers@0.2.0 pdfjs-dist@6.5.438, ../tokenizer-check/fetch.py, cupsfilter.
import base64, json, pathlib, sys
if len(sys.argv) != 7:
    sys.exit(__doc__ or "see the usage line at the top of make_gen.py")
hf_cjs, pdf, pdf_worker, tok, tok_cfg, sample_pdf = map(pathlib.Path, sys.argv[1:])
gen = pathlib.Path(__file__).with_name("gen"); gen.mkdir(exist_ok=True)
s = lambda p: json.dumps(p.read_text(encoding="utf-8"), ensure_ascii=False)
wrapped = "(function(){var module={exports:{}};var exports=module.exports;" + hf_cjs.read_text(encoding="utf-8") + ";window.HFTok=module.exports;})();"
(gen / "hf-src.js").write_text("window.HF_SRC=" + json.dumps(wrapped, ensure_ascii=False) + ";", encoding="utf-8")
(gen / "pdfjs-src.js").write_text(f"window.PDFJS_SRC={s(pdf)};window.PDFJS_WORKER_SRC={s(pdf_worker)};", encoding="utf-8")
(gen / "tok-deepseek.js").write_text(f"window.TOKDATA={{json:{s(tok)},config:{tok_cfg.read_text(encoding='utf-8')}}};", encoding="utf-8")
(gen / "sample-pdf.js").write_text('window.SAMPLE_PDF_B64="' + base64.b64encode(sample_pdf.read_bytes()).decode() + '";', encoding="utf-8")
print("wrote", ", ".join(sorted(p.name for p in gen.iterdir())))
