# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Refresh the offline model catalog from OpenRouter and Hugging Face."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import redirect_stderr
from datetime import datetime, timezone
import json
import io
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
SOURCE = "https://openrouter.ai/api/v1/models"
PRELUDE = "(self.TS=self.TS||{}).catalog="
FILES = ("tokenizer.json", "tokenizer-compat/tokenizer.json", "tiktoken.model")


def read_url(url):
    for attempt in range(2):
        try:
            with urlopen(Request(url, headers={"User-Agent": "tokenscope-catalog/1"}), timeout=30) as response:
                return json.loads(response.read(), strict=False)
        except HTTPError as exc:
            if exc.code in (401, 404):
                raise
            if attempt:
                raise
        except (URLError, TimeoutError, OSError, ValueError):
            if attempt:
                raise


def number(value):
    return None if value is None or value == "" else float(value)


def price_number(value):
    value = number(value)
    return None if value == -1 else value


def price(source):
    source = source or {}
    result = {out: price_number(source.get(key)) for out, key in (
        ("in", "prompt"), ("out", "completion"),
        ("cacheRead", "input_cache_read"), ("cacheWrite", "input_cache_write"))}
    result["overrides"] = []
    for tier in source.get("overrides") or []:
        entry = {"minPrompt": number(tier.get("min_prompt_tokens")),
                 "utcStart": number(tier.get("utc_start")),
                 "utcEnd": number(tier.get("utc_end"))}
        if entry["minPrompt"] is None and (entry["utcStart"] is None or entry["utcEnd"] is None):
            print(f"Warning: dropping override without a prompt threshold or complete UTC window: {tier}", file=sys.stderr)
            continue
        entry.update({out: price_number(tier.get(key)) for out, key in (
            ("in", "prompt"), ("out", "completion"),
            ("cacheRead", "input_cache_read"), ("cacheWrite", "input_cache_write"))})
        result["overrides"].append(entry)
    return result


def transform(data):
    entries = data["data"]
    by_id = {entry["id"]: entry for entry in entries}
    models = {}
    dropped = []
    variants = aliases = 0
    folded = {}
    for entry in entries:
        ident = entry["id"]
        target = (entry.get("alias_target") or {}).get("slug")
        if target and target in by_id:
            folded[ident] = ("alias", target)
        elif (entry.get("architecture") or {}).get("tokenizer") == "Router":
            dropped.append(ident)
        elif not target and ":" in ident and ident.rsplit(":", 1)[0] in by_id:
            folded[ident] = ("variant", ident.rsplit(":", 1)[0])
        else:
            lab = ident.split("/", 1)[0]
            tokenizer = (entry.get("architecture") or {}).get("tokenizer")
            models[ident] = {
                "id": ident, "name": entry.get("name"), "lab": lab,
                "created": entry.get("created"), "context": entry.get("context_length"),
                "maxOutput": (entry.get("top_provider") or {}).get("max_completion_tokens"),
                "tokenizer": tokenizer,
                "family": (lab if tokenizer in ("Other", "Router") or not tokenizer else tokenizer).lower(),
                "openWeight": bool(entry.get("is_open_weight")), "hf": entry.get("hugging_face_id") or None,
                "tok": None, "price": price(entry.get("pricing")), "variants": {}, "aliases": [],
            }
    # Fold only into a retained target; otherwise keep the source rather than losing it.
    for ident, (kind, target) in folded.items():
        if target not in models:
            entry = by_id[ident]
            lab = ident.split("/", 1)[0]
            tokenizer = (entry.get("architecture") or {}).get("tokenizer")
            models[ident] = {"id": ident, "name": entry.get("name"), "lab": lab,
                "created": entry.get("created"), "context": entry.get("context_length"),
                "maxOutput": (entry.get("top_provider") or {}).get("max_completion_tokens"),
                "tokenizer": tokenizer, "family": (lab if tokenizer in ("Other", "Router") or not tokenizer else tokenizer).lower(),
                "openWeight": bool(entry.get("is_open_weight")), "hf": entry.get("hugging_face_id") or None,
                "tok": None, "price": price(entry.get("pricing")), "variants": {}, "aliases": []}
        elif kind == "alias":
            models[target]["aliases"].append(ident)
            entry = by_id[ident]
            if (price(entry.get("pricing")) == models[target]["price"]
                    and entry.get("context_length") == models[target]["context"]):
                aliases += 1
            else:
                lab = ident.split("/", 1)[0]
                tokenizer = (entry.get("architecture") or {}).get("tokenizer")
                models[ident] = {"id": ident, "name": entry.get("name"), "lab": lab,
                    "created": entry.get("created"), "context": entry.get("context_length"),
                    "maxOutput": (entry.get("top_provider") or {}).get("max_completion_tokens"),
                    "tokenizer": tokenizer, "family": (lab if tokenizer in ("Other", "Router") or not tokenizer else tokenizer).lower(),
                    "openWeight": bool(entry.get("is_open_weight")), "hf": entry.get("hugging_face_id") or None,
                    "tok": None, "price": price(entry.get("pricing")), "variants": {}, "aliases": [],
                    "aliasOf": target}
        else:
            models[target]["variants"][ident.rsplit(":", 1)[1]] = price(by_id[ident].get("pricing"))
            variants += 1
    return sorted(models.values(), key=lambda m: (m["lab"], -(m["created"] or 0))), variants, aliases, dropped


