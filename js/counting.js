(function (s) {
  const TS = s.TS;
  const CLASSIFY_LIMIT = 2000000;
  const CLASSIFY_SLICE = 600000;
  const TOKEN_VIEW_LIMIT = 20000;

  // SPEC §5: routes see tokenizers downloaded into this browser as exact.
  function routeFor(id) {
    return TS.route(id, TS.tokCache.blobs);
  }

  // SPEC §5: exact routes count with their own tokenizer, estimates with the reference.
  function tokenizerFor(route) {
    if (route.kind === 'exact') return route.tokenizerId;
    return route.reference || 'o200k';
  }

  // SPEC §6: very large texts are classified on a head/middle/tail sample to keep the page responsive.
  function classifySample(text) {
    if (text.length <= CLASSIFY_LIMIT) return text;
    const middle = Math.floor(text.length / 2 - CLASSIFY_SLICE / 2);
    return [text.slice(0, CLASSIFY_SLICE), text.slice(middle, middle + CLASSIFY_SLICE),
      text.slice(-CLASSIFY_SLICE)].join('\n');
  }

  function classification(part) {
    if (!part.classification) part.classification = TS.classify(classifySample(part.text));
    return part.classification;
  }

  // SPEC §4.4: one count per tokenizer per text, shared by the results card and compare table.
  function countAll(tokenizerIds, parts, options) {
    const counts = new Map();
    for (const id of tokenizerIds) counts.set(id, countParts(id, parts, options));
    return counts;
  }

  async function prepare(id) {
    if (TS.tokCache.isCached(id)) await TS.tokCache.ensureLoaded(id);
  }

  // SPEC §4.1: count every part off the main thread; the token-view part also returns its tokens.
  async function countParts(id, parts, options) {
    await prepare(id);
    const wantTokens = options.tokensFor === id;
    const jobs = parts.map((part, index) => TS.engine.count(id, part.text, {
      slot: id + ':' + index,
      wantTokens: wantTokens && index === options.viewPart,
      maxTokens: options.maxTokens ?? TOKEN_VIEW_LIMIT
    }));
    const results = await Promise.all(jobs);
    return { id, perPart: results.map(result => result.count), tokens: pickTokens(results, options) };
  }

  function pickTokens(results, options) {
    return results[options.viewPart]?.tokens || null;
  }

  function sum(values) {
    return values.reduce((total, value) => total + value, 0);
  }

  // SPEC §6: multi-file input is classified per file, estimated per file, and summed.
  function estimateParts(route, perPart, parts) {
    const estimates = parts.map((part, index) => TS.estimate({ rawRefCount: perPart[index], route,
      classification: classification(part) }));
    const categories = [...new Set(estimates.map(item => item.category))];
    const ratios = [...new Set(estimates.map(item => item.ratio))];
    return { exact: false, count: sum(estimates.map(item => item.count)),
      raw: sum(perPart), perPart: estimates.map(item => item.count), categories,
      ratio: ratios.length === 1 ? ratios[0] : null };
  }

  // SPEC §5/§6: the shown number, exact or padded estimate.
  function resultFor(route, counted, parts) {
    if (route.kind === 'exact') {
      return { exact: true, count: sum(counted.perPart), raw: sum(counted.perPart),
        perPart: counted.perPart, categories: [] };
    }
    return estimateParts(route, counted.perPart, parts);
  }

  TS.counting = { TOKEN_VIEW_LIMIT, routeFor, tokenizerFor, countAll, resultFor, classification };
})(self);
