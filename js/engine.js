(function (s) {
  const TS = s.TS;
  const loading = new Map();
  const pending = new Map();
  const slots = new Map();
  let worker;
  let sequence = 0;

  // SPEC §4.1: reject all requests and discard a worker after a fatal error.
  function failWorker(event) {
    const failed = worker;
    worker = null;
    failed?.terminate();
    for (const item of pending.values()) item.reject(new Error(event.message));
    pending.clear();
    loading.clear();
    slots.clear();
  }

  // SPEC §4.1: settle the request associated with each worker response.
  function receive({ data }) {
    const key = data.type === 'loaded' || (data.type === 'error' && data.reqId == null) ?
      'load:' + data.id : data.reqId;
    const item = pending.get(key);
    if (!item) return;
    pending.delete(key);
    if (data.type === 'error') item.reject(new Error(data.error));
    else item.resolve(data);
  }

  // SPEC §2.5: start one Blob worker that also works from file URLs.
  function start() {
    if (worker) return worker;
    const source = TS.src.hfTokenizers + '\n(' + TS.workerMain.toString() + ')();';
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    worker = new Worker(url);
    URL.revokeObjectURL(url);
    worker.onmessage = receive;
    worker.onerror = failWorker;
    return worker;
  }

  // SPEC §3.2: load each tokenizer once per worker.
  function ensure(id) {
    if (!loading.has(id)) {
      const promise = (async () => {
        const entry = [...(TS.tokenizers || []), ...(TS.tokenizersLocal || [])].find(item => item.id === id);
        // SPEC §3.2: a tokenizer downloaded into the browser cache is already in TS.tokData.
        const preloaded = !entry && TS.tokData?.[id];
        if (!entry && !preloaded) throw new Error('Unknown tokenizer: ' + id);
        if (entry) await TS.load(entry.file);
        const data = TS.tokData[id];
        await new Promise((resolve, reject) => {
          pending.set('load:' + id, { resolve, reject });
          start().postMessage({ type: 'load', id, ...data });
        });
      })();
      loading.set(id, promise);
      promise.catch(() => { if (loading.get(id) === promise) loading.delete(id); });
    }
    return loading.get(id);
  }

  // SPEC §4.1: newer requests in the same slot supersede older requests.
  async function count(id, text, options = {}) {
    const slot = options.slot ?? 'default';
    const reqId = ++sequence;
    const previous = slots.get(slot);
    const old = pending.get(previous);
    if (old) {
      pending.delete(previous);
      old.reject(new Error('Count superseded'));
    }
    slots.set(slot, reqId);
    await ensure(id);
    if (slots.get(slot) !== reqId) throw new Error('Count superseded');
    return new Promise((resolve, reject) => {
      pending.set(reqId, { resolve, reject });
      start().postMessage({ type: 'count', reqId, id, text,
        wantTokens: options.wantTokens, maxTokens: options.maxTokens });
    });
  }
  TS.engine = { start, ensure, count };
})(self);
