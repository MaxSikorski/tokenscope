(function (s) {
  const TS = s.TS;
  const HOST = 'https://huggingface.co/';
  const blobs = new Set();

  // SPEC §3.2: tokenizers downloaded on earlier visits route as exact (TS.route cachedBlobs).
  async function init() {
    try {
      const keys = await TS.idb.keys('tokenizers');
      for (const key of keys) blobs.add(key);
    } catch (error) {
      // No IndexedDB (private mode, old Safari): downloads still work for this visit.
    }
    return blobs;
  }

  function cacheKey(tok) {
    return tok.blob || tok.sha256;
  }

  // SPEC §3.2: Kimi-style tiktoken.model files need a converter the browser doesn't have.
  function readable(tok) {
    return !/tiktoken\.model$/.test(tok.file);
  }

  // SPEC §3.2: files come straight from Hugging Face at the pinned revision.
  function fileUrl(hf, revision, file) {
    return HOST + hf + '/resolve/' + revision + '/' + file;
  }

  function sourceUrl(route) {
    return fileUrl(route.hf, route.tok.revision, route.tok.file);
  }

  function configUrl(route) {
    const file = route.tok.file;
    const folder = file.includes('/') ? file.slice(0, file.lastIndexOf('/') + 1) : '';
    return fileUrl(route.hf, route.tok.revision, folder + 'tokenizer_config.json');
  }

  function hex(buffer) {
    return [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  // SPEC §3.2: git's blob id is SHA-1 over "blob <n>\0" followed by the bytes.
  async function gitBlobSha1(bytes) {
    const header = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const joined = new Uint8Array(header.length + bytes.length);
    joined.set(header, 0);
    joined.set(bytes, header.length);
    return hex(await crypto.subtle.digest('SHA-1', joined));
  }

  async function sha256(bytes) {
    return hex(await crypto.subtle.digest('SHA-256', bytes));
  }

  // SPEC §3.2: large (LFS) files are pinned by SHA-256; small ones by their git blob id.
  async function verify(tok, bytes) {
    if (tok.sha256) return (await sha256(bytes)) === tok.sha256;
    return (await gitBlobSha1(bytes)) === tok.blob;
  }

  // SPEC §4.1: report download progress while streaming the response.
  async function readWithProgress(response, total, onProgress) {
    if (!response.body || !response.body.getReader) return new Uint8Array(await response.arrayBuffer());
    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.length;
      onProgress(received, total);
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }

  async function fetchConfig(route) {
    if (!route.tok.config) return {};
    const response = await fetch(configUrl(route));
    if (!response.ok) return {};
    return response.json();
  }

  // SPEC §3.2 "Get exact count": download, check the pin, keep in IndexedDB, then count exact.
  async function download(route, onProgress = () => {}) {
    const tok = route.tok;
    const response = await fetch(sourceUrl(route));
    if (!response.ok) throw new Error('huggingface.co answered ' + response.status);
    const bytes = await readWithProgress(response, tok.bytes, onProgress);
    if (!(await verify(tok, bytes))) {
      throw new Error("The downloaded file didn't match its pinned hash, so it wasn't used.");
    }
    const json = new TextDecoder().decode(bytes);
    JSON.parse(json);
    const config = await fetchConfig(route);
    const key = cacheKey(tok);
    const record = { json, config, hf: route.hf, file: tok.file, revision: tok.revision,
      bytes: bytes.length, savedAt: new Date().toISOString() };
    TS.tokData = TS.tokData || {};
    TS.tokData[key] = { json, config };
    blobs.add(key);
    await TS.idb.put('tokenizers', key, record).catch(() => {});
    return key;
  }

  // SPEC §3.2: put a cached tokenizer into TS.tokData before the engine loads it.
  async function ensureLoaded(key) {
    TS.tokData = TS.tokData || {};
    if (TS.tokData[key]) return;
    const record = await TS.idb.get('tokenizers', key);
    if (!record) throw new Error('Cached tokenizer missing: ' + key);
    TS.tokData[key] = { json: record.json, config: record.config || {} };
  }

  function isCached(key) {
    return blobs.has(key);
  }

  TS.tokCache = { HOST, blobs, init, readable, sourceUrl, download, ensureLoaded, isCached,
    gitBlobSha1, sha256 };
})(self);
