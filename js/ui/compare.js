(function (s) {
  const TS = s.TS;
  const STORAGE_KEY = 'ts.pins';
  const el = {};
  let callbacks = {};
  let sort = { key: null, dir: 1 };
  let lastRows = [];
  let lastFocus = null;

  // SPEC §4.4: the user's own pins live in localStorage under "ts.pins".
  function userPins() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
    } catch (error) {
      return [];
    }
  }

  function savePins(pins) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(pins));
    } catch (error) {
      // Storage full or blocked: pins last for this visit only.
    }
  }

  function isPinned(id) {
    return userPins().includes(id);
  }

  function toggle(id) {
    const pins = userPins();
    const next = pins.includes(id) ? pins.filter(item => item !== id) : [...pins, id];
    savePins(next);
    return next.includes(id);
  }

  // SPEC §4.4: user pins first, then the default pins they don't already cover.
  function rows() {
    const user = userPins().filter(id => TS.data.model(id));
    const defaults = TS.catalogs.defaultPins().filter(id => !user.includes(id));
    return [...user.map(id => ({ id, user: true })), ...defaults.map(id => ({ id, user: false }))];
  }

  function value(row, key) {
    if (key === 'name') return TS.ui.picker.shortName(row.selection.model).toLowerCase();
    if (key === 'tokens') return row.result ? row.result.count : null;
    if (key === 'context') return row.contextShare;
    if (key === 'cost') return row.price && !row.pending ? row.price.total : null;
    return null;
  }

  // SPEC §4.4: sortable by any column; missing values sort last.
  function sorted(list) {
    if (!sort.key) return list;
    return [...list].sort((a, b) => {
      const x = value(a, sort.key);
      const y = value(b, sort.key);
      if (x == null || y == null) return (x == null) - (y == null);
      if (x < y) return -sort.dir;
      if (x > y) return sort.dir;
      return 0;
    });
  }

  function tokensCell(row) {
    const exact = row.route.kind === 'exact';
    const badge = '<span class="badge ' + (exact ? 'exact' : 'estimate') + '">' +
      (exact ? 'Exact' : 'Est.') + '</span>';
    if (!row.result) return (row.pending ? '…' : '—') + badge;
    return (exact ? '' : '~') + TS.fmt.int(row.result.count) + badge;
  }

  function contextCell(row) {
    if (row.contextShare == null) return '—';
    return TS.fmt.percent(row.contextShare);
  }

  // SPEC §4.4: no cost until the row's count is in.
  function costCell(row) {
    if (row.pending || !row.price || row.price.total == null) return '—';
    return TS.fmt.usd(row.price.total);
  }

  function pinCell(row) {
    if (!row.user) return '<span class="default-pin">default</span>';
    return '<button class="unpin" type="button" data-unpin="' + TS.fmt.escape(row.id) +
      '" aria-label="Unpin ' + TS.fmt.escape(row.id) + '">×</button>';
  }

  function rowHtml(row) {
    const esc = TS.fmt.escape;
    const focus = row.id === lastFocus ? ' class="focus"' : '';
    return '<tr' + focus + ' data-id="' + esc(row.id) + '"><td class="row-name" data-focus="' + esc(row.id) +
      '"><div class="row-title">' + esc(TS.ui.picker.shortName(row.selection.model)) + '</div>' +
      '<div class="row-id">' + esc(row.id) + '</div></td><td class="num tokens">' + tokensCell(row) +
      '</td><td class="num context">' + contextCell(row) + '</td><td class="num cost">' + costCell(row) +
      '</td><td>' + pinCell(row) + '</td></tr>';
  }

  function renderSortState() {
    for (const th of el.table.querySelectorAll('th[data-key]')) {
      const state = th.dataset.key !== sort.key ? 'none' : sort.dir > 0 ? 'ascending' : 'descending';
      th.setAttribute('aria-sort', state);
    }
  }

  // SPEC §4.4: one row per pinned model: tokens (badge), context %, cost.
  function render(list, focusId) {
    lastRows = list;
    lastFocus = focusId;
    el.body.innerHTML = sorted(list).map(rowHtml).join('');
    renderSortState();
  }

  function onSort(key) {
    if (sort.key === key) sort = { key, dir: -sort.dir };
    else sort = { key, dir: 1 };
    render(lastRows, lastFocus);
  }

  function bind() {
    for (const th of el.table.querySelectorAll('th[data-key]')) {
      th.querySelector('.sort').addEventListener('click', () => onSort(th.dataset.key));
    }
    el.body.addEventListener('click', event => {
      const unpin = event.target.closest('[data-unpin]');
      if (unpin) {
        toggle(unpin.dataset.unpin);
        callbacks.onPinsChanged();
        return;
      }
      const name = event.target.closest('[data-focus]');
      if (name) callbacks.onFocus(name.dataset.focus);
    });
  }

  function init(options) {
    callbacks = options;
    el.table = document.getElementById('compare-table');
    el.body = el.table.querySelector('tbody');
    bind();
  }

  TS.ui = TS.ui || {};
  TS.ui.compare = { init, render, rows, userPins, isPinned, toggle, STORAGE_KEY };
})(self);
