# /// script
# requires-python = ">=3.11"
# dependencies = ["tokenizers", "tiktoken", "transformers", "sentencepiece", "protobuf"]
# ///
"""Build pinned, file:// compatible tokenizer and library assets."""
import argparse
import ast
import base64
import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / 'tools/tokenizer_sources.json'
PRELUDE = '(self.TS=self.TS||{}).src=self.TS.src||{};'


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def minify(text):
    return compact(json.loads(text))


def wrap_tokenizer(ident, text, config):
    return '(self.TS=self.TS||{}).tokData=self.TS.tokData||{};self.TS.tokData[' + compact(ident) + ']={json:' + compact(text) + ',config:JSON.parse(' + compact(compact(config)) + ')};'


def wrap_cjs(bundle):
    return '(function(){var m;(function(module,exports){\n' + bundle + '\n})(m={exports:{}},m.exports);self.HFTok=m.exports;})();'


def git_blob(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def pattern_from_source(source):
    tree = ast.parse(source)
    matches = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == 'setattr' and len(node.args) >= 2 and isinstance(node.args[1], ast.Constant) and node.args[1].value == 'pat_str':
            raise ValueError('unsupported pat_str write')
        if isinstance(node, ast.Name) and node.id == 'pat_str' and isinstance(node.ctx, (ast.Store, ast.Del)):
            matches.append(node)
        if isinstance(node, ast.Attribute) and node.attr == 'pat_str' and isinstance(node.ctx, (ast.Store, ast.Del)):
            raise ValueError('unsupported pat_str write')
    assignments = [n for parent in [tree] + [n for n in ast.walk(tree) if isinstance(n, ast.ClassDef)] for n in parent.body if isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'pat_str']
    if len(matches) != 1 or len(assignments) != 1 or assignments[0].targets[0] is not matches[0]:
        raise ValueError('expected exactly one plain pat_str assignment at class or module scope')
    call = assignments[0].value
    if not (isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute) and call.func.attr == 'join' and isinstance(call.func.value, ast.Constant) and call.func.value.value == '|' and len(call.args) == 1 and not call.keywords and isinstance(call.args[0], ast.List)):
        raise ValueError('unsupported pat_str shape')
    parts = ast.literal_eval(call.args[0])
    if not parts or not all(isinstance(p, str) for p in parts):
        raise ValueError('invalid pat_str parts')
    return '|'.join(parts)


def validate_manifest(manifest):
    if not isinstance(manifest, dict) or set(manifest) != {'generated', 'files'} or not isinstance(manifest['generated'], str) or not isinstance(manifest['files'], list):
        raise ValueError('invalid manifest')
    seen = set()
    for e in manifest['files']:
        if not isinstance(e, dict) or set(e) != {'path', 'bytes', 'sha256', 'inputs', 'version_or_revision', 'license'}:
            raise ValueError('invalid manifest entry')
        p = e['path']
        if not isinstance(p, str) or not p or p.startswith('/') or '..' in Path(p).parts or p in seen or p in ('vendor/MANIFEST.json', 'vendor/MANIFEST.local.json'):
            raise ValueError('invalid manifest path')
        if type(e['bytes']) is not int or e['bytes'] < 0 or not isinstance(e['sha256'], str) or not re.fullmatch(r'[0-9a-f]{64}', e['sha256']) or not all(isinstance(e[k], str) and e[k] for k in ('version_or_revision', 'license')) or not isinstance(e['inputs'], list):
            raise ValueError('invalid manifest metadata')
        for inp in e['inputs']:
            if not isinstance(inp, dict) or set(inp) not in ({'url', 'sha256'}, {'url', 'sha256', 'member'}) or not isinstance(inp['url'], str) or not inp['url'] or not isinstance(inp['sha256'], str) or not re.fullmatch(r'[0-9a-f]{64}', inp['sha256']) or ('member' in inp and (not isinstance(inp['member'], str) or not inp['member'])):
                raise ValueError('invalid manifest input')
        seen.add(p)


def validate_licenses(spec):
    for item in spec['tokenizers']:
        if item['store'] == 'repo' and item['license'].lower() not in ('apache-2.0', 'mit'):
            raise ValueError(f"{item['id']}: repo storage requires an Apache-2.0 or MIT license (got {item['license']})")



