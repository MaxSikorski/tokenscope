import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root, p)).toString('utf8');
try {
  const context = vm.createContext({ TextEncoder, TextDecoder, console });
  context.self = context;
  vm.runInContext(read('vendor/hf-tokenizers.src.js'), context);
  vm.runInContext(context.TS.src.hfTokenizers, context);
  vm.runInContext(read('data/tokenizers.js'), context);
  const sources = JSON.parse(read('tools/tokenizer_sources.json'));
  const expected = JSON.parse(read('test/expected_counts.json'));
  const samples = fs.readdirSync(path.join(root, 'data/samples')).filter(f => f.endsWith('.txt')).sort();
  const allIds = sources.tokenizers.map(item => item.id);
  if (new Set(allIds).size !== allIds.length) throw new Error('Duplicate source IDs');
  const repoIds = sources.tokenizers.filter(item => item.store === 'repo').map(item => item.id);
  if (Object.keys(expected).sort().join('\0') !== [...repoIds].sort().join('\0')) throw new Error('Repo expected counts do not match source IDs');
  const repo = context.TS.tokenizers;
  const ids = repo.map(item => item.id);
  if (new Set(ids).size !== ids.length || [...ids].sort().join('\0') !== repoIds.sort().join('\0')) throw new Error('Repo catalog does not match source IDs');
  const localPath = path.join(root, 'data/tokenizers.local.js');
  let local = [];
  const localCountsPath = path.join(root, 'test/expected_counts.local.json');
  let localExpected = {};
  if (fs.existsSync(localPath) !== fs.existsSync(localCountsPath)) throw new Error('Local catalog and expected counts must either both exist or both be absent');
  if (fs.existsSync(localPath)) {
    vm.runInContext(read('data/tokenizers.local.js'), context);
    local = context.TS.tokenizersLocal;
    const localIds = local.map(item => item.id);
    const required = sources.tokenizers.filter(item => item.store === 'local').map(item => item.id);
    if (new Set(localIds).size !== localIds.length || [...localIds].sort().join('\0') !== required.sort().join('\0')) throw new Error('Local catalog does not match source IDs');
    localExpected = JSON.parse(read('test/expected_counts.local.json'));
    if (Object.keys(localExpected).sort().join('\0') !== [...required].sort().join('\0')) throw new Error('Local expected counts do not match source IDs');
  }
  if (!samples.length || !repo.length) throw new Error('No samples or tokenizers');
  let failed = false;
  const rows = [];
  for (const [item, isLocal] of [...repo.map(item => [item, false]), ...local.map(item => [item, true])]) {
    if (typeof item.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(item.id) || item.file !== `tokenizers/${isLocal ? 'local/' : ''}${item.id}.js`) throw new Error(`Invalid wrapper path for ${item.id}: ${item.file}`);
    const itemExpected = (isLocal ? localExpected : expected)[item.id];
    if (Object.keys(itemExpected).sort().join('\0') !== samples.join('\0')) throw new Error(`Sample set mismatch for ${item.id}`);
    vm.runInContext(read(item.file), context);
    const { json, config } = context.TS.tokData[item.id];
    const tokenizer = new context.HFTok.Tokenizer(JSON.parse(json), config);
    for (const sample of samples) {
      const actual = tokenizer.encode(read(`data/samples/${sample}`), { add_special_tokens: false }).ids.length;
      const reference = itemExpected[sample];
      const match = actual === reference;
      rows.push({ tokenizer: item.id, sample, expected: reference, actual, result: match ? 'OK' : 'MISMATCH' });
      if (!match) failed = true;
    }
    delete context.TS.tokData[item.id];
  }
  console.log(`Checked repo tokenizers: ${repo.map(item => item.id).join(', ')}`);
  console.log(local.length ? `Checked local tokenizers: ${local.map(item => item.id).join(', ')}` : 'Local tokenizers not checked (local catalog and counts are both required)');
  console.table(rows);
  if (failed) process.exitCode = 1;
} catch (error) {
  console.error(`Parity test failed: ${error.message}`);
  process.exitCode = 1;
}
