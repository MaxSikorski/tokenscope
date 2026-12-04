(function (s) {
  const TS = s.TS;
  const WARN_AT = 0.8;
  const el = {};
  let callbacks = {};
  let lastCountText = '';

  function $(id) {
    return document.getElementById(id);
  }

  function readInt(input, fallback, min) {
    const value = Math.floor(Number(input.value));
    return Number.isFinite(value) && value >= min ? value : fallback;
  }

  // SPEC §4.2: Expected output, Cached share, Batch and × runs feed every price on the page.
  function settings() {
    return {
      outputTokens: readInt(el.output, 0, 0),
      cachedShare: Number(el.cached.value) / 100,
      batch: el.batch.checked,
      runs: readInt(el.runs, 1, 1)
    };
  }

  // SPEC §4.2: an explicitly chosen variant other than `:batch` (e.g. `:tee`) keeps its own prices.
  function fixedVariant(selection) {
    const chosen = selection.variant;
    return chosen && chosen !== selection.model.variants?.batch ? chosen : null;
  }

  // SPEC §4.2: otherwise the Batch toggle picks the `:batch` prices; off means the base prices.
  function variantFor(selection, current) {
    const fixed = fixedVariant(selection);
    if (fixed) return fixed;
    const batch = selection.model.variants?.batch;
    return current.batch && batch ? batch : null;
  }

  // SPEC §4.2: one pricing rule for the card, the compare table and the × runs total.
  function quote(selection, inputTokens, current = settings()) {
    return TS.price({ model: selection.model, variant: variantFor(selection, current), inputTokens,
      outputTokens: current.outputTokens, cachedShare: current.cachedShare, runs: current.runs });
  }

  function basePrices(selection, current) {
    return variantFor(selection, current) || selection.model.price || {};
  }

  function tokenizerLabel(route) {
    const entry = [...(TS.tokenizers || []), ...(TS.tokenizersLocal || [])]
      .find(item => item.id === route.tokenizerId);
    return entry ? entry.label + ' tokenizer' : 'tokenizer downloaded from Hugging Face';
  }

  function calibrationEntry(route) {
    const calibration = TS.calibration;
    if (!calibration || !route.calibrationKey) return null;
    const table = route.source === 'model' ? calibration.models : calibration.generations;
    return table?.[route.calibrationKey] || null;
  }

  // SPEC §4.2: estimates name the calibration date, or say "not calibrated yet".
  function calibrationText(route) {
    const entry = calibrationEntry(route);
    if (!entry) return 'not calibrated yet';
    const date = entry.measuredAt || TS.calibration.runAt;
    return date ? 'calibrated ' + String(date).slice(0, 10) : 'calibrated';
  }

  function categoryText(result, parts) {
    const label = TS.ui.input.categoryLabel;
    if (parts.length === 1) return 'counted as ' + label(TS.counting.classification(parts[0]));
    const names = result.categories.map(key => label({ category: key }));
    return 'counted per file (' + names.join(', ') + ')';
  }

  // SPEC §4.2: "~11,000 tokens · est. +10%", raw count, category and calibration in small print.
  function countHtml(result) {
    if (!result) return '<span class="big">0</span> tokens';
    if (result.exact) return '<span class="big">' + TS.fmt.int(result.count) + '</span> tokens';
    return '<span class="big">~' + TS.fmt.int(result.count) + '</span> tokens · est. +10%';
  }

  function detailText(view) {
    const { route, result, parts } = view;
    if (!result || !parts.length) return '';
    if (result.exact) return 'Counted with the ' + tokenizerLabel(route) + '.';
    const ratio = result.ratio == null ? 'per-file ratios' : '× ' + result.ratio.toFixed(2);
    const reference = route.reference || 'o200k';
    return 'Raw ' + reference + ' count ' + TS.fmt.int(result.raw) + ' ' + ratio + ' · ' +
      categoryText(result, parts) + ' · ' + calibrationText(route) + '.';
  }

  function renderCount(view) {
    const html = countHtml(view.result);
    el.count.innerHTML = html;
    if (html !== lastCountText && view.result) TS.motion.settle(el.count.querySelector('.big'));
    lastCountText = html;
    const status = view.status ? view.status : detailText(view);
    el.detail.textContent = status;
  }

  function renderHead(view) {
    const { selection, route } = view;
    const model = selection.model;
    el.model.textContent = TS.ui.picker.shortName(model);
    let idLine = view.id;
    if (model.aliasOf) idLine += ' · alias of ' + model.aliasOf;
    el.id.textContent = idLine;
    const exact = route.kind === 'exact';
    el.badge.className = 'badge ' + (exact ? 'exact' : 'estimate');
    el.badge.textContent = exact ? 'Exact' : 'Estimate';
  }

  // SPEC §4.2: context gauge, warning at 80% and 100%.
  function renderGauge(view) {
    const context = view.selection.model.context;
    const tokens = view.result ? view.result.count : 0;
    el.gauge.classList.remove('warn', 'over');
    if (!context) {
      el.gaugeFill.style.width = '0';
      el.gaugeLabel.textContent = 'Context window not listed.';
      return;
    }
    const share = tokens / context;
    el.gaugeFill.style.width = Math.min(100, share * 100) + '%';
    const size = TS.fmt.int(context);
    if (share >= 1) {
      el.gauge.classList.add('over');
      el.gaugeLabel.textContent = "Doesn't fit: " + TS.fmt.percent(share) + ' of the ' + size +
        '-token context window.';
    } else if (share >= WARN_AT) {
      el.gauge.classList.add('warn');
      el.gaugeLabel.textContent = 'Close to the limit: ' + TS.fmt.percent(share) + ' of the ' + size +
        '-token context window.';
    } else {
      el.gaugeLabel.textContent = TS.fmt.percent(share) + ' of the ' + size + '-token context window.';
    }
  }

  function ratesText(prices) {
    const parts = [TS.fmt.perMillion(prices.in) + '/M input', TS.fmt.perMillion(prices.out) + '/M output'];
    if (prices.cacheRead != null) parts.push(TS.fmt.perMillion(prices.cacheRead) + '/M cached');
    return parts.join(' · ');
  }

  function breakdownText(price, current) {
    if (price.total == null) return 'This model has no listed price for part of the request.';
    const parts = ['Input ' + TS.fmt.usd(price.input), 'output ' + TS.fmt.usd(price.output)];
    if (current.runs > 1) parts.push('× ' + TS.fmt.int(current.runs) + ' runs');
    return parts.join(' · ');
  }

  function note(element, text) {
    element.hidden = !text;
    element.textContent = text || '';
  }

  // SPEC §4.2: name the long-prompt tier in use.
  function tierText(price, base) {
    if (!price.tier) return '';
    const rate = price.tier.in ?? base.in;
    return 'Long-prompt price: over ' + TS.fmt.compact(price.tier.minPrompt) + ' tokens, ' +
      TS.fmt.perMillion(rate) + '/M input. The whole request is billed at this rate.';
  }

  // SPEC §4.2: within 10% below a threshold, warn that the price may jump.
  function thresholdText(price) {
    if (!price.nearThreshold) return '';
    return 'Close to the ' + TS.fmt.compact(price.threshold) + '-token price step (prompt plus chat ' +
      'wrapper): a slightly longer prompt is billed at a higher rate.';
  }

  // SPEC §4.2: time-of-day prices show the current window and when the next one starts.
  function windowText(price, base) {
    if (!price.window) return '';
    const now = TS.fmt.perMillion(price.window.in ?? base.in) + '/M input until ' +
      TS.fmt.hhmm(price.window.utcEnd) + ' UTC';
    const next = price.nextWindow ? '; ' + TS.fmt.perMillion(price.nextWindow.in) + '/M from ' +
      TS.fmt.hhmm(price.nextWindow.utcStart) + ' UTC' : '';
    return 'Price changes by time of day. Now ' + now + next + '.';
  }

  function renderCost(view) {
    const current = settings();
    const tokens = view.result ? view.result.count : 0;
    const price = quote(view.selection, tokens, current);
    const base = basePrices(view.selection, current);
    el.costTotal.textContent = price.total == null ? 'Price not listed' : TS.fmt.usd(price.total);
    el.costCaption.textContent = current.runs > 1 ? 'for ' + TS.fmt.int(current.runs) + ' runs' : 'to send';
    el.breakdown.textContent = breakdownText(price, current);
    el.rates.textContent = ratesText(base);
    note(el.tierNote, tierText(price, base));
    note(el.thresholdNote, thresholdText(price));
    note(el.windowNote, windowText(price, base));
  }

  function renderBatch(view) {
    const hasBatch = Boolean(view.selection.model.variants?.batch) && !fixedVariant(view.selection);
    el.batchRow.hidden = !hasBatch;
  }

  function renderPin(view) {
    el.pin.textContent = view.pinned ? 'Pinned to compare ✓' : 'Pin to compare';
    el.pin.setAttribute('aria-pressed', String(view.pinned));
  }

  // SPEC §3.2: downloadable models offer "Get exact count", naming the size and the host first.
  function renderOffer(view) {
    const route = view.route;
    if (route.kind !== 'downloadable') {
      el.offer.hidden = true;
      el.offer.innerHTML = '';
      return;
    }
    el.offer.hidden = false;
    if (!TS.tokCache.readable(route.tok)) {
      el.offer.innerHTML = '<p class="hint">This model\'s tokenizer can\'t be read in the browser yet, ' +
        'so the count stays an estimate.</p>';
      return;
    }
    if (view.download) {
      el.offer.innerHTML = '<p class="hint" id="exact-progress">' + TS.fmt.escape(view.download) + '</p>';
      return;
    }
    const size = TS.fmt.bytes(route.tok.bytes || 0);
    el.offer.innerHTML = '<button class="btn primary-btn small" id="get-exact" type="button">' +
      'Get exact count — download ' + size + ' tokenizer from huggingface.co</button>' +
      '<p class="hint">Downloads ' + TS.fmt.escape(route.hf) + ' from huggingface.co once, checks its ' +
      'hash and keeps it in this browser. Your text is not sent.</p>' + errorHtml(view.downloadError);
    $('get-exact').addEventListener('click', callbacks.onGetExact);
  }

  function errorHtml(message) {
    if (!message) return '';
    return '<p class="price-note" id="exact-error">' + TS.fmt.escape(message) + '</p>';
  }

  function render(view) {
    renderHead(view);
    renderCount(view);
    renderGauge(view);
    renderBatch(view);
    renderCost(view);
    renderPin(view);
    renderOffer(view);
  }

  function setBatch(on) {
    el.batch.checked = on;
  }

  function bind() {
    const changed = () => callbacks.onSettings(settings());
    el.output.addEventListener('input', changed);
    el.runs.addEventListener('input', changed);
    el.batch.addEventListener('change', changed);
    el.cached.addEventListener('input', () => {
      el.cachedValue.textContent = el.cached.value + '%';
      changed();
    });
    for (const button of document.querySelectorAll('.quick')) {
      button.addEventListener('click', () => {
        el.output.value = button.dataset.value;
        changed();
      });
    }
    el.pin.addEventListener('click', () => callbacks.onPin());
  }

  function init(options) {
    callbacks = options;
    Object.assign(el, { model: $('result-model'), id: $('result-id'), badge: $('result-badge'),
      count: $('result-count'), detail: $('result-detail'), offer: $('exact-offer'), gauge: $('gauge'),
      gaugeFill: $('gauge-fill'), gaugeLabel: $('gauge-label'), costTotal: $('cost-total'),
      costCaption: $('cost-caption'), breakdown: $('cost-breakdown'), rates: $('cost-rates'),
      tierNote: $('tier-note'), thresholdNote: $('threshold-note'), windowNote: $('window-note'),
      output: $('output-tokens'), cached: $('cached-share'), cachedValue: $('cached-share-value'),
      batch: $('batch-toggle'), batchRow: $('batch-row'), runs: $('runs'), pin: $('pin-focus') });
    bind();
  }

  TS.ui = TS.ui || {};
  TS.ui.results = { init, render, settings, quote, setBatch };
})(self);