def notice_license(lib):
    notice, url = lib.get('license_notice'), lib.get('license_url')
    if not isinstance(notice, str) or not notice.strip() or not isinstance(url, str) or not url.strip():
        raise ValueError(f"{lib['name']}: missing license file or license notice and URL")
    return (notice + '\n' + url + '\n').encode('utf-8')


def validate_entry_pins(entry, spec, local=False):
    tokenizers = [i for i in spec['tokenizers'] if (i['store'] == 'local') == local]
    sources = {}
    for item in tokenizers:
        base = f"https://huggingface.co/{item['repo']}/resolve/{item['revision']}/"
        for key, filename in [('file', item['file']), ('config', item['config']), ('tokenization_kimi.py', 'tokenization_kimi.py' if item['kind'] == 'kimi-tiktoken' else None)]:
            if filename:
                sources[base + filename] = item['sha256'][key]
    path = entry['path']
    owners = {f"tokenizers/{'local/' if local else ''}{i['id']}.js": (i['revision'], i['license']) for i in tokenizers}
    for lib in spec['libraries']:
        name = lib['name']
        url = f"https://registry.npmjs.org/{name}/-/{name.split('/')[-1]}-{lib['version']}.tgz"
        sources[url] = lib['sha256']
        owners[license_path(lib)] = (lib['version'], lib['license'])
        asset = {'@huggingface/tokenizers': 'vendor/hf-tokenizers.src.js', 'pdfjs-dist': 'vendor/pdfjs.src.js', 'gsap': 'vendor/gsap.min.js'}.get(name)
        if asset:
            owners[asset] = (lib['version'], lib['license'])
    if path in ('data/tokenizers.js', 'data/tokenizers.local.js', 'test/expected_counts.json', 'test/expected_counts.local.json'):
        expected = ('1', 'Project')
    else:
        expected = owners[path]
    if (entry['version_or_revision'], entry['license']) != expected:
        raise ValueError(path + ': version or license mismatch with sources')
    for inp in entry['inputs']:
        if inp['url'] not in sources or inp['sha256'] != sources[inp['url']]:
            raise ValueError(path + ': input SHA-256 mismatch with sources: ' + inp['url'])


def publish(outputs):
    manifests = {'vendor/MANIFEST.json', 'vendor/MANIFEST.local.json'}
    staged = []
    try:
        for path in sorted(outputs, key=lambda p: (p in manifests, p)):
            dest = ROOT / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            tmp = dest.with_name(dest.name + f'.tmp-{os.getpid()}')
            staged.append(tmp)
            tmp.write_bytes(outputs[path])
            if tmp.read_bytes() != outputs[path]:
                raise ValueError(f'staging mismatch: {path}')
        for path, tmp in zip(sorted(outputs, key=lambda p: (p in manifests, p)), staged):
            os.replace(tmp, ROOT / path)
    finally:
        for tmp in staged:
            tmp.unlink(missing_ok=True)


