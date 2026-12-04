# /// script
# dependencies = ["tokenizers"]
# ///
"""Measure closed-model token counts. Live runs spend OpenRouter credit."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import statistics
import subprocess
import sys
import time
import tempfile
import math
import urllib.parse
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
WEIGHTS = {"prose": .35, "code": .35, "json": .1, "multilingual": .1, "emoji": .1}
CHECK = "deepseek/deepseek-v4.1-flash"
URL = "https://openrouter.ai/api/v1/chat/completions"
PRIORITY = ("claude", "gpt", "gemini", "grok", "nova")


class Refused(Exception):
    pass


class ModelUnavailable(Exception):
    pass


class SettingsChanged(Exception):
    pass


class SafeError(Exception):
    pass


def scrub(text, key):
    text = str(text)
    if key:
        for value in (key, key.replace('-', r'\u002d'), key.replace('-', r'\u002D'),
                      urllib.parse.quote(key, safe='').replace('-', '%2D'),
                      urllib.parse.quote(key, safe='').replace('-', '%2d')):
            text = text.replace(value, '***')
    return text


def load_data():
    js = """const fs=require('fs'),vm=require('vm');const c={self:{}};vm.createContext(c);for(const f of process.argv.slice(1))vm.runInContext(fs.readFileSync(f,'utf8'),c);console.log(JSON.stringify(c.self.TS));"""
    result = subprocess.run(["node", "-e", js, "data/catalog.js", "data/generations.js", "data/tokenizers.js"], cwd=ROOT, capture_output=True, text=True, check=True, env={k: os.environ[k] for k in ('PATH', 'HOME') if k in os.environ})
    return json.loads(result.stdout)


def generation(model, generations):
    rules = [g for g in generations if g['family'] == model['family']]
    for rule in rules:
        if any(re.search(pattern, model['id']) for pattern in rule.get('match', [])):
            return rule['id']
    return next((g['id'] for g in rules if g.get('newest')), model['family'])


def eligible_models(catalog):
    return [m for m in catalog['models'] if m.get('openWeight') is False
            and m.get('tokenizer') != 'Router' and ':' not in m['id']]


def newest_first(models):
    return sorted(models, key=lambda m: (-(m.get('created') or 0), m['id']))


def selection_price(model):
    price = model['price']
    value = float(price['in']) + float(price['out'])
    if not math.isfinite(value) or value < 0:
        raise Refused('Invalid model pricing')
    return value


def select_models(catalog, generations, only, existing=None, force=False):
    existing = existing or {}
    eligible = eligible_models(catalog)
    by_id = {m['id']: m for m in eligible}
    unknown = set(only) - by_id.keys()
    if unknown:
        raise ValueError('Unknown or ineligible --only model(s): ' + ', '.join(sorted(unknown)))
    if len(set(only)) > 20:
        raise Refused('More than 20 explicit models requested')
    fetched = dt.datetime.fromisoformat(catalog['fetchedAt'].replace('Z', '+00:00')).timestamp()
    groups = {}
    for m in eligible:
        gen = generation(m, generations)
        groups.setdefault((m['family'], gen if m['family'] in PRIORITY else m['family']), []).append(m)
    candidates, skipped = [], []
    for (family, group), models in sorted(groups.items(), key=lambda x: (PRIORITY.index(x[0][0]) if x[0][0] in PRIORITY else len(PRIORITY), -max(m.get('created') or 0 for m in x[1]), x[0])):
        newest = max(m.get('created') or 0 for m in models)
        if family not in PRIORITY and fetched - newest >= 180 * 86400:
            continue
        recent = [m for m in models if group == 'claude-1' or newest - (m.get('created') or 0) <= 180 * 86400]
        recent.sort(key=lambda m: (selection_price(m), -(m.get('created') or 0), m['id']))
        measured = [m for m in models if m['id'] in existing]
        for m in measured:
            if not force and m['id'] not in only:
                skipped.append({'id': m['id'], 'generation': generation(m, generations), 'reason': 'already-measured'})
        slots = (2 if family in PRIORITY else 1) if force else max(0, (2 if family in PRIORITY else 1) - len(measured))
        available = [m for m in recent if force or m['id'] not in existing]
        for m in available[:slots]:
            candidates.append((m, generation(m, generations), 'cheapest recent'))
    ids = {m['id'] for m, _, _ in candidates}
    for ident in only:
        if ident not in ids:
            m = by_id[ident]
            candidates.insert(0, (m, generation(m, generations), 'explicit --only'))
            ids.add(ident)
    candidates.sort(key=lambda item: item[0]['id'] not in only)
    selected = candidates[:20]
    skipped.extend({'id': m['id'], 'generation': gen, 'reason': '20-model cap'} for m, gen, _ in candidates[20:])
    return selected, skipped


def fallback_models(catalog, generations, selected):
    return {}


def price_limits(model):
    price = model['price']
    ins = [float(price['in'])]
    outs = [float(price['out'])]
    fees = [float(price.get('request') or 0)]
    for tier in [price, *price.get('overrides', [])]:
        for key, values in (('in', ins), ('cacheWrite', ins), ('out', outs), ('request', fees)):
            if tier.get(key) is not None:
                values.append(float(tier[key]))
    if any(not math.isfinite(x) or x < 0 for x in ins + outs + fees):
        raise Refused('Invalid model pricing')
    return max(ins), max(outs), max(fees)


# Output tokens reserved per request. Models with mandatory reasoning can't turn it off and may ignore
# max_tokens (Grok 4.6 used 359 output tokens on 2026-12-04), so those requests reserve far more.
OUTPUT_RESERVE = 64
OUTPUT_RESERVE_REASONING = 2048


def request_cost(model, count, output_reserve=OUTPUT_RESERVE):
    input_price, output_price, fee = price_limits(model)
    return (count * 1.5 + 64) * input_price + output_reserve * output_price + fee


def estimate(model, counts):
    # Allow restarted measurements (one with reasoning left on) and a transient retry for each request.
    prompts = [1, *counts.values(), 1]
    return (2 * sum(request_cost(model, count) for count in prompts)
            + 2 * sum(request_cost(model, count, OUTPUT_RESERVE_REASONING) for count in prompts))


def likely_cost(model, counts):
    # Likely cost: one request per prompt at the base prices (the per-request reservation is the hard stop).
    price = model.get('price') or {}
    base_in, base_out = float(price.get('in') or 0), float(price.get('out') or 0)
    return sum(count * base_in + 16 * base_out for count in [1, *counts.values(), 1])


def ratios(counts, reference):
    ratio = {k: counts[k] / reference[k] for k in WEIGHTS}
    return ratio, sum(ratio[k] * WEIGHTS[k] for k in WEIGHTS)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def http_post(payload, key):
    request = urllib.request.Request(URL, data=json.dumps(payload).encode(), headers={
        'X-Title': 'Tokenscope calibration',
        'HTTP-Referer': 'https://github.com/MaxSikorski/tokenscope', 'Content-Type': 'application/json'}, method='POST')
    request.add_unredirected_header('Authorization', 'Bearer ' + key)
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=60) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers), exc.read()
    except (OSError, ValueError) as exc:
        code = 'timeout' if isinstance(exc, TimeoutError) or isinstance(getattr(exc, 'reason', None), TimeoutError) else 'bad-response'
        raise SafeError(code) from None


def retry_delay(headers):
    value = next((v for k, v in headers.items() if k.lower() == 'retry-after'), None)
    try:
        if value is None:
            raise ValueError()
        try:
            delay = float(value)
        except ValueError:
            from email.utils import parsedate_to_datetime
            delay = (parsedate_to_datetime(value) - dt.datetime.now(dt.timezone.utc)).total_seconds()
        if not math.isfinite(delay) or delay < 0:
            raise ValueError()
        return min(delay, 60)
    except (ValueError, TypeError, OverflowError):
        return 5


class Client:
    def __init__(self, key, cap, post=http_post, sleep=time.sleep):
        self.key, self.cap, self.post, self.sleep = key, cap, post, sleep
        self.reported = 0.0
        self.unreported = 0.0

    def prompt(self, model, text, count, settings):
        input_price, output_price, _ = price_limits(model)
        payload = {'provider': {'max_price': {'prompt': input_price * 1_000_000, 'completion': output_price * 1_000_000}}, 'model': model['id'], 'messages': [{'role': 'user', 'content': text}],
                   'max_tokens': 16 if settings['reasoning'] == 'none' else 2048, 'usage': {'include': True}}
        if settings['temperature']:
            payload['temperature'] = 0
        if settings['reasoning'] is not None:
            payload['reasoning'] = {'none': {'effort': 'none'}, 'low': {'effort': 'low', 'exclude': True}, 'budget': {'max_tokens': 1024, 'exclude': True}}[settings['reasoning']]
        transient_retry = False
        output_reserve = OUTPUT_RESERVE if settings['reasoning'] == 'none' else OUTPUT_RESERVE_REASONING
        while True:
            reservation = request_cost(model, count, output_reserve)
            check_cap(self.reported + self.unreported + reservation, self.cap)
            self.unreported += reservation
            try:
                status, headers, body = self.post(payload, self.key)
            except SafeError as exc:
                raise SafeError(str(exc)) from None
            except Exception:
                raise SafeError('bad-response') from None
            try:
                data = json.loads(body)
                usage = data.get('usage', {}) if isinstance(data, dict) else {}
                cost = usage.get('cost') if isinstance(usage, dict) else None
                if cost is not None:
                    if isinstance(cost, bool) or not isinstance(cost, (int, float)) or not math.isfinite(cost) or cost < 0:
                        raise ValueError()
                    self.unreported -= reservation
                    self.reported += cost
            except (ValueError, TypeError, UnicodeError):
                data, usage = None, {}
            if status in (401, 402):
                raise Refused(f'key-failure HTTP {status}')
            if self.reported + self.unreported > self.cap:
                raise Refused('Actual spend exceeded the cost cap')
            if status == 400:
                # Fixed order, independent of the error text: drop temperature, then the reasoning setting
                # (many current models make reasoning mandatory and reject effort "none").
                if 'temperature' in payload:
                    settings['temperature'] = False
                    raise SettingsChanged()
                if settings['reasoning'] is not None:
                    settings['reasoning'] = {'none': 'low', 'low': 'budget', 'budget': None}[settings['reasoning']]
                    raise SettingsChanged()
            if (status == 429 or 500 <= status < 600) and not transient_retry:
                transient_retry = True
                self.sleep(retry_delay(headers))
                continue
            if not 200 <= status < 300:
                code = {400: 'rejected-400', 403: 'unavailable-403', 404: 'not-found-404', 429: 'rate-limited'}.get(status, 'server-error' if 500 <= status < 600 else 'bad-response')
                raise ModelUnavailable(f'{code} HTTP {status}')
            tokens = usage.get('prompt_tokens') if isinstance(usage, dict) else None
            if data is None or isinstance(tokens, bool) or not isinstance(tokens, int) or tokens < 0:
                raise SafeError(f'bad-response HTTP {status}')
            return tokens, cost


def measure(client, model, samples, reference, max_model_usd=float('inf')):
    settings = {'temperature': True, 'reasoning': 'none'}
    for attempt in range(5):
        try:
            probe_tokens, probe_cost = client.prompt(model, 'a', 1, settings)
            if probe_cost is None:
                raise ModelUnavailable('cost-unknown')
            if probe_cost * 7 * (1 + statistics.mean(reference.values()) / max(probe_tokens, 1)) > max_model_usd:
                raise ModelUnavailable('too-expensive')
            overhead = probe_tokens - 1
            counts = {name: client.prompt(model, text, reference[name], settings)[0] - overhead for name, text in samples.items()}
            end_overhead = client.prompt(model, 'b', 1, settings)[0] - 1
            break
        except SettingsChanged:
            if attempt == 4:
                raise ModelUnavailable('rejected-400 HTTP 400') from None
    if abs(overhead - end_overhead) > 1:
        raise ModelUnavailable('unstable-overhead')
    if any(count < 1 for count in counts.values()):
        raise SafeError('bad-response')
    ratio, overall = ratios(counts, reference)
    return {'reference': 'o200k', 'overhead': overhead, 'ratio': ratio, 'overall': overall, 'settings': settings}, counts


def self_check(client, model, samples, reference, expected):
    try:
        _, counts = measure(client, model, samples, reference)
    except Exception as exc:
        raise Refused('Self-check failed: ' + str(exc)) from None
    diffs = {name: counts[name] - expected[name] for name in WEIGHTS}
    result = {'model': CHECK, 'ok': all(abs(v) <= 1 for v in diffs.values()), 'diffs': diffs, 'checkedAt': now()}
    if not result['ok']:
        raise Refused('Self-check failed: ' + json.dumps(result))
    return result


def check_cap(total, cap):
    if total > cap:
        raise Refused(f'Estimated cost ${total:.6f} exceeds cap ${cap:.6f}')


def get_key():
    if 'OPENROUTER_API_KEY' in os.environ:
        key = os.environ['OPENROUTER_API_KEY']
        if key.strip():
            return key
        raise Refused('No OpenRouter key available')
    if sys.platform == 'darwin':
        try:
            result = subprocess.run(['/usr/bin/security', 'find-generic-password', '-s', 'tokenscope-openrouter', '-w'], capture_output=True, timeout=10)
            if result.returncode == 0:
                key = result.stdout.decode().strip()
                if key:
                    return key
        except (OSError, UnicodeError, subprocess.TimeoutExpired):
            pass
    raise Refused('No OpenRouter key available')


def aggregate(models):
    groups = {}
    for ident, model in models.items():
        groups.setdefault(model['generation'], []).append((ident, model))
    result = {}
    for gen, entries in groups.items():
        ratio = {k: statistics.median(m['ratio'][k] for _, m in entries) for k in WEIGHTS}
        overall = sum(ratio[k] * WEIGHTS[k] for k in WEIGHTS)
        values = [m['overall'] for _, m in entries]
        spread = max(values) > min(values) * 1.1
        # The page uses a generation's ratio only when its reference matches the route's (SPEC §5, §6).
        result[gen] = {'reference': 'o200k', 'ratio': ratio, 'overall': overall, 'spread': spread,
                       'models': [i for i, _ in entries]}
    return result


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat().replace('+00:00', 'Z')


def read_output(target=None):
    target = target or ROOT / 'data/calibration.js'
    if not target.exists():
        return {}
    content = target.read_text()
    prefix = '(self.TS=self.TS||{}).calibration='
    if not content.startswith(prefix) or not content.rstrip().endswith(';'):
        raise ValueError('Invalid calibration file')
    return json.loads(content[len(prefix):].rstrip()[:-1])


def recent_self_check(output):
    check = output.get('selfCheck') or {}
    try:
        timestamp = dt.datetime.fromisoformat((check.get('checkedAt') or output['runAt']).replace('Z', '+00:00'))
        age = dt.datetime.now(dt.timezone.utc) - timestamp
        return check.get('ok') is True and dt.timedelta(0) <= age <= dt.timedelta(days=7)
    except (KeyError, ValueError, TypeError):
        return False


def save_progress(output, client, skipped, target=None):
    previous_run = output.get('runAt')
    if previous_run:
        for model in output.setdefault('models', {}).values():
            model.setdefault('measuredAt', previous_run)
        if output.get('selfCheck'):
            output['selfCheck'].setdefault('checkedAt', previous_run)
    output.update(runAt=now(), reference='o200k', generations=aggregate(output.setdefault('models', {})),
                  skipped=skipped, reportedUsd=client.reported, reservedUnreportedUsd=client.unreported)
    write_output(output, target)


def measure_selected(client, selected, samples, reference, skipped, output, max_model_usd, target=None, measured=None):
    if measured is None:
        measured = []
    print('Model | generation | overall | overhead')
    for model, gen, _ in selected:
        try:
            result, _ = measure(client, model, samples, reference, max_model_usd)
        except (ModelUnavailable, SafeError) as exc:
            skipped.append({'id': model['id'], 'generation': gen, 'reason': str(exc)})
            print(f"Skipped {model['id']} [{gen}]: {exc}")
        else:
            result.update(generation=gen, measuredAt=now())
            output.setdefault('models', {})[model['id']] = result
            measured.append(model['id'])
            print(f"{model['id']} | {gen} | {result['overall']:.4f} | {result['overhead']}")
        save_progress(output, client, skipped, target)
    return measured


def write_output(output, target=None):
    def rounded(value):
        if isinstance(value, float):
            return round(value, 4)
        if isinstance(value, dict):
            return {k: rounded(v) for k, v in value.items()}
        if isinstance(value, list):
            return [rounded(v) for v in value]
        return value
    payload = dict(output)
    payload['models'] = {k: dict(v, ratio=rounded(v['ratio']), overall=round(v['overall'], 4)) for k, v in output['models'].items()}
    payload['generations'] = {k: dict(v, ratio=rounded(v['ratio']), overall=round(v['overall'], 4)) for k, v in output['generations'].items()}
    if not isinstance(payload.get('models'), dict) or not isinstance(payload.get('generations'), dict) or not isinstance(payload.get('skipped'), list):
        raise ValueError('Invalid output')
    content = '(self.TS=self.TS||{}).calibration=' + json.dumps(payload, ensure_ascii=True, separators=(',', ':'), allow_nan=False) + ';\n'
    target = target or ROOT / 'data/calibration.js'
    name = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=target.parent, delete=False) as stream:
            name = stream.name
            stream.write(content)
        os.replace(name, target)
    finally:
        if name and os.path.exists(name):
            os.unlink(name)


def run(args):
    data = load_data()
    output = read_output()
    expected = json.loads((ROOT / 'test/expected_counts.json').read_text())
    files = sorted((ROOT / 'data/samples').glob('*.txt'))
    samples = {p.stem: p.read_text() for p in files}
    if set(samples) != set(WEIGHTS):
        raise ValueError('Sample categories do not match the required weights')
    reference = {k: expected['o200k'][k + '.txt'] for k in samples}
    exact = {k: expected['deepseek-v4'][k + '.txt'] for k in samples}
    selected, skipped = select_models(data['catalog'], data['generations'], args.only, output.get('models'), args.force)
    check_model = next((m for m in data['catalog']['models'] if m['id'] == CHECK), None)
    if check_model is None:
        raise ValueError('Self-check model missing from catalog')
    skip_check = recent_self_check(output)
    print(f"Self-check {CHECK}: {'recent successful check; skipped' if skip_check else 'required'}")
    for model, gen, reason in selected:
        print(f"  {model['id']} [{gen}] — {reason}; price in+out ${selection_price(model):.9g}/token")
    print('Skipped:')
    for item in skipped:
        print(f"Skipped {item['id']} [{item['generation']}]: {item['reason']}")
    print(f'Cap ${args.max_usd:.2f}; per-model projection cap ${args.max_model_usd:.2f}')
    if args.dry_run:
        return
    key = get_key()
    client = Client(key, args.max_usd)
    measured = []
    try:
        if not skip_check:
            output['selfCheck'] = self_check(client, check_model, samples, reference, exact)
            save_progress(output, client, skipped)
        measure_selected(client, selected, samples, reference, skipped, output, args.max_model_usd, measured=measured)
    except Exception as exc:
        if isinstance(exc, Refused):
            raise Refused(scrub(exc, key)) from None
        raise SafeError('bad-response') from None
    finally:
        print(f'Reported spend this run: ${client.reported:.6f}')
        print(f'Unreported reservations: ${client.unreported:.6f}')
        print('Measured: ' + (', '.join(measured) if measured else 'none'))
        print('Skipped: ' + (', '.join(item['id'] + ' (' + item['reason'] + ')' for item in skipped) if skipped else 'none'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--dry-run', action='store_true')
    parser.add_argument('--max-usd', type=float, default=.75)
    parser.add_argument('--max-model-usd', type=float, default=.05)
    parser.add_argument('--force', action='store_true')
    parser.add_argument('--only', nargs='+', default=[])
    parser.add_argument('--self-test', action='store_true')
    args = parser.parse_args()
    try:
        if not 0 <= args.max_usd < float('inf') or not 0 <= args.max_model_usd < float('inf'):
            raise ValueError('--max-usd must be finite and nonnegative')
        if args.self_test:
            self_test()
        else:
            run(args)
        return 0
    except Refused as exc:
        print(f'Refused: {exc}', file=sys.stderr); return 2
    except Exception as exc:
        print(f'Error: {exc}', file=sys.stderr); return 1


def self_test():
    def check(condition, message):
        if not condition:
            raise RuntimeError('Self-test failed: ' + message)
    ref = dict.fromkeys(WEIGHTS, 100)
    samples = dict.fromkeys(WEIGHTS, 'sample')
    model = {'id': 'm', 'family': 'gpt', 'price': {'in': .000001, 'out': .000002}, 'created': 1000, 'openWeight': False}
    calls = []
    def post(payload, key):
        calls.append(payload.copy())
        if len(calls) <= 4:
            return 400, {}, '{}'
        text = payload['messages'][0]['content']
        return 200, {}, json.dumps({'usage': {'prompt_tokens': 8 if text in ('a', 'b') else 107, 'cost': .00001}})
    result, _ = measure(Client('x', 10, post), model, samples, ref, .05)
    check([c['messages'][0]['content'] for c in calls[:5]] == ['a'] * 5, 'restarts')
    check([c.get('reasoning') for c in calls[:5]] == [{'effort':'none'}, {'effort':'none'}, {'effort':'low','exclude':True}, {'max_tokens':1024,'exclude':True}, None], '400 order')
    check([c['max_tokens'] for c in calls[:5]] == [16,16,2048,2048,2048] and 'temperature' not in calls[1], 'settings')
    for cost, reason in [(None, 'cost-unknown'), (.1, 'too-expensive')]:
        calls.clear()
        def probe(payload, key):
            calls.append(payload)
            return 200, {}, json.dumps({'usage': {'prompt_tokens': 8, 'cost': cost}})
        try:
            measure(Client('x', 10, probe), model, samples, ref, .05)
            raise RuntimeError('Expected projection skip')
        except ModelUnavailable as exc:
            check(str(exc) == reason and len(calls) == 1, 'projection skip')
    catalog = {'fetchedAt': '1970-01-01T00:16:40Z', 'models': [dict(model, id='a', price={'in': 3, 'out': 2}), dict(model, id='b', price={'in': 1, 'out': 1}), dict(model, id='c', price={'in': 1, 'out': 1}, created=999)]}
    selected, skipped = select_models(catalog, [], [], {})
    check([m['id'] for m, _, _ in selected] == ['b', 'c'], 'cheapest and tie')
    selected, skipped = select_models(catalog, [], [], {'a': {'generation': 'gpt'}})
    check([m['id'] for m, _, _ in selected] == ['b'] and any(x['id'] == 'a' and x['reason'] == 'already-measured' for x in skipped), 'measured slots')
    check(any(m['id'] == 'a' for m, _, _ in select_models(catalog, [], ['a'], {'a': {}}, False)[0]), 'explicit remeasurement')
    old = dict(result, generation='gpt', measuredAt=now())
    output = {'models': {'old': old}, 'selfCheck': {'ok': True, 'checkedAt': now()}}
    check(recent_self_check(output), 'recent self-check')
    output['selfCheck']['checkedAt'] = '2000-01-01T00:00:00Z'
    check(not recent_self_check(output), 'old self-check')
    output['selfCheck']['checkedAt'] = now()
    calls.clear()
    def refusal(payload, key):
        calls.append(payload)
        if payload['model'] == 'second':
            return 402, {}, '{}'
        text = payload['messages'][0]['content']
        return 200, {}, json.dumps({'usage': {'prompt_tokens': 8 if text in ('a','b') else 107, 'cost': .00001}})
    with tempfile.TemporaryDirectory(dir=ROOT) as directory:
        target = Path(directory) / 'calibration.js'
        try:
            measure_selected(Client('x', 10, refusal), [(dict(model, id='first'), 'gpt', ''), (dict(model, id='second'), 'gpt', '')], samples, ref, [], output, .05, target)
            raise RuntimeError('Expected refusal')
        except Refused:
            saved = read_output(target)
            check(set(saved['models']) == {'old', 'first'} and len(saved['generations']['gpt']['models']) == 2, 'incremental merge')
    check(all(g.get('reference') == 'o200k' for g in aggregate({'m': {'generation': 'g', 'ratio': dict.fromkeys(WEIGHTS, 1.0), 'overall': 1.0}}).values()), 'generation entries carry reference o200k')
    print('Self-test passed: selection, projection, 400 retries, incremental merge, measured skipping, and self-check freshness')


if __name__ == '__main__':
    sys.exit(main())
