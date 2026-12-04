(function (s) {
  // SPEC §4.1: this function is serialized into an independent Blob worker.
  s.TS.workerMain = function () {
    const cache = new Map();
    const byteMap = new Map();
    const bytes = [];
    for (let i = 33; i <= 126; i++) bytes.push(i);
    for (let i = 161; i <= 172; i++) bytes.push(i);
    for (let i = 174; i <= 255; i++) bytes.push(i);
    const unicode = [...bytes];
    let extra = 0;
    for (let i = 0; i < 256; i++) {
      if (!bytes.includes(i)) {
        bytes.push(i);
        unicode.push(256 + extra++);
      }
    }
    bytes.forEach((byte, index) => byteMap.set(String.fromCodePoint(unicode[index]), byte));
    const encoder = new TextEncoder();

    // SPEC §4.3: identify decoding rules from the tokenizer decoder configuration.
    function decoderHas(config, type) {
      return config?.type === type || (config?.decoders || []).some(item => decoderHas(item, type));
    }

    // SPEC §4.3: stream bytes so split characters attach to their completing token.
    function decodePieces(entry, encoded, limit) {
      const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
      const result = [];
      const count = Math.min(encoded.ids.length, limit);
      for (let index = 0; index < count; index++) {
        const token = encoded.tokens[index];
        if (entry.added.has(encoded.ids[index])) {
          const pending = decoder.decode();
          result.push(pending + token);
          continue;
        }
        const bytes = [];
        for (let i = 0; i < token.length;) {
          const hex = entry.byteFallback && token.slice(i).match(/^<0x([0-9A-Fa-f]{2})>/);
          if (hex) {
            bytes.push(parseInt(hex[1], 16));
            i += hex[0].length;
            continue;
          }
          const char = String.fromCodePoint(token.codePointAt(i));
          i += char.length;
          if (entry.byteLevel && byteMap.has(char)) bytes.push(byteMap.get(char));
          else bytes.push(...encoder.encode(entry.metaspace && char === '▁' ? ' ' : char));
        }
        result.push(decoder.decode(new Uint8Array(bytes), { stream: true }));
      }
      if (count === encoded.ids.length && result.length) result[result.length - 1] += decoder.decode();
      return result;
    }

    // SPEC §3.2: report whether the configured normalizer changed the text.
    function normalize(text, config) {
      if (!config) return text;
      if (config.type === 'Sequence') return (config.normalizers || []).reduce(normalize, text);
      if (config.type === 'NFC') return text.normalize('NFC');
      if (config.type === 'Replace' && config.pattern?.String != null) {
        return text.split(config.pattern.String).join(config.content);
      }
      return text;
    }

    function visibleNormalized(text, entry) {
      const normalized = normalize(text, entry.normalizer);
      return entry.metaspace ? normalized.replaceAll('▁', ' ') : normalized;
    }

    // SPEC §3.2: prepare the tokenizer and its decoding metadata once.
    function load(message) {
      const json = JSON.parse(message.json);
      const config = json.decoder;
      cache.set(message.id, { tokenizer: new HFTok.Tokenizer(json, message.config),
        byteLevel: decoderHas(config, 'ByteLevel'), byteFallback: decoderHas(config, 'ByteFallback'),
        metaspace: decoderHas(config, 'Metaspace') ||
          (config?.decoders || []).some(item => item.type === 'Replace' && item.pattern?.String === '▁'),
        normalizer: json.normalizer, added: new Set((json.added_tokens || []).map(item => item.id)) });
    }

    // SPEC §4.3: decode only the requested prefix of the encoded tokens.
    function count(message, start) {
      const entry = cache.get(message.id);
      const encoded = entry.tokenizer.encode(message.text, { add_special_tokens: false });
      const result = { type: 'counted', reqId: message.reqId, count: encoded.ids.length,
        ms: performance.now() - start, normalized: normalize(message.text, entry.normalizer) !== message.text ||
          visibleNormalized(message.text, entry) !== message.text };
      if (message.wantTokens) {
        const limit = Math.max(0, Math.floor(message.maxTokens ?? 20000));
        const pieces = decodePieces(entry, encoded, limit);
        result.tokens = pieces.map((text, index) => ({ id: encoded.ids[index], text }));
      }
      return result;
    }

    // SPEC §4.1: dispatch load and count requests and return errors to the caller.
    self.onmessage = function (event) {
      const message = event.data;
      const start = performance.now();
      try {
        if (message.type === 'load') {
          load(message);
          self.postMessage({ type: 'loaded', id: message.id, ms: performance.now() - start });
        } else if (message.type === 'count') {
          self.postMessage(count(message, start));
        }
      } catch (error) {
        self.postMessage({ type: 'error', id: message.id, reqId: message.reqId,
          error: String(error.message || error) });
      }
    };
  };
})(self);
