(function (s) {
  const TS = s.TS;
  const COLORS = 11;
  const STRIDE = 4;
  const POP_COUNT = 160;
  const el = {};
  let callbacks = {};
  let tokens = [];
  let hot = null;
  let lastKey = '';
  let lastView = null;

  function $(id) {
    return document.getElementById(id);
  }

  // SPEC §4.3: colors cycle with a stride coprime to 11, so neighbours never share a color
  // and each neighbour sits far away on the color wheel.
  function colorIndex(index) {
    return (index * STRIDE) % COLORS;
  }

  // SPEC §4.3: whitespace shows as ·, a newline as ↵ followed by a real line break.
  function visible(text) {
    if (text === '') return '◌';
    return TS.fmt.escape(text.replace(/\r/g, '␍').replace(/\n/g, '↵').replace(/[ \t ]/g, '·'));
  }

  function breaksAfter(text) {
    const count = (text.match(/\n/g) || []).length;
    return '<br>'.repeat(count);
  }

  function chipHtml(token, index) {
    return '<span class="tok tok-c' + colorIndex(index) + '" data-i="' + index + '">' +
      visible(token.text) + '</span>' + breaksAfter(token.text);
  }

  function setNote(text) {
    el.note.textContent = text;
  }

  function clearChips() {
    tokens = [];
    el.view.innerHTML = '';
    el.more.hidden = true;
    hideTip();
  }

  // SPEC §4.3: for estimates, one line on why instead of chips.
  function reasonFor(view) {
    if (!view.hasText) return 'Tokens appear here as you type.';
    if (view.route.kind !== 'exact') {
      const download = view.route.kind === 'downloadable' && TS.tokCache.readable(view.route.tok) ?
        ' Get the exact count above to see them.' : '';
      return "This count is an estimate, so the model's real token splits aren't known." + download;
    }
    if (!view.enabled) return 'Token view is off.';
    if (view.multi) return 'The token view shows one text at a time: paste text or drop a single file.';
    return '';
  }

  function renderMore(shown, total) {
    el.more.hidden = shown >= total;
    if (shown < total) {
      el.moreText.textContent = 'Showing the first ' + TS.fmt.int(shown) + ' of ' + TS.fmt.int(total) +
        ' tokens.';
    }
  }

  // SPEC §4.3: price settings re-render the card, but the chips only change with their tokens.
  function unchanged(view, reason) {
    if (!lastView) return false;
    return lastView.tokens === view.tokens && lastView.total === view.total &&
      lastView.reason === reason && lastView.id === view.id;
  }

  // SPEC §4.3: on by default for exact routes; first 20,000 tokens, then "Show all".
  function render(view) {
    const reason = reasonFor(view);
    if (unchanged(view, reason)) return;
    lastView = { tokens: view.tokens, total: view.total, reason, id: view.id };
    if (reason || !view.tokens) {
      clearChips();
      setNote(reason);
      lastKey = '';
      return;
    }
    setNote('');
    tokens = view.tokens;
    el.view.innerHTML = tokens.map(chipHtml).join('');
    renderMore(tokens.length, view.total);
    const key = view.id + '|' + view.route.tokenizerId;
    if (key !== lastKey) TS.motion.popIn([...el.view.querySelectorAll('.tok')].slice(0, POP_COUNT));
    lastKey = key;
  }

  function tipText(index) {
    const token = tokens[index];
    const partial = token.text === '' ? ' · part of a character' : '';
    return 'ID <b>' + token.id + '</b> <span>· token #' + TS.fmt.int(index + 1) + partial + '</span>';
  }

  function placeTip(chip) {
    const rect = chip.getBoundingClientRect();
    const tip = el.tip.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - tip.width - 8,
      rect.left + rect.width / 2 - tip.width / 2));
    const above = rect.top - tip.height - 8;
    el.tip.style.left = left + 'px';
    el.tip.style.top = (above > 8 ? above : rect.bottom + 8) + 'px';
  }

  // SPEC §4.3: hover brightens the chip, adds a glow, scales it and shows id and index.
  function showTip(chip) {
    if (hot === chip) return;
    hideTip();
    hot = chip;
    chip.classList.add('is-hot');
    TS.motion.hover(chip, true);
    el.tip.innerHTML = tipText(Number(chip.dataset.i));
    el.tip.hidden = false;
    placeTip(chip);
  }

  // SPEC §4.3: the tooltip is fixed on <body>, so it follows its chip when the page scrolls.
  function followScroll() {
    if (hot) placeTip(hot);
  }

  function hideTip() {
    if (hot) {
      hot.classList.remove('is-hot');
      TS.motion.hover(hot, false);
    }
    hot = null;
    el.tip.hidden = true;
  }

  function bind() {
    el.view.addEventListener('mouseover', event => {
      const chip = event.target.closest('.tok');
      if (chip) showTip(chip);
    });
    el.view.addEventListener('mouseleave', hideTip);
    el.view.addEventListener('scroll', followScroll, { passive: true });
    window.addEventListener('scroll', followScroll, { passive: true });
    el.toggle.addEventListener('change', () => callbacks.onToggle(el.toggle.checked));
    el.showAll.addEventListener('click', () => callbacks.onShowAll());
  }

  function enabled() {
    return el.toggle.checked;
  }

  function init(options) {
    callbacks = options;
    Object.assign(el, { view: $('token-view'), note: $('token-note'), more: $('token-more'),
      moreText: $('token-more-text'), showAll: $('token-show-all'), tip: $('token-tip'),
      toggle: $('token-toggle') });
    bind();
  }

  TS.ui = TS.ui || {};
  TS.ui.tokenView = { init, render, enabled, colorIndex };
})(self);
