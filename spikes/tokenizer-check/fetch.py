# Spike: find and download the tokenizer file for each repo; print size and sha256.
import hashlib, json, sys, urllib.request, urllib.error, pathlib
OUT = pathlib.Path(sys.argv[1])
REPOS = sys.argv[2:]
def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "tokenscope-spike"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()
for repo in REPOS:
    try:
        meta = json.loads(get(f"https://huggingface.co/api/models/{repo}?expand[]=siblings&expand[]=gated"), strict=False)
    except urllib.error.HTTPError as e:
        print(f"{repo}: API {e.code}"); continue
    names = [s["rfilename"] for s in meta.get("siblings", [])]
    pick = [n for n in ("tokenizer.json", "tokenizer-compat/tokenizer.json") if n in names]
    extra = [n for n in names if n.endswith(("tiktoken.model", ".tiktoken")) or n.startswith("tokenization_")]
    cfg = "tokenizer_config.json" if "tokenizer_config.json" in names else ("tokenizer-compat/tokenizer_config.json" if "tokenizer-compat/tokenizer_config.json" in names else None)
    files = pick[:1] + ([cfg] if cfg else []) + ([] if pick else extra)
    if not files:
        print(f"{repo}: gated={meta.get('gated')} no tokenizer files"); continue
    d = OUT / repo.replace("/", "__"); d.mkdir(parents=True, exist_ok=True)
    for f in files:
        try:
            b = get(f"https://huggingface.co/{repo}/resolve/main/{f}")
        except urllib.error.HTTPError as e:
            print(f"{repo}/{f}: {e.code}"); continue
        (d / f.replace("/", "__")).write_bytes(b)
        print(f"{repo}/{f}: {len(b)/1e6:.2f} MB sha256={hashlib.sha256(b).hexdigest()[:16]} gated={meta.get('gated')}")
