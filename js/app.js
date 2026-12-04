(function (s) {
  const TS = s.TS;
  const FOCUS_KEY = 'ts.focus';
  const SHOW_ALL = 1e9;
  const state = { focusId: null, pass: 0, passes: 0, showAll: false, download: null,
    plan: null, last: null, loaded: new Set() };

  // SPEC §2.5: blocked storage (private modes, strict settings) must never stop the page.
  function readStorage(key) {
    try {
      return localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (error) {
      // Not saved; the page still works for this visit.
    }
  }

  // ---- focus model ----------------------------------------------------------------------

  function focusView() {
    const selection = TS.data.model(state.focusId);
    return { id: state.focusId, selection, route: TS.counting.routeFor(state.focusId) };
  }

  // SPEC §4.2: start on the last model used, else the first exact default pin.
  function initialFocus() {
    const saved = readStorage(FOCUS_KEY);
    if (saved && TS.data.model(saved)) return saved;
    const pins = TS.catalogs.defaultPins();
    const exact = pins.find(id => TS.counting.routeFor(id).kind === 'exact');
    return exact || pins[0] || TS.catalog.models[0].id;
  }

  function select(id) {
    state.focusId = id;
    state.showAll = false;
    writeStorage(FOCUS_KEY, id);
    // SPEC §4.2: the Batch toggle follows the chosen id: on for `:batch`, off otherwise.
    TS.ui.results.setBatch(/:batch$/.test(id));
    TS.ui.picker.setSelected(id);
    recount();
  }

  // ---- counting ---------------------------------------------------------------------------

  function compareRows() {
    return TS.ui.compare.rows().map(row => ({ ...row, selection: TS.data.model(row.id),
      route: TS.counting.routeFor(row.id) }));
  }

  // SPEC §4.4: one count per tokenizer or reference, shared by the card and the table.
  function planCounts(focus, rows, parts) {
    const focusTok = TS.counting.tokenizerFor(focus.route);
    const tokenizers = [...new Set([focusTok, ...rows.map(row => TS.counting.tokenizerFor(row.route))])];
    const single = parts.length === 1;
    const wantTokens = focus.route.kind === 'exact' && TS.ui.tokenView.enabled() && single;
    const options = { tokensFor: wantTokens ? focusTok : null, viewPart: single ? 0 : -1,
      maxTokens: state.showAll ? SHOW_ALL : TS.counting.TOKEN_VIEW_LIMIT };
    return { focusTok, tokenizers, counts: TS.counting.countAll(tokenizers, parts, options) };
  }

  function loadingStatus(tokenizerId) {
    if (state.loaded.has(tokenizerId)) return 'Counting…';
    const entry = (TS.tokenizers || []).find(item => item.id === tokenizerId);
    if (!entry) return 'Loading the tokenizer…';
    return 'Loading the ' + entry.label + ' tokenizer (' + TS.fmt.bytes(entry.bytes) + ', from this site)…';
  }

  function superseded(error) {
    return /superseded/i.test(String(error && error.message));
  }

  // SPEC §4.1: every change of text, files, model or pins recounts; stale passes are dropped.
  async function recount() {
    const pass = ++state.pass;
    state.passes++;
    const parts = TS.ui.input.parts();
    const focus = focusView();
    const rows = compareRows();
    const hasText = parts.some(part => part.text.length);
    if (!hasText) {
      state.plan = null;
      state.last = { focus, rows, parts, focusCounted: null, rowCounts: new Map() };
      renderAll();
      return;
    }
    const plan = planCounts(focus, rows, parts);
    state.plan = plan;
    state.last = { focus, rows, parts, focusCounted: null, rowCounts: new Map(),
      status: loadingStatus(plan.focusTok) };
    renderAll();
    await settleFocus(pass, plan);
    await settleRows(pass, plan);
  }

  async function settleFocus(pass, plan) {
    try {
      const counted = await plan.counts.get(plan.focusTok);
      if (pass !== state.pass) return;
      state.loaded.add(plan.focusTok);
      state.last.focusCounted = counted;
      state.last.status = null;
    } catch (error) {
      if (pass !== state.pass || superseded(error)) return;
      state.last.status = 'Counting failed: ' + error.message;
    }
    renderFocus();
  }

  async function settleRows(pass, plan) {
    const settled = await Promise.allSettled(plan.tokenizers.map(id => plan.counts.get(id)));
    if (pass !== state.pass) return;
    plan.tokenizers.forEach((id, index) => {
      if (settled[index].status !== 'fulfilled') return;
      state.loaded.add(id);
      state.last.rowCounts.set(id, settled[index].value);
    });
    state.last.rowsDone = true;
    renderCompare();
  }

  // ---- rendering --------------------------------------------------------------------------

  function focusResult() {
    const { focus, parts, focusCounted } = state.last;
    return focusCounted ? TS.counting.resultFor(focus.route, focusCounted, parts) : null;
  }

  // SPEC §4.1: with nothing to count (only skipped or empty files) the file table shows zeros.
  function emptyResult(parts) {
    return { exact: true, count: 0, raw: 0, perPart: parts.map(() => 0), categories: [] };
  }

  function renderFocus() {
    const { focus, parts, focusCounted, status } = state.last;
    const result = focusResult();
    const hasText = parts.some(part => part.text.length);
    const download = downloadFor(focus.route);
    TS.ui.results.render({ id: focus.id, selection: focus.selection, route: focus.route, result,
      parts, status, pinned: TS.ui.compare.isPinned(focus.id), download: download?.text || null,
      downloadError: download?.error || null });
    TS.ui.tokenView.render({ id: focus.id, route: focus.route, enabled: TS.ui.tokenView.enabled(),
      hasText, multi: parts.length > 1,
      tokens: focusCounted?.tokens || null, total: focusCounted ? focusCounted.perPart[0] : 0 });
    TS.ui.input.renderFileTable(result || (hasText ? null : emptyResult(parts)));
  }

  function rowView(row) {
    const { parts, rowCounts, rowsDone } = state.last;
    const counted = rowCounts.get(TS.counting.tokenizerFor(row.route));
    const result = counted ? TS.counting.resultFor(row.route, counted, parts) : null;
    const tokens = result ? result.count : 0;
    const context = row.selection.model.context;
    const hasText = parts.some(part => part.text.length);
    return { ...row, result, pending: hasText && !rowsDone,
      contextShare: context && (result || !hasText) ? tokens / context : null,
      price: TS.ui.results.quote(row.selection, tokens) };
  }

  function renderCompare() {
    TS.ui.compare.render(state.last.rows.map(rowView), state.focusId);
  }

  function renderAll() {
    renderFocus();
    renderCompare();
  }

  // SPEC §4.2: settings only change prices, so nothing is recounted.
  function onSettings() {
    if (state.last) renderAll();
  }

  // ---- network actions (each button names its host first, SPEC §2.1) ---------------------------

  function progressText(received, total) {
    return 'Downloading ' + TS.fmt.bytes(received) + ' of ' + TS.fmt.bytes(total || received) +
      ' from huggingface.co…';
  }

  // SPEC §3.2: download state belongs to one tokenizer file, so it never shows on another model.
  function downloadKey(route) {
    return route.kind === 'downloadable' ? route.tok.blob || route.tok.sha256 : null;
  }

  function downloadFor(route) {
    const key = downloadKey(route);
    return key && state.download && state.download.key === key ? state.download : null;
  }

  function setDownload(key, fields) {
    state.download = { key, text: null, error: null, ...fields };
    renderFocus();
  }

  // SPEC §3.2: "Get exact count" downloads, verifies and caches, then the route becomes exact.
  async function getExact() {
    const route = focusView().route;
    const key = downloadKey(route);
    if (!key || downloadFor(route)?.text) return;
    setDownload(key, { text: 'Connecting to huggingface.co…' });
    let shown = '';
    try {
      await TS.tokCache.download(route, (received, total) => {
        const text = progressText(received, total);
        if (text === shown) return;
        shown = text;
        setDownload(key, { text });
      });
      state.download = null;
      TS.ui.picker.refresh();
      recount();
    } catch (error) {
      setDownload(key, { error: error.message });
    }
  }

  function refreshButtons
(disabled) {
    for (const button of document.querySelectorAll('.refresh-models')) button.disabled = disabled;
  }

  function setRefreshStatus(text) {
    document.getElementById('refresh-status').textContent = text;
  }

  function updateBadge() {
    document.getElementById('catalog-badge').textContent = TS.catalogs.badgeText();
  }

  // SPEC §3.1: "Refresh models" fetches the free OpenRouter list, only on click.
  async function refreshModels() {
    refreshButtons(true);
    setRefreshStatus('Fetching the model list from openrouter.ai…');
    try {
      const catalog = await TS.catalogs.refresh();
      updateBadge();
      setRefreshStatus('Catalog refreshed: ' + TS.fmt.int(catalog.models.length) + ' models.');
      afterRefresh();
    } catch (error) {
      setRefreshStatus("Couldn't refresh (" + error.message + '). The bundled catalog is still in use.');
    }
    refreshButtons(false);
  }

  function afterRefresh() {
    const typed = TS.ui.picker.pendingId() || '';
    if (!TS.data.model(state.focusId)) state.focusId = initialFocus();
    TS.ui.picker.setSelected(state.focusId);
    if (TS.ui.picker.jumpToId(typed)) return;
    TS.ui.picker.refresh();
    recount();
  }

  // ---- wiring -------------------------------------------------------------------------------

  function initUi() {
    TS.ui.input.init({ onChange: () => {
      state.showAll = false;
      recount();
    } });
    TS.ui.picker.init({ onSelect: select });
    TS.ui.results.init({ onSettings, onGetExact: getExact, onPin: () => {
      TS.ui.compare.toggle(state.focusId);
      recount();
    } });
    TS.ui.tokenView.init({ onToggle: recount, onShowAll: () => {
      state.showAll = true;
      recount();
    } });
    TS.ui.compare.init({ onFocus: select, onPinsChanged: recount });
    TS.ui.explainer.init();
    for (const button of document.querySelectorAll('.refresh-models')) {
      button.addEventListener('click', refreshModels);
    }
  }

  async function start() {
    TS.motion.start();
    await TS.data.init();
    await TS.catalogs.loadSaved();
    await TS.tokCache.init();
    initUi();
    updateBadge();
    state.focusId = initialFocus();
    TS.ui.picker.setSelected(state.focusId);
    await recount();
    document.body.dataset.ready = 'true';
  }

  TS.app = { state, recount, select };
  start().catch(error => {
    document.getElementById('input-status').textContent = 'The page failed to start: ' + error.message;
    throw error;
  });
})(self);
