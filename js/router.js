(function (s) {
  const TS = s.TS;
  TS.openaiO200k = [/^openai\/(?:gpt-4o|gpt-4\.1|gpt-5|o1|o3|o4|gpt-oss)/];

  // SPEC §3.2: match the first generation, then newest, then family.
  function pickGeneration(model) {
    const generations = (TS.generations || []).filter(item => item.family === model.family);
    return generations.find(item => (item.match || []).some(pattern => new RegExp(pattern).test(model.id))) ||
      generations.find(item => item.newest) || { id: model.family };
  }

  // SPEC §5: select the calibration key independently of the routing kind.
  function calibrationFor(id, model, generation, reference) {
    const calibration = TS.calibration || {};
    const models = calibration.models || {};
    const matches = entry => entry && (!reference || entry.reference === reference);
    const key = matches(models[id]) ? id : matches(models[model.id]) ? model.id : null;
    if (key) return { source: 'model', calibrationKey: key, entry: models[key] };
    const entry = (calibration.generations || {})[generation];
    return matches(entry) ? { source: 'generation', calibrationKey: generation, entry } :
      { source: 'none', calibrationKey: null, entry: null };
  }

  // SPEC §5: route stored tokenizers before OpenAI and downloadable models.
  TS.route = function (id, cachedBlobs = new Set()) {
    const resolved = TS.data.model(id);
    const model = resolved?.routingModel || { id, family: id.split('/')[0] };
    const generation = pickGeneration(model).id;
    const tok = model.tok;
    const stored = [...(TS.tokenizers || []), ...(TS.tokenizersLocal || [])].find(item =>
      tok && ((tok.blob && tok.blob === item.sourceBlob) ||
        (tok.sha256 && tok.sha256 === item.sourceSha256)));
    if (stored) return { kind: 'exact', tokenizerId: stored.id, generation };
    // SPEC §5: a verified browser-cached tokenizer is an exact route.
    const cachedKey = tok && (tok.blob || tok.sha256);
    if (cachedKey && cachedBlobs.has(cachedKey)) {
      return { kind: 'exact', tokenizerId: cachedKey, generation };
    }
    const openai = model.lab === 'openai' && !model.openWeight;
    if (openai && TS.openaiO200k.some(pattern => pattern.test(model.id))) {
      return { kind: 'exact', tokenizerId: 'o200k', generation };
    }
    if (model.openWeight && model.hf && tok) {
      return { kind: 'downloadable', hf: model.hf, tok, generation };
    }
    const calibration = calibrationFor(id, model, generation, openai ? 'o200k' : null);
    return {
      kind: 'estimate',
      reference: openai ? 'o200k' : calibration.entry?.reference || 'o200k',
      generation,
      source: calibration.source,
      calibrationKey: calibration.calibrationKey
    };
  };
})(self);
