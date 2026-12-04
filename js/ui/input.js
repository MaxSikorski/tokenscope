(function (s) {
  const TS = s.TS;
  const DEBOUNCE_MS = 250;
  const SNIFF_BYTES = 8192;
  const BIG_TEXT = 50 * 1024 * 1024;
  const CATEGORY_LABELS = { prose: 'prose', code: 'code', json: 'JSON / data',
    multilingual: 'non-English', emoji: 'emoji' };
  const el = {};
  let files = [];
  let pendingFiles = null;
  let textPart = null;
  let typingTimer = null;
  let onChange = () => {};
  let pdfjs = null;

  function $(id) {
    return document.getElementById(id);
  }

  // SPEC §4.1: characters, words and lines are always shown (cheap loops, no big arrays).
  function countMatches(text, pattern) {
    let count = 0;
    pattern.lastIndex = 0;
    while (pattern.exec(text)) count++;
    return count;
  }

  function lineCount(text) {
    if (!text) return 0;
    let count = 1;
    let index = text.indexOf('\n');
    while (index !== -1) {
      count++;
      index = text.indexOf('\n', index + 1);
    }
    return count;
  }

  function stats(texts) {
    const total = { chars: 0, words: 0, lines: 0 };
    for (const text of texts) {
      total.chars += text.length - countMatches(text, /[\uDC00-\uDFFF]/g);
      total.words += countMatches(text, /\S+/g);
      total.lines += lineCount(text);
    }
    return total;
  }

  function renderStats() {
    const total = stats(parts().map(part => part.text));
    el.chars.textContent = TS.fmt.int(total.chars);
    el.words.textContent = TS.fmt.int(total.words);
    el.lines.textContent = TS.fmt.int(total.lines);
  }

  // SPEC §4.1: the textarea is one part; loaded files are one part each.
  function parts() {
    if (files.length) return files.filter(file => file.text != null);
    if (!textPart || textPart.text !== el.text.value) textPart = { name: null, text: el.text.value };
    return [textPart];
  }

  function mode() {
    return files.length ? 'files' : 'text';
  }

  function setStatus(message) {
    el.status.textContent = message || '';
  }

  // SPEC §4.1: counting is debounced 250 ms while typing.
  function onTyping() {
    if (files.length) clearFiles();
    renderStats();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => onChange('text'), DEBOUNCE_MS);
  }

  function clearFiles() {
    files = [];
    el.filePanel.hidden = true;
    el.text.placeholder = el.text.dataset.placeholder;
  }

  // SPEC §4.1: Clear empties the text and any loaded files.
  function clear() {
    clearTimeout(typingTimer);
    clearFiles();
    pendingFiles = null;
    el.bigConfirm.hidden = true;
    el.text.value = '';
    setStatus('');
    renderStats();
    onChange('clear');
  }

  function blobUrl(source) {
    return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  }

  // SPEC §4.1: pdf.js loads lazily; its ESM source and worker come from Blob URLs (works from file://).
  async function loadPdfjs() {
    if (pdfjs) return pdfjs;
    await TS.load('vendor/pdfjs.src.js');
    const lib = await import(blobUrl(TS.src.pdfjs));
    lib.GlobalWorkerOptions.workerSrc = blobUrl(TS.src.pdfjsWorker);
    pdfjs = lib;
    return lib;
  }

  function pageText(content) {
    return content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : '')).join('');
  }

  async function pdfText(bytes) {
    const lib = await loadPdfjs();
    const task = lib.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true,
      useWorkerFetch: false });
    const doc = await task.promise;
    const pages = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      pages.push(pageText(await page.getTextContent()));
    }
    await task.destroy();
    return pages.join('\n\n');
  }

  function isPdf(file, head) {
    const magic = String.fromCharCode(...head.slice(0, 5));
    return magic === '%PDF-' || /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  }

  function entry(file, path, fields) {
    return { name: path || file.name, size: file.size, text: null, ...fields };
  }

  async function readPdf(file, path) {
    try {
      const text = await pdfText(new Uint8Array(await file.arrayBuffer()));
      if (!text.trim()) return entry(file, path, { skipped: 'PDF has no text layer (scanned?)' });
      return entry(file, path, { text, kind: 'pdf' });
    } catch (error) {
      return entry(file, path, { skipped: 'PDF could not be read' });
    }
  }

  // SPEC §4.1: a NUL byte in the first 8 KB or a UTF-8 decode failure means binary: skipped.
  async function readFile(file, path) {
    const head = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    if (isPdf(file, head)) return readPdf(file, path);
    if (head.includes(0)) return entry(file, path, { skipped: 'binary' });
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      return entry(file, path, { text, kind: 'text' });
    } catch (error) {
      return entry(file, path, { skipped: 'binary' });
    }
  }

  // SPEC §4.1: folders are walked through webkitGetAsEntry; hidden files are left out.
  function readEntries(reader) {
    return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
  }

  function entryFile(fileEntry) {
    return new Promise((resolve, reject) => fileEntry.file(resolve, reject));
  }

  async function walk(fsEntry, out) {
    if (fsEntry.name.startsWith('.')) return;
    if (fsEntry.isFile) {
      out.push({ file: await entryFile(fsEntry), path: fsEntry.fullPath.replace(/^\//, '') });
      return;
    }
    if (!fsEntry.isDirectory) return;
    const reader = fsEntry.createReader();
    for (;;) {
      const batch = await readEntries(reader);
      if (!batch.length) break;
      for (const child of batch) await walk(child, out);
    }
  }

  // Entries must be taken synchronously inside the drop event, before any await.
  function dropSources(dataTransfer) {
    const items = [...(dataTransfer.items || [])];
    const entries = items.map(item => item.webkitGetAsEntry && item.webkitGetAsEntry()).filter(Boolean);
    const plain = [...(dataTransfer.files || [])].map(file => ({ file, path: file.name }));
    return { entries, plain };
  }

  async function collect(sources) {
    if (!sources.entries.length) return sources.plain;
    const out = [];
    for (const fsEntry of sources.entries) await walk(fsEntry, out);
    return out;
  }

  function fromInput(input) {
    return [...input.files].map(file => ({ file, path: file.webkitRelativePath || file.name }))
      .filter(item => !item.path.split('/').some(part => part.startsWith('.')));
  }

  function textBytes(loaded) {
    return loaded.reduce((total, item) => total + (item.text == null ? 0 : item.size), 0);
  }

  // SPEC §4.1: read every file, then ask before counting more than 50 MB of text.
  async function load(sources) {
    if (!sources.length) return;
    setStatus('Reading ' + sources.length + (sources.length === 1 ? ' file…' : ' files…'));
    const loaded = [];
    for (const item of sources) loaded.push(await readFile(item.file, item.path));
    setStatus('');
    if (textBytes(loaded) > BIG_TEXT) {
      askBeforeCounting(loaded);
      return;
    }
    useFiles(loaded);
  }

  function askBeforeCounting(loaded) {
    pendingFiles = loaded;
    const size = TS.fmt.bytes(textBytes(loaded));
    el.bigConfirmText.textContent = 'That is ' + size + ' of text. Counting it can take a while and ' +
      'a lot of memory. Count it anyway?';
    el.bigConfirm.hidden = false;
  }

  function confirmBig() {
    el.bigConfirm.hidden = true;
    const loaded = pendingFiles;
    pendingFiles = null;
    if (loaded) useFiles(loaded);
  }

  function cancelBig() {
    el.bigConfirm.hidden = true;
    pendingFiles = null;
    setStatus('Nothing counted.');
  }

  function useFiles(loaded) {
    clearTimeout(typingTimer);
    files = loaded;
    el.text.value = '';
    const count = loaded.length;
    el.text.placeholder = count + (count === 1 ? ' file' : ' files') +
      ' loaded. Type or paste here to count text instead, or press Clear.';
    el.filePanel.hidden = false;
    renderStats();
    renderFileTable(null, null);
    onChange('files');
  }

  function categoryLabel(classification) {
    if (!classification) return '';
    if (classification.mixed) {
      return 'mixed (' + classification.candidates.map(key => CATEGORY_LABELS[key]).join(', ') + ')';
    }
    return CATEGORY_LABELS[classification.category];
  }

  function tokensCell(result, index) {
    if (!result) return '…';
    const value = result.perPart[index];
    return (result.exact ? '' : '~') + TS.fmt.int(value);
  }

  function fileRow(file, result, partIndex) {
    const esc = TS.fmt.escape;
    if (file.text == null) {
      return '<tr class="skipped"><td class="name">' + esc(file.name) + '</td><td class="num">' +
        TS.fmt.bytes(file.size) + '</td><td class="num">—</td><td>skipped: ' + esc(file.skipped) +
        '</td></tr>';
    }
    const label = categoryLabel(TS.counting.classification(file));
    return '<tr><td class="name">' + esc(file.name) + '</td><td class="num">' + TS.fmt.bytes(file.size) +
      '</td><td class="num">' + tokensCell(result, partIndex) + '</td><td>' + esc(label) + '</td></tr>';
  }

  function totalRow(result) {
    const counted = files.filter(file => file.text != null).length;
    const skipped = files.length - counted;
    const size = files.reduce((total, file) => total + file.size, 0);
    const tokens = result ? (result.exact ? '' : '~') + TS.fmt.int(result.count) : '…';
    const note = skipped ? counted + ' counted, ' + skipped + ' skipped' : counted + ' counted';
    return '<tr><td>Total</td><td class="num">' + TS.fmt.bytes(size) + '</td><td class="num">' + tokens +
      '</td><td>' + note + '</td></tr>';
  }

  // SPEC §4.1: per-file table (name, size, tokens for the model in focus, category) plus a total.
  function renderFileTable(result) {
    if (!files.length) return;
    let partIndex = 0;
    const rows = files.map(file => {
      const row = fileRow(file, result, partIndex);
      if (file.text != null) partIndex++;
      return row;
    });
    el.fileBody.innerHTML = rows.join('');
    el.fileFoot.innerHTML = totalRow(result);
  }

  // SPEC §4.1: the drop zone is the whole tool area.
  function bindDrop() {
    let depth = 0;
    el.tool.addEventListener('dragenter', event => {
      if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
      depth++;
      el.overlay.hidden = false;
    });
    el.tool.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (!depth) el.overlay.hidden = true;
    });
    el.tool.addEventListener('dragover', event => event.preventDefault());
    el.tool.addEventListener('drop', event => {
      event.preventDefault();
      depth = 0;
      el.overlay.hidden = true;
      if (!event.dataTransfer) return;
      collect(dropSources(event.dataTransfer)).then(load);
    });
    window.addEventListener('dragover', event => event.preventDefault());
    window.addEventListener('drop', event => event.preventDefault());
  }

  function bindButtons() {
    el.text.addEventListener('input', onTyping);
    $('clear-input').addEventListener('click', clear);
    $('choose-files').addEventListener('click', () => el.fileInput.click());
    $('choose-folder').addEventListener('click', () => el.folderInput.click());
    for (const input of [el.fileInput, el.folderInput]) {
      input.addEventListener('change', () => {
        load(fromInput(input));
        input.value = '';
      });
    }
    $('big-count').addEventListener('click', confirmBig);
    $('big-cancel').addEventListener('click', cancelBig);
  }

  function init(options) {
    onChange = options.onChange;
    Object.assign(el, { text: $('input-text'), chars: $('stat-chars'), words: $('stat-words'),
      lines: $('stat-lines'), status: $('input-status'), tool: $('tool'), overlay: $('drop-overlay'),
      filePanel: $('file-panel'), fileBody: document.querySelector('#file-table tbody'),
      fileFoot: document.querySelector('#file-table tfoot'), fileInput: $('file-input'),
      folderInput: $('folder-input'), bigConfirm: $('big-confirm'), bigConfirmText: $('big-confirm-text') });
    el.text.dataset.placeholder = el.text.placeholder;
    bindDrop();
    bindButtons();
    renderStats();
  }

  TS.ui = TS.ui || {};
  TS.ui.input = { init, parts, mode, renderFileTable, setStatus, categoryLabel, BIG_TEXT };
})(self);
