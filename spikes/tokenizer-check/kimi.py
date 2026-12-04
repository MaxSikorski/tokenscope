# Convert Kimi's tiktoken.model to a Hugging Face tokenizer.json, then check it against tiktoken itself.
import json, pathlib, sys
import tiktoken
from tiktoken.load import load_tiktoken_bpe
from transformers.convert_slow_tokenizer import TikTokenConverter
d = pathlib.Path(sys.argv[1]); samples = sorted(pathlib.Path(sys.argv[2]).glob("*.txt"))
src = (d / "tokenization_kimi.py").read_text()
# Pull the pattern parts out of the source text (no code from the repo is run).
import ast
mod = ast.parse(src)
pat = None
for node in ast.walk(mod):
    if isinstance(node, ast.Assign) and any(getattr(t, "id", None) == "pat_str" for t in node.targets):
        call = node.value  # "|".join([...])
        pat = "|".join(ast.literal_eval(call.args[0]))
assert pat, "pattern not found"
ranks = load_tiktoken_bpe(str(d / "tiktoken.model"))
enc = tiktoken.Encoding(name="kimi", pat_str=pat, mergeable_ranks=ranks, special_tokens={})
ref = {s.name: len(enc.encode(s.read_text(encoding="utf-8"), disallowed_special=())) for s in samples}
tok = TikTokenConverter(vocab_file=str(d / "tiktoken.model"), pattern=pat).converted()
out = d / "tokenizer.json"
tok.save(str(out))
hf = {s.name: len(tok.encode(s.read_text(encoding="utf-8"), add_special_tokens=False).ids) for s in samples}
print("pattern:", pat[:80], "...")
print("tiktoken:", ref); print("converted:", hf); print("MATCH" if ref == hf else "DIFF")
print("size MB", round(out.stat().st_size / 1e6, 2))
