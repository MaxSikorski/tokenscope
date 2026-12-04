(function (s) {
  const TS = s.TS;
  const ID_PATTERN = /^~?[\w.-]+\/[\w.~:-]+$/;
  const el = {};
  let selectedId = null;
  let options = [];
  let active = -1;
  let unknownId = null;
  let onSelect = () => {};

  function $(id) {
    return document.getElementById(id);
  }

  function shortName(model) {
    const name = model.name || model.id;
    return name.includes(': ') ? name.slice(name.indexOf(': ') + 2) : name;
  }

  // SPEC §2.6: every model carries its badge, Exact or Estimate.
  function badgeFor(id) {
    const exact = TS.counting.routeFor(id).kind === 'exact';
    return '<span class="badge ' + (exact ? 'exact' : 'estimate') + '">' +
      (exact ? 'Exact' : 'Estimate') + '</span>';
  }

  function matches(model, words) {
    const haystack = (model.id + ' ' + (model.name || '') + ' ' + (model.aliases || []).join(' '))
      .toLowerCase();
    return words.every(word => haystack.includes(word));
  }

  function optionHtml(model, index) {
    const esc = TS.fmt.escape;
    return '<div class="option" role="option" id="model-option-' + index + '" data-id="' + esc(model.id) +
      '" aria-selected="' + (model.id === selectedId) + '"><div><div class="option-name">' +
      esc(shortName(model)) + '</div><div class="option-id">' + esc(model.id) + '</div></div>' +
      badgeFor(model.id) + '</div>';
  }

  // SPEC §4.2: searchable list grouped by lab, newest first.
  function renderList(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const html = [];
    options = [];
    for (const group of TS.catalogs.groups()) {
      const hits = group.models.filter(model => matches(model, words));
      if (!hits.length) continue;
      html.push('<div role="group" aria-label="' + TS.fmt.escape(group.label) + '">');
      html.push('<div class="group-label">' + TS.fmt.escape(group.label) + '</div>');
      for (const model of hits) {
        html.push(optionHtml(model, options.length));
        options.push(model.id);
      }
      html.push('</div>');
    }
    if (!options.length) html.push('<div class="option-empty">No model matches.</div>');
    el.list.innerHTML = html.join('');
    setActive(options.length && words.length ? 0 : -1);
    showUnknown(query, !options.length);
  }

  function setActive(index) {
    active = index;
    for (const node of el.list.querySelectorAll('.option.active')) node.classList.remove('active');
    const node = index >= 0 ? $('model-option-' + index) : null;
    if (node) {
      node.classList.add('active');
      node.scrollIntoView({ block: 'nearest' });
      el.search.setAttribute('aria-activedescendant', node.id);
    } else {
      el.search.removeAttribute('aria-activedescendant');
    }
  }

  function open() {
    el.list.hidden = false;
    el.search.setAttribute('aria-expanded', 'true');
  }

  function close() {
    el.list.hidden = true;
    el.search.setAttribute('aria-expanded', 'false');
    el.search.value = displayName();
  }

  function displayName() {
    const resolved = selectedId && TS.data.model(selectedId);
    return resolved ? resolved.model.name || resolved.model.id : '';
  }

  // SPEC §4.2: an OpenRouter id that isn't in the catalog offers "Refresh models".
  function showUnknown(query, noMatch) {
    const text = query.trim();
    const unknown = noMatch && ID_PATTERN.test(text) && !TS.data.model(text);
    el.unknown.hidden = !unknown;
    unknownId = unknown ? text : null;
    if (unknown) {
      el.unknownText.textContent = 'No model "' + text + '" in the catalog from ' +
        TS.catalogs.catalogDate() + '. It may be newer than this list.';
    }
  }

  function choose(id) {
    selectedId = id;
    unknownId = null;
    el.unknown.hidden = true;
    close();
    el.search.blur();
    onSelect(id);
  }

  // SPEC §4.2: typing or pasting an OpenRouter id (lab/model, :variant, ~alias) jumps to it.
  function jumpToId(text) {
    const id = text.trim();
    if (!ID_PATTERN.test(id)) return false;
    if (!TS.data.model(id)) {
      showUnknown(id, true);
      return false;
    }
    choose(id);
    return true;
  }

  function onKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      // SPEC §4.2: with no matches there is nothing to move to.
      if (!options.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(Math.max(0, Math.min(options.length - 1, active + step)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (jumpToId(el.search.value)) return;
      if (active >= 0 && options[active]) choose(options[active]);
    } else if (event.key === 'Escape') {
      close();
      el.search.blur();
    }
  }

  function bind() {
    el.search.addEventListener('focus', () => {
      renderList('');
      open();
      el.search.select();
    });
    el.search.addEventListener('input', () => {
      renderList(el.search.value);
      open();
    });
    el.search.addEventListener('paste', () => setTimeout(() => jumpToId(el.search.value), 0));
    el.search.addEventListener('keydown', onKey);
    el.search.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement !== el.search) close();
    }, 150));
    el.list.addEventListener('mousedown', event => {
      const option = event.target.closest('.option');
      if (!option) return;
      event.preventDefault();
      choose(option.dataset.id);
    });
  }

  function setSelected(id) {
    selectedId = id;
    if (document.activeElement !== el.search) el.search.value = displayName();
  }

  // Re-read the catalog after a refresh or a tokenizer download (badges may change).
  function refresh() {
    if (!el.list.hidden) renderList(el.search.value);
    else el.search.value = displayName();
  }

  function init(callbacks) {
    onSelect = callbacks.onSelect;
    Object.assign(el, { search: $('model-search'), list: $('model-list'), unknown: $('model-unknown'),
      unknownText: $('model-unknown-text') });
    bind();
  }

  TS.ui = TS.ui || {};
  function pendingId() {
    return unknownId;
  }

  TS.ui.picker = { init, setSelected, refresh, jumpToId, pendingId, shortName, ID_PATTERN };
})(self);
