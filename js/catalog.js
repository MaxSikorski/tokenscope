(function (s) {
  const TS = s.TS;
  const SOURCE = 'https://openrouter.ai/api/v1/models';
  const DAY = 86400;
  const FLAGSHIP_LABS = ['anthropic', 'openai', 'google', 'x-ai'];
  const RECENT_DAYS = 180;
  const OPEN_PINS = 4;

  // SPEC §3.1: remember the bundled snapshot so a refresh can keep its tokenizer records.
  function rememberBundled() {
    if (!TS.bundledCatalog) TS.bundledCatalog = TS.catalog;
  }

  // SPEC §3.1: a refreshed catalog in IndexedDB wins unless the bundled snapshot is newer.
  async function loadSaved() {
    rememberBundled();
    let saved = null;
    try {
      saved = await TS.idb.get('catalog', 'current');
    } catch (error) {
      return false;
    }
    if (!saved || !Array.isArray(saved.models)) return false;
    if (Date.parse(saved.fetchedAt) < Date.parse(TS.bundledCatalog.fetchedAt)) return false;
    TS.catalog = saved;
    return true;
  }

  // SPEC §3.1 / §2.1: only called from the "Refresh models" button; goes to openrouter.ai.
  async function refresh() {
    rememberBundled();
    const response = await fetch(SOURCE);
    if (!response.ok) throw new Error('openrouter.ai answered ' + response.status);
    const data = await response.json();
    const result = TS.catalogTransform.transform(data);
    TS.catalogTransform.keepTokenizers(result.models, TS.bundledCatalog.models);
    const catalog = { fetchedAt: new Date().toISOString(), source: SOURCE,
      sourceCount: data.data.length, refreshed: true, models: result.models };
    TS.catalog = catalog;
    await TS.idb.put('catalog', 'current', catalog).catch(() => {});
    return catalog;
  }

  function localDate(iso) {
    const date = new Date(iso);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
  }

  // SPEC §4.5: header badge, "Offline · catalog <date>" or "Catalog: refreshed today".
  function badgeText(now = new Date()) {
    const catalog = TS.catalog;
    if (!catalog.refreshed) return 'Offline · catalog ' + catalog.fetchedAt.slice(0, 10);
    const when = localDate(catalog.fetchedAt);
    if (when === localDate(now.toISOString())) return 'Catalog: refreshed today';
    return 'Catalog: refreshed ' + when;
  }

  function catalogDate() {
    return TS.catalog.fetchedAt.slice(0, 10);
  }

  // SPEC §3.1: aliases are listed under their target, so the picker skips them.
  function listed(model) {
    return !model.aliasOf;
  }

  function newestFirst(a, b) {
    return (b.created || 0) - (a.created || 0);
  }

  // SPEC §4.4: "mythos" models are open to verified organizations only on OpenRouter, so most
  // visitors can't use them; they never become a default pin.
  function restricted(model) {
    return model.id.includes('mythos');
  }

  // SPEC §4.4: the flagship is the priciest input among models from the last 180 days.
  function flagshipOf(lab, models, cutoff) {
    const recent = models.filter(model => model.lab === lab && listed(model) &&
      (model.created || 0) >= cutoff && model.price?.in != null && !restricted(model));
    recent.sort((a, b) => b.price.in - a.price.in || newestFirst(a, b));
    return recent[0] || null;
  }

  // SPEC §4.4: the four newest open-weight models from different labs with an exact route.
  function openWeightPins(models) {
    const candidates = models.filter(model => model.openWeight && listed(model) && !restricted(model));
    candidates.sort(newestFirst);
    const picked = [];
    const labs = new Set();
    for (const model of candidates) {
      if (picked.length === OPEN_PINS) break;
      if (labs.has(model.lab)) continue;
      if (TS.route(model.id).kind !== 'exact') continue;
      labs.add(model.lab);
      picked.push(model);
    }
    return picked;
  }

  // SPEC §4.4: default pins, recomputed from whichever catalog is current.
  function defaultPins() {
    const models = TS.catalog.models;
    const cutoff = Date.parse(TS.catalog.fetchedAt) / 1000 - RECENT_DAYS * DAY;
    const flagships = FLAGSHIP_LABS.map(lab => flagshipOf(lab, models, cutoff)).filter(Boolean);
    return [...flagships, ...openWeightPins(models)].map(model => model.id);
  }

  function labLabel(group) {
    const named = group.find(model => (model.name || '').includes(': '));
    return named ? named.name.split(': ')[0] : group[0].lab;
  }

  // SPEC §4.2: picker groups by lab, newest first, labs ordered by their newest model.
  function groups() {
    const byLab = new Map();
    for (const model of TS.catalog.models.filter(listed)) {
      if (!byLab.has(model.lab)) byLab.set(model.lab, []);
      byLab.get(model.lab).push(model);
    }
    const result = [...byLab.entries()].map(([lab, models]) => {
      models.sort(newestFirst);
      return { lab, label: labLabel(models), models };
    });
    result.sort((a, b) => newestFirst(a.models[0], b.models[0]));
    return result;
  }

  TS.catalogs = { SOURCE, loadSaved, refresh, badgeText, catalogDate, defaultPins, groups };
})(self);