def get_tokenizer(repo):
    try:
        info = read_url("https://huggingface.co/api/models/" + quote(repo, safe="/") + "?blobs=true")
        if info.get("gated"):
            return "unavailable", None
        siblings = {item.get("rfilename"): item for item in info.get("siblings", [])}
        for name in FILES:
            if name in siblings:
                item = siblings[name]
                return "resolved", {"file": name, "blob": item.get("blobId"),
                    "sha256": (item.get("lfs") or {}).get("sha256"), "bytes": item.get("size"),
                    "revision": info.get("sha")}
        return "unavailable", None
    except HTTPError as exc:
        return ("unavailable" if exc.code in (401, 404) else "failed"), None
    except (URLError, TimeoutError, OSError, ValueError, KeyError, TypeError):
        return "failed", None


def render(models, source_count):
    header = {"fetchedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
              "source": SOURCE, "sourceCount": source_count}
    prefix = json.dumps(header, ensure_ascii=False)[:-1]
    lines = [PRELUDE + prefix + ',\n  "models": [']
    lines.extend("    " + json.dumps(model, ensure_ascii=False, separators=(",", ":")) + ("," if i < len(models)-1 else "") for i, model in enumerate(models))
    return "\n".join(lines + ["  ]", "};", ""])


def self_test():
    def check(condition, message):
        if not condition:
            raise AssertionError(message)

    data = json.loads((ROOT / "test/catalog_fixture.json").read_text())
    models, variants, aliases, dropped = transform(data)
    by_id = {m["id"]: m for m in models}
    check(variants >= 2 and aliases >= 1, "Expected folded variants and aliases")
    check("batch" in by_id["openai/gpt-6.2-astra-pro"]["variants"], "Batch variant missing")
    check("free" in by_id["liquid/lfm-3-1.7b"]["variants"], "Free variant missing")
    check("~google/gemini-hydrogen-latest" in by_id["google/gemini-4-hydrogen"]["aliases"], "Folded alias missing")
    check("~google/gemini-hydrogen-latest" not in by_id, "Equivalent alias retained")
    check("~x-ai/grok-latest" in by_id["x-ai/grok-4.7"]["aliases"], "Grok alias missing")
    check(by_id["~x-ai/grok-latest"]["aliasOf"] == "x-ai/grok-4.7", "Different alias not retained")
    check(by_id["~x-ai/grok-latest"]["price"] != by_id["x-ai/grok-4.7"]["price"]
          or by_id["~x-ai/grok-latest"]["context"] != by_id["x-ai/grok-4.7"]["context"], "Retained alias is equivalent")
    for ident in ("openrouter/auto", "~unbiased/pareto-latest"):
        check(ident in dropped and ident not in by_id, f"Router not dropped: {ident}")
    check(by_id["openai/gpt-6.2-astra-pro"]["lab"] == "openai", "Incorrect lab")
    check(by_id["openai/gpt-6.2-astra-pro"]["family"] == "gpt", "Incorrect GPT family")
    check(by_id["minimax/minimax-m4"]["family"] == "minimax", "Incorrect MiniMax family")
    check(by_id["minimax/minimax-m4"]["hf"] is None, "Empty HF ID not normalized")
    check(isinstance(by_id["openai/gpt-6.2-astra-pro"]["price"]["in"], float), "Price not numeric")

    numeric = lambda value: isinstance(value, (int, float)) and not isinstance(value, bool)
    for model in models:
        for label, pricing in [(model["id"], model["price"]), *(
                (f"{model['id']}:{suffix}", variant) for suffix, variant in model["variants"].items())]:
            for tier in [pricing, *pricing["overrides"]]:
                for key in ("in", "out", "cacheRead", "cacheWrite"):
                    value = tier[key]
                    check(value is None or (numeric(value) and value >= 0), f"Invalid {key} price for {label}: {value}")
            for tier in pricing["overrides"]:
                check(numeric(tier["minPrompt"]) or (numeric(tier["utcStart"]) and numeric(tier["utcEnd"])),
                      f"Override has no valid condition for {label}: {tier}")

    flash = by_id["minimax/minimax-m3.1-flash"]["price"]
    check(flash["in"] == 0.000000075, "Incorrect MiniMax base price")
    check(flash["overrides"] == [
        {"minPrompt": None, "utcStart": 1500, "utcEnd": 100, "in": 0.000000075,
         "out": 0.0000003, "cacheRead": 0.0000000075, "cacheWrite": None},
        {"minPrompt": None, "utcStart": 100, "utcEnd": 1500, "in": 0.00000015,
         "out": 0.0000006, "cacheRead": 0.000000015, "cacheWrite": None},
    ], "Incorrect MiniMax time windows")
    dynamic = price({"prompt": "-1", "completion": "-1", "input_cache_read": "-1",
                     "input_cache_write": "-1", "overrides": [{"min_prompt_tokens": 1,
                     "prompt": "-1", "completion": "-1", "input_cache_read": "-1", "input_cache_write": "-1"}]})
    for tier in [dynamic, *dynamic["overrides"]]:
        check(all(tier[key] is None for key in ("in", "out", "cacheRead", "cacheWrite")), "Dynamic price not normalized")

    warnings = io.StringIO()
    with redirect_stderr(warnings):
        malformed = price({"overrides": [{"prompt": "1"}, {"utc_start": 1500, "prompt": "1"}]})
    check(not malformed["overrides"], "Invalid overrides retained")
    check(warnings.getvalue().count("Warning:") == 2, "Invalid override warnings missing")

    source_override_count = sum(bool((entry.get("pricing") or {}).get("overrides")) for entry in data["data"])
    output_override_count = sum(bool(model["price"]["overrides"])
                                + sum(bool(variant["overrides"]) for variant in model["variants"].values())
                                for model in models)
    check(source_override_count == output_override_count == 6, "Override count mismatch")
    for entry in data["data"]:
        if not (entry.get("pricing") or {}).get("overrides"):
            continue
        ident = entry["id"]
        if ident in by_id:
            actual = by_id[ident]["price"]["overrides"]
        elif (entry.get("alias_target") or {}).get("slug") in by_id:
            target = entry["alias_target"]["slug"]
            check(ident in by_id[target]["aliases"], f"Alias missing: {ident}")
            actual = by_id[target]["price"]["overrides"]
        elif ":" in ident and ident.rsplit(":", 1)[0] in by_id:
            base, suffix = ident.rsplit(":", 1)
            actual = by_id[base]["variants"][suffix]["overrides"]
        else:
            raise AssertionError(f"Overrides lost for {ident}")
        check(actual == price(entry["pricing"])["overrides"], f"Overrides changed for {ident}")
    check(render(models, len(data["data"])).startswith(PRELUDE), "Invalid catalog prelude")
    generations = (ROOT / "data/generations.js").read_text()
    check(re.fullmatch(r'\(self\.TS=self\.TS\|\|\{\}\)\.generations=\[\s*\{family:"claude",id:"claude-1".*?\},\s*\{family:"claude",id:"claude-2".*?\}\s*\];\s*', generations, re.S), "Invalid generations format")
    body = generations.split("=", 3)[-1].strip().removesuffix(";")
    body = re.sub(r'(?<=[{,])(\w+):', r'"\1":', body)
    entries = json.loads(body)
    pattern = entries[0]["match"][0]
    check(re.search(pattern, "anthropic/claude-opus-4.6"), "Claude 4.6 generation missing")
    check(not re.search(pattern, "anthropic/claude-opus-4.7"), "Claude 4.7 incorrectly matched")
    check(entries[1]["newest"] is True, "Newest generation incorrect")
    print("Self-test passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", type=Path)
    parser.add_argument("--no-hf", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    data = json.loads(args.offline.read_text()) if args.offline else read_url(SOURCE)
    models, variants, aliases, dropped = transform(data)
    counts = {"resolved": 0, "unavailable": 0, "failed": 0}
    repos = sorted({m["hf"] for m in models if m["openWeight"] and m["hf"]})
    if not args.no_hf:
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = dict(zip(repos, pool.map(get_tokenizer, repos)))
        for status, _ in results.values():
            counts[status] += 1
        for model in models:
            if model["openWeight"] and model["hf"]:
                status, model["tok"] = results[model["hf"]]
                if status == "unavailable":
                    model["tokStatus"] = status
    output = render(models, len(data["data"]))
    path = ROOT / "data/catalog.js"
    path.write_text(output, encoding="utf-8")
    print(f"Models: {len(models)}")
    print(f"Variants folded: {variants}")
    print(f"Aliases folded: {aliases}")
    print("Dropped: " + json.dumps(dropped))
    print(f"Models with overrides: {sum(bool(m['price']['overrides']) or any(v['overrides'] for v in m['variants'].values()) for m in models)}")
    print(f"Open-weight repos: resolved {counts['resolved']}, unavailable {counts['unavailable']}, failed {counts['failed']}" + (f" (skipped {len(repos)} with --no-hf)" if args.no_hf else ""))
    print(f"Catalog size: {path.stat().st_size} bytes")


if __name__ == "__main__":
    main()
