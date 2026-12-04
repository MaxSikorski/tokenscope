(function (s) {
  const TS = s.TS = s.TS || {};
  const PRICE_KEYS = [['in', 'prompt'], ['out', 'completion'],
    ['cacheRead', 'input_cache_read'], ['cacheWrite', 'input_cache_write']];

  // SPEC §3.1: prices arrive as strings; empty means unknown (port of update_catalog.number).
  function number(value) {
    if (value == null || value === '') return null;
    return Number(value);
  }

  // SPEC §3.1: OpenRouter writes -1 for a dynamic price, which is not a known price.
  function priceNumber(value) {
    const result = number(value);
    return result === -1 ? null : result;
  }

  function pricePart(source) {
    const result = {};
    for (const [out, key] of PRICE_KEYS) result[out] = priceNumber(source[key]);
    return result;
  }

  // SPEC §3.1: keep every long-prompt and time-of-day override (port of update_catalog.price).
  function price(source, warnings = []) {
    const input = source || {};
    const result = pricePart(input);
    result.overrides = [];
    for (const tier of input.overrides || []) {
      const entry = { minPrompt: number(tier.min_prompt_tokens),
        utcStart: number(tier.utc_start), utcEnd: number(tier.utc_end) };
      const noWindow = entry.utcStart === null || entry.utcEnd === null;
      if (entry.minPrompt === null && noWindow) {
        warnings.push('Dropping override without a prompt threshold or complete UTC window');
        continue;
      }
      result.overrides.push(Object.assign(entry, pricePart(tier)));
    }
    return result;
  }

  // SPEC §3.1: Python truthiness for the `x or {}` idiom.
  function orEmpty(value) {
    return value || {};
  }

  // SPEC §3.1: the family is the tokenizer name, or the lab for Other/Router/missing.
  function familyOf(lab, tokenizer) {
    const useLab = tokenizer === 'Other' || tokenizer === 'Router' || !tokenizer;
    return (useLab ? lab : tokenizer).toLowerCase();
  }

  // SPEC §3.1: the fields kept per model (port of the dict built in update_catalog.transform).
  function modelEntry(entry, warnings) {
    const ident = entry.id;
    const lab = ident.split('/')[0];
    const tokenizer = orEmpty(entry.architecture).tokenizer ?? null;
    return {
      id: ident,
      name: entry.name ?? null,
      lab,
      created: entry.created ?? null,
      context: entry.context_length ?? null,
      maxOutput: orEmpty(entry.top_provider).max_completion_tokens ?? null,
      tokenizer,
      family: familyOf(lab, tokenizer),
      openWeight: Boolean(entry.is_open_weight),
      hf: entry.hugging_face_id || null,
      tok: null,
      price: price(entry.pricing, warnings),
      variants: {},
      aliases: []
    };
  }

  // Python's `==` on the JSON-like price dicts.
  function deepEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function baseOf(ident) {
    return ident.slice(0, ident.lastIndexOf(':'));
  }

  function suffixOf(ident) {
    return ident.slice(ident.lastIndexOf(':') + 1);
  }

  // SPEC §3.1: aliases fold into their target; Router entries without one are dropped;
  // `:variant` entries fold into their base model.
  function classify(entries, byId) {
    const models = new Map();
    const folded = new Map();
    const dropped = [];
    for (const entry of entries) {
      const ident = entry.id;
      const target = orEmpty(entry.alias_target).slug;
      if (target && byId.has(target)) {
        folded.set(ident, ['alias', target]);
      } else if (orEmpty(entry.architecture).tokenizer === 'Router') {
        dropped.push(ident);
      } else if (!target && ident.includes(':') && byId.has(baseOf(ident))) {
        folded.set(ident, ['variant', baseOf(ident)]);
      } else {
        models.set(ident, entry);
      }
    }
    return { models, folded, dropped };
  }

  // SPEC §3.1: an alias stays separate when its price or context differs from its target.
  function foldAlias(models, ident, target, byId, warnings) {
    models.get(target).aliases.push(ident);
    const entry = byId.get(ident);
    const same = deepEqual(price(entry.pricing), models.get(target).price) &&
      (entry.context_length ?? null) === models.get(target).context;
    if (same) return 1;
    const kept = modelEntry(entry, warnings);
    kept.aliasOf = target;
    models.set(ident, kept);
    return 0;
  }

  // SPEC §3.1: port of tools/update_catalog.py transform(); a Node test requires identical output.
  function transform(data) {
    const warnings = [];
    const entries = data.data;
    const byId = new Map(entries.map(entry => [entry.id, entry]));
    const sorted = classify(entries, byId);
    const models = new Map();
    for (const [ident, entry] of sorted.models) models.set(ident, modelEntry(entry, warnings));
    let variants = 0;
    let aliases = 0;
    for (const [ident, [kind, target]] of sorted.folded) {
      if (!models.has(target)) {
        models.set(ident, modelEntry(byId.get(ident), warnings));
      } else if (kind === 'alias') {
        aliases += foldAlias(models, ident, target, byId, warnings);
      } else {
        models.get(target).variants[suffixOf(ident)] = price(byId.get(ident).pricing, warnings);
        variants += 1;
      }
    }
    const list = [...models.values()];
    list.sort(compareModels);
    return { models: list, variants, aliases, dropped: sorted.dropped, warnings };
  }

  // SPEC §3.1: sorted by lab, then newest first (Python's tuple sort, stable).
  function compareModels(a, b) {
    if (a.lab !== b.lab) return a.lab < b.lab ? -1 : 1;
    return (b.created || 0) - (a.created || 0);
  }

  // SPEC §3.2: the page cannot call the Hugging Face API on refresh, so each model keeps
  // the tokenizer recorded in the bundled snapshot for the same repo.
  function keepTokenizers(models, snapshotModels) {
    const byRepo = new Map();
    for (const model of snapshotModels || []) {
      if (model.hf && model.tok && !byRepo.has(model.hf)) byRepo.set(model.hf, model.tok);
    }
    for (const model of models) {
      if (model.openWeight && model.hf && byRepo.has(model.hf)) model.tok = byRepo.get(model.hf);
    }
    return models;
  }

  TS.catalogTransform = { transform, price, keepTokenizers };
})(self);
