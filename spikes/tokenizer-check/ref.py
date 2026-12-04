import json, pathlib, sys
from tokenizers import Tokenizer
import tiktoken
tokdir = pathlib.Path(sys.argv[1]); samples = sorted(pathlib.Path(sys.argv[2]).glob("*.txt"))
out = {}
enc = tiktoken.get_encoding("o200k_base")
out["tiktoken:o200k_base"] = {s.name: len(enc.encode(s.read_text(encoding="utf-8"), disallowed_special=())) for s in samples}
for d in sorted(tokdir.iterdir()):
    f = d / "tokenizer.json"
    if not f.exists(): f = d / "tokenizer-compat__tokenizer.json"
    if not f.exists(): continue
    t = Tokenizer.from_file(str(f))
    out[d.name] = {s.name: len(t.encode(s.read_text(encoding="utf-8"), add_special_tokens=False).ids) for s in samples}
print(json.dumps(out, indent=1))