def fetch_licenses_only():
    spec = json.loads(SOURCES.read_bytes())
    validate_licenses(spec)
    manifest_path = ROOT / 'vendor/MANIFEST.json'
    manifest = json.loads(manifest_path.read_bytes())
    validate_manifest(manifest)
    if {e['path'] for e in manifest['files']} != inventory(spec):
        raise ValueError('manifest inventory mismatch')
    entries = {e['path']: e for e in manifest['files']}
    outputs = {}
    for lib in spec['libraries']:
        if 'license_notice' not in lib and 'license_url' not in lib:
            continue
        path = license_path(lib)
        entry = entries[path]
        validate_entry_pins(entry, spec)
        data = notice_license(lib)
        entry['bytes'], entry['sha256'] = len(data), sha(data)
        outputs[path] = data
    if not outputs:
        raise ValueError('no license notices in sources')
    validate_manifest(manifest)
    outputs['vendor/MANIFEST.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
    publish(outputs)
    print(f"Regenerated {len(outputs) - 1} license file(s)")

def self_test():
    def check(condition, message):
        if not condition:
            raise ValueError(message)
    def rejects(fn):
        try:
            fn()
        except ValueError:
            return
        raise ValueError('invalid fixture accepted')
    text = minify('{ "é": [1, 2], "line": "a\\nb" }')
    wrapped = wrap_tokenizer('fixture', text, {'__proto__': {'x': 1}})
    check('config:JSON.parse(' + compact(compact({'__proto__': {'x': 1}})) + ')' in wrapped, 'config wrapper')
    check(json.loads(text)['é'] == [1, 2], 'minification')
    valid = 'pat_str = "|".join(["a", "b"])'
    check(pattern_from_source(valid) == 'a|b', 'pattern')
    for bad in [valid + '\npat_str += "x"', valid + '\npat_str = "x"', valid + '\npat_str: str = "x"', valid + '\nsetattr(obj, "pat_str", "x")', 'pat_str = "wrong"']:
        rejects(lambda: pattern_from_source(bad))
    check(git_blob(b'hello') == 'b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0', 'git blob')
    rejects(lambda: validate_licenses({'tokenizers':[{'id':'fixture', 'store':'repo', 'license':'other'}]}))
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        check(Path(temp).resolve().is_relative_to(ROOT.resolve()), 'temporary directory is outside ROOT')
    e = {'path':'a', 'bytes':5, 'sha256':'a'*64, 'inputs':[{'url':'https://example.test/a', 'sha256':'b'*64}], 'version_or_revision':'1', 'license':'Apache-2.0'}
    validate_manifest({'generated':'x', 'files':[e]})
    for key, value in [('path','../bad'), ('sha256','bad'), ('inputs',[{'url':'x','sha256':'bad'}])]:
        bad = dict(e); bad[key] = value
        rejects(lambda: validate_manifest({'generated':'x', 'files':[bad]}))
    lib = {'name':'fixture', 'license_notice':'notice', 'license_url':'https://example.test/license'}
    check(b'notice' in notice_license(lib), 'license notice')
    rejects(lambda: notice_license({'name':'fixture'}))
    fixture_spec = {'tokenizers': [], 'libraries': [{'name':'gsap', 'version':'1', 'license':'MIT', 'sha256':'b'*64}]}
    fixture_entry = {'path':'vendor/gsap.min.js', 'version_or_revision':'2', 'license':'MIT', 'inputs':[]}
    rejects(lambda: validate_entry_pins(fixture_entry, fixture_spec))
    for url in ['http://example.test/a', 'file:///tmp/a', 'https:///missing-host']:
        rejects(lambda: download(url))
    import subprocess
    fixture = wrap_cjs('"use strict";module.exports=(function(){return this===undefined})()')
    result = subprocess.run(['node', '-e', 'global.self=global;' + fixture + ';if(self.HFTok!==true)process.exit(1)'], capture_output=True, text=True)
    check(result.returncode == 0, 'CJS strict mode: ' + result.stderr)
    result = subprocess.run(['node', '-e', 'global.self=global;' + wrapped + ';if(!Object.hasOwn(self.TS.tokData.fixture.config, "__proto__"))process.exit(1)'], capture_output=True, text=True)
    check(result.returncode == 0, 'config prototype key: ' + result.stderr)
    print('Self-test passed')


def download(url):
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or not parsed.hostname:
        raise ValueError(f'invalid download URL: {url}')
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent':'tokenscope-fetch/1'}), timeout=120) as response:
            return response.read()
    except urllib.error.HTTPError as exc:
        if exc.code in (401, 403):
            raise RuntimeError(f'Access denied ({exc.code}); repository may be gated: {url}') from exc
        raise RuntimeError(f'Download failed ({exc.code}): {url}') from exc


def pinned(url, pins, key):
    data = download(url)
    digest = sha(data)
    pin = pins[key]
    if pin is None:
        pins[key] = digest
        print(f'pinned new hash: {url} {digest}')
    elif pin != digest:
        raise ValueError(f'SHA-256 mismatch: {url}')
    return data


def samples():
    files = sorted((ROOT / 'data/samples').glob('*.txt'))
    if not files:
        raise ValueError('no sample texts found')
    return {p.name:p.read_bytes().decode('utf-8') for p in files}


def counts(tok, texts):
    return {name:len(tok.encode(text, add_special_tokens=False).ids) for name, text in texts.items()}


def license_path(spec):
    return 'vendor/LICENSES/' + ('huggingface-tokenizers' if spec['name'] == '@huggingface/tokenizers' else spec['name']) + '.LICENSE'


def inventory(spec, local=False):
    if local:
        return {f"tokenizers/local/{i['id']}.js" for i in spec['tokenizers'] if i['store'] == 'local'} | {'data/tokenizers.local.js', 'test/expected_counts.local.json'}
    return {f"tokenizers/{i['id']}.js" for i in spec['tokenizers'] if i['store'] == 'repo'} | {license_path(i) for i in spec['libraries']} | {'vendor/hf-tokenizers.src.js', 'vendor/pdfjs.src.js', 'vendor/gsap.min.js', 'data/tokenizers.js', 'test/expected_counts.json'}


def verify(include_local=False, quiet=False):
    spec = json.loads(SOURCES.read_bytes())
    validate_licenses(spec)
    for local in ([False, True] if include_local else [False]):
        path = ROOT / ('vendor/MANIFEST.local.json' if local else 'vendor/MANIFEST.json')
        manifest = json.loads(path.read_bytes())
        validate_manifest(manifest)
        actual = {e['path'] for e in manifest['files']}
        required = inventory(spec, local)
        if actual != required:
            raise ValueError(f'manifest inventory mismatch: missing {sorted(required-actual)}, unexpected {sorted(actual-required)}')
        for e in manifest['files']:
            validate_entry_pins(e, spec, local)
            data = (ROOT / e['path']).read_bytes()
            if len(data) != e['bytes'] or sha(data) != e['sha256']:
                raise ValueError(e['path'] + ': size or SHA-256 mismatch')
        if not quiet:
            print(f"Verified {len(manifest['files'])} {'local' if local else 'repo'} files")


def fetch(only, include_local):
    spec = json.loads(SOURCES.read_bytes())
    validate_licenses(spec)
    from tokenizers import Tokenizer
    eligible = [i for i in spec['tokenizers'] if i['store'] == 'repo' or include_local]
    ids = {i['id'] for i in eligible}
    if set(only) - ids:
        raise ValueError('unknown or excluded tokenizer IDs: ' + ', '.join(sorted(set(only)-ids)))
    if only:
        verify(include_local=include_local, quiet=True)
    texts = samples()
    expected = {}
    for local in ([False, True] if include_local else [False]):
        counts_path = ROOT / ('test/expected_counts.local.json' if local else 'test/expected_counts.json')
        expected[local] = json.loads(counts_path.read_bytes()) if only and counts_path.exists() else {}
        required_ids = {i['id'] for i in spec['tokenizers'] if (i['store'] == 'local') == local}
        if only and set(expected[local]) != required_ids:
            raise ValueError(f"{'local' if local else 'repo'} expected counts must contain the corresponding tokenizer IDs")
    outputs, entries, catalogs = {}, {}, {False:{}, True:{}}
    if only:
        for local in ([False, True] if include_local else [False]):
            manifest = json.loads((ROOT / ('vendor/MANIFEST.local.json' if local else 'vendor/MANIFEST.json')).read_bytes())
            entries.update({e['path']:e for e in manifest['files']})
            prefix = '(self.TS=self.TS||{}).' + ('tokenizersLocal' if local else 'tokenizers') + '='
            data = (ROOT / ('data/tokenizers.local.js' if local else 'data/tokenizers.js')).read_text(encoding='utf-8')
            if not data.startswith(prefix) or not data.endswith(';'):
                raise ValueError('invalid existing catalog')
            catalogs[local] = {e['id']:e for e in json.loads(data[len(prefix):-1])}
    def add(path, data, inputs, version, license):
        data = data.encode('utf-8') if isinstance(data, str) else data
        outputs[path] = data
        entries[path] = {'path':path, 'bytes':len(data), 'sha256':sha(data), 'inputs':inputs, 'version_or_revision':version, 'license':license}
    with tempfile.TemporaryDirectory() as temp:
        tmp = Path(temp)
        for item in eligible:
            ident = item['id']
            if only and ident not in only:
                continue
            repo = item['repo']
            if item['revision'] is None:
                meta = json.loads(download('https://huggingface.co/api/models/' + repo))
                if meta.get('gated'):
                    raise RuntimeError(f'Repository is gated: {repo}')
                item['revision'] = meta['sha']
            revision = item['revision']
            if not re.fullmatch(r'[0-9a-f]{40}', revision):
                raise ValueError(f'invalid revision for {repo}')
            base = f'https://huggingface.co/{repo}/resolve/{revision}/'
            inputs = []
            def get(filename, key):
                url = base + filename
                raw = pinned(url, item['sha256'], key)
                inputs.append({'url':url, 'sha256':sha(raw)})
                return raw
            raw = get(item['file'], 'file')
            config_raw = get(item['config'], 'config') if item['config'] else b'{}'
            pattern_raw = get('tokenization_kimi.py', 'tokenization_kimi.py') if item['kind'] == 'kimi-tiktoken' else None
            config = json.loads(config_raw)
            if not isinstance(config, dict):
                raise ValueError(f'{ident}: config must be an object')
            original = tmp / (ident + '.original'); original.write_bytes(raw)
            if item['kind'] == 'kimi-tiktoken':
                import tiktoken
                from tiktoken.load import load_tiktoken_bpe
                from transformers.convert_slow_tokenizer import TikTokenConverter
                pattern = pattern_from_source(pattern_raw.decode('utf-8'))
                ranks = load_tiktoken_bpe(str(original))
                encoding = tiktoken.Encoding(name='kimi', pat_str=pattern, mergeable_ranks=ranks, special_tokens={})
                reference = {name:len(encoding.encode(text, disallowed_special=())) for name, text in texts.items()}
                converted = TikTokenConverter(vocab_file=str(original), pattern=pattern).converted()
                if counts(converted, texts) != reference:
                    raise ValueError(f'{ident}: tiktoken conversion count mismatch')
                original = tmp / (ident + '.json'); converted.save(str(original))
            elif item['kind'] != 'tokenizer.json':
                raise ValueError(f"unknown tokenizer kind: {item['kind']}")
            minified = minify(original.read_bytes().decode('utf-8'))
            min_path = tmp / (ident + '.min.json'); min_path.write_text(minified, encoding='utf-8')
            reference = counts(Tokenizer.from_file(str(original)), texts)
            if counts(Tokenizer.from_file(str(min_path)), texts) != reference:
                raise ValueError(f'{ident}: minification count mismatch')
            local = item['store'] == 'local'
            path = f"tokenizers/{'local/' if local else ''}{ident}.js"
            add(path, wrap_tokenizer(ident, minified, config), inputs, revision, item['license'])
            catalogs[local][ident] = {'id':ident, 'label':item['label'], 'file':path, 'bytes':entries[path]['bytes'], 'sha256':entries[path]['sha256'], 'hfRepo':repo, 'revision':revision, 'sourceFile':item['file'], 'sourceBlob':git_blob(raw), 'sourceSha256':sha(raw), 'license':item['license']}
            if item.get('license_url'):
                catalogs[local][ident]['licenseUrl'] = item['license_url']
            expected[local][ident] = reference
            print(f'{ident}: source {len(raw)/1e6:.2f} MB, stored {entries[path]["bytes"]/1e6:.2f} MB, counts {compact(reference)}')
        library_inputs = {}
        for lib in spec['libraries']:
            name, version = lib['name'], lib['version']
            registry = 'https://registry.npmjs.org/' + urllib.parse.quote(name, safe='') + '/' + urllib.parse.quote(version, safe='')
            meta = json.loads(download(registry))
            if meta.get('name') != name or meta.get('version') != version:
                raise ValueError(f'npm metadata mismatch for {name}@{version}')
            url = meta['dist']['tarball']
            tar = pinned(url, lib, 'sha256')
            digest = base64.b64encode(hashlib.sha512(tar).digest()).decode()
            if 'sha512-' + digest not in meta['dist']['integrity'].split():
                raise ValueError(f'npm integrity mismatch for {name}@{version}')
            with tarfile.open(fileobj=io.BytesIO(tar), mode='r:gz') as archive:
                members = {m.name:m for m in archive.getmembers() if m.isfile()}
                candidates = [n for n in members if re.fullmatch(r'package/[^/]*(?:license|licence)[^/]*', n, re.I)]
                if len(candidates) > 1:
                    raise ValueError(f'ambiguous license files for {name}: {candidates}')
                lic = candidates[0] if candidates else None
                def member(path):
                    if path not in members:
                        raise ValueError(f'missing npm file: {path}')
                    return archive.extractfile(members[path]).read()
                inp = lambda path: {'url':url, 'sha256':sha(tar), 'member':path}
                add(license_path(lib), member(lic) if lic else notice_license(lib), [inp(lic)] if lic else [{'url':url, 'sha256':sha(tar)}], version, lib['license'])
                for filename in lib['files']:
                    path = 'package/' + filename
                    library_inputs[(name, filename)] = (member(path), inp(path), lib)
        hf, hf_input, hf_lib = library_inputs[('@huggingface/tokenizers', 'dist/tokenizers.min.cjs')]
        hf = hf.decode('utf-8')
        if re.search(r'\brequire\s*\(', hf):
            raise ValueError('tokenizers CJS contains require(')
        add('vendor/hf-tokenizers.src.js', PRELUDE + 'self.TS.src.hfTokenizers=' + compact(wrap_cjs(hf)) + ';', [hf_input], hf_lib['version'], hf_lib['license'])
        pdf, pi, pl = library_inputs[('pdfjs-dist', 'build/pdf.min.mjs')]
        worker, wi, _ = library_inputs[('pdfjs-dist', 'build/pdf.worker.min.mjs')]
        add('vendor/pdfjs.src.js', PRELUDE + 'self.TS.src.pdfjs=' + compact(pdf.decode('utf-8')) + ';self.TS.src.pdfjsWorker=' + compact(worker.decode('utf-8')) + ';', [pi, wi], pl['version'], pl['license'])
        gsap, gi, gl = library_inputs[('gsap', 'dist/gsap.min.js')]
        add('vendor/gsap.min.js', gsap, [gi], gl['version'], gl['license'])
        for local in ([False, True] if include_local else [False]):
            ordered = [catalogs[local][i['id']] for i in spec['tokenizers'] if (i['store'] == 'local') == local]
            path = 'data/tokenizers.local.js' if local else 'data/tokenizers.js'
            add(path, '(self.TS=self.TS||{}).' + ('tokenizersLocal' if local else 'tokenizers') + '=' + compact(ordered) + ';', [inp for i in ordered for inp in entries[i['file']]['inputs']], '1', 'Project')
        for local in ([False, True] if include_local else [False]):
            path = 'test/expected_counts.local.json' if local else 'test/expected_counts.json'
            items = [i for i in eligible if (i['store'] == 'local') == local]
            add(path, json.dumps(expected[local], ensure_ascii=False, indent=2) + '\n', [inp for i in items for inp in entries[f"tokenizers/{'local/' if local else ''}{i['id']}.js"]['inputs']], '1', 'Project')
        for local in ([False, True] if include_local else [False]):
            required = inventory(spec, local)
            if not required <= entries.keys():
                raise ValueError(f'incomplete staged inventory: {sorted(required-entries.keys())}')
            manifest = {'generated':datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z'), 'files':sorted((entries[p] for p in required), key=lambda e:e['path'])}
            validate_manifest(manifest)
            outputs['vendor/MANIFEST.local.json' if local else 'vendor/MANIFEST.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
        outputs['tools/tokenizer_sources.json'] = (json.dumps(spec, ensure_ascii=False, indent=2) + '\n').encode()
        publish(outputs)
        # Remove legacy public copies of tokenizers now restricted to local storage.
        for item in spec['tokenizers']:
            if item['store'] == 'local':
                legacy = ROOT / 'tokenizers' / (item['id'] + '.js')
                if legacy.exists():
                    legacy.unlink()
    print(f'Total stored size: {sum(e["bytes"] for e in entries.values()) / 1e6:.2f} MB')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--self-test', action='store_true')
    commands = parser.add_subparsers(dest='command')
    fetch_parser = commands.add_parser('fetch')
    fetch_parser.add_argument('--only', nargs='+', action='extend', default=[])
    fetch_parser.add_argument('--include-local', action='store_true')
    fetch_parser.add_argument('--licenses-only', action='store_true')
    verify_parser = commands.add_parser('verify')
    verify_parser.add_argument('--include-local', action='store_true')
    args = parser.parse_args()
    if args.self_test and not args.command:
        self_test()
    elif args.command == 'fetch' and not args.self_test:
        if args.licenses_only:
            if args.only or args.include_local:
                parser.error('--licenses-only cannot be combined with --only or --include-local')
            fetch_licenses_only()
        else:
            fetch(args.only, args.include_local)
    elif args.command == 'verify' and not args.self_test:
        verify(args.include_local)
    else:
        parser.error('choose --self-test, fetch, or verify')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, KeyError, tarfile.TarError) as exc:
        print(f'Error: {exc}', file=sys.stderr)
        sys.exit(1)
