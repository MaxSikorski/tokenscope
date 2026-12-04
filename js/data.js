(function (s) {
  const TS = s.TS;

  // SPEC §2.5: load the required catalog and optional local data.
  async function init() {
    await Promise.all(['data/catalog.js', 'data/generations.js', 'data/tokenizers.js'].map(TS.load));
    await Promise.all([
      TS.load('data/calibration.js').catch(() => { TS.calibration = null; }),
      TS.load('data/tokenizers.local.js').catch(() => { TS.tokenizersLocal = []; })
    ]);
  }

  // SPEC §3.1: retain the selected offer while following aliases for tokenizer metadata.
  function model(id) {
    const models = TS.catalog.models;
    let selected = models.find(item => item.id === id) ||
      models.find(item => (item.aliases || []).includes(id));
    let variant = null;
    if (!selected && id.includes(':')) {
      const split = id.lastIndexOf(':');
      selected = models.find(item => item.id === id.slice(0, split));
      variant = selected?.variants?.[id.slice(split + 1)] ?? null;
      if (!variant) selected = null;
    }
    if (!selected) return null;
    let routingModel = selected;
    const seen = new Set();
    while (routingModel.aliasOf && !seen.has(routingModel.id)) {
      seen.add(routingModel.id);
      const target = models.find(item => item.id === routingModel.aliasOf);
      if (!target) break;
      routingModel = target;
    }
    return { model: selected, variant, routingModel };
  }
  TS.data = { init, model };
})(self);
