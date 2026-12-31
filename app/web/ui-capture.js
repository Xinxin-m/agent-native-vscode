// Usage and failure capture for the three Library clients. integration/build.py copies this file into Library Code.
// Privacy: a control id is only ever a data-usage attribute, a row kind, or text that appears in the client's own source.
(function (g) {
  const ROWS = ['chat-row', 'project-row', 'file-row', 'account-row', 'cc-card', 'cc-history-row', 'cc-daily-item', 'cc-graph-node-card',
    'ncard', 'ndaily', 'session-task-card', 'chat-output-row', 'chat-action-row', 'chat-tool-item', 'model-mix-row', 'chat-slash-picker',
    'project-picker-row', 'side-agent-row', 'resource-item', 'recent-row', 'lv-row', 'lv-host-card', 'graph-card', 'chat-title-row', 'ch-hrow', 'usage-card'];
  const ROW = ROWS.map(name => '.' + name).join(',');
  const CONTENT = '.markdown,.chat-markdown,.markdown-body,.workbench-markdown,.fv-rendered-edit';
  const INTERACTIVE = 'button,a[href],summary,select,input[type=checkbox],input[type=radio],input[type=button],input[type=submit],' +
    '[role=button],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=tab],[role=switch],[role=option],[role=treeitem],[data-usage]';
  // The page area of the PDF reader; its toolbar is outside.
  const PDF_PAGES = '.pdf-pages';
  const KEYS = /^(?:Key[A-Z]|Digit\d|Enter|Arrow(?:Up|Down|Left|Right)|Comma|Period|Slash|Backslash|Minus|Equal|Bracket(?:Left|Right))$/;
  const EDITING = /^(?:Cmd|Ctrl)\+(?:Shift\+)?[ACVXZ]$/;
  const EXTS = new Set(('html htm pdf md mdx txt log csv tsv json jsonl yaml yml toml xml parquet xlsx xls docx doc pptx ppt tex bib py ipynb r jl js cjs mjs jsx ts tsx css sh sql c cpp h rs go java png jpg jpeg gif webp svg heic mp4 mov mp3 wav zip gz tar').split(' '));
  // Views a page may report as opened, by name.
  const VIEWS = {'command-center': ['board', 'canvas', 'tree', 'daily', 'calendar', 'ledger', 'harness'], 'project-canvas': ['canvas', 'tree']};
  const SAFE = /^[\w .:*+&()'>…,?!-]{1,80}$/;

  function signature(error) {
    // The message can quote a path, so only the frame lines after it are read.
    const message = String(error?.message || '');
    const stack = String(error?.stack || '');
    const frames = (message ? stack.split(message).pop() : stack).split('\n').filter(line => /^\s*at |@/.test(line)).join('\n');
    const frame = frames.match(/([\w.-]+\.(?:js|cjs|mjs|ts|tsx)):(\d+):(\d+)/) || (error?.filename && String(error.filename + ':' + error.lineno + ':' + error.colno).match(/([\w.-]+\.js)(?:\?[^:]*)?:(\d+):(\d+)/));
    const name = /^[A-Za-z]{1,40}$/.test(error?.name || '') ? error.name : 'Error';
    const react = message.match(/Minified React error #(\d+)/);
    return (react ? 'react#' + react[1] : name) + (frame ? ':' + frame[1].slice(-60) + ':' + frame[2] + ':' + frame[3] : '');
  }

  // The type of a link and where it opened. The address itself is read here and never recorded.
  function linkFields(resource, destination) {
    const link = resource.kind === 'url' ? (/^https?:/i.test(resource.url || '') ? 'web' : 'other') : ['file', 'folder', 'chat'].includes(resource.kind) ? resource.kind : 'other';
    const ext = String(resource.path || resource.title || '').split('/').pop().match(/.\.([A-Za-z0-9]+)$/)?.[1].toLowerCase();
    const dest = link === 'folder' ? 'folder-menu' : ['system', 'editor'].includes(destination) ? 'system-app' : /browser/.test(destination || '') ? 'default-browser' : 'pane';
    return {link, ...(link === 'file' ? {ext: EXTS.has(ext) ? ext : 'other'} : {}), dest};
  }

  function create({send, surface = () => 'app', labels = null, plainLinks = false, doc = g.document, win = g}) {
    let words = new Set(), heads = [], queue = [], timer = null, day = '', seen = new Set(), done = new WeakSet();
    const errors = new Map();
    function setLabels(value) {
      words = new Set(value.words);
      heads = value.heads || [];
      scanSoon();
    }
    function flush() {
      clearTimeout(timer); timer = null;
      if (!queue.length) return;
      const events = queue; queue = [];
      try { Promise.resolve(send(events)).catch(() => {}); } catch { /* capture never breaks the app */ }
    }
    function record(type, fields = {}) {
      queue.push({ts: new Date().toISOString(), type, surface: surface(fields.element), n: 1, ...fields, element: undefined});
      if (queue.length >= 50) flush(); else if (!timer) timer = setTimeout(flush, 2000);
    }
    function known(text) {
      const value = String(text || '').replace(/\s+/g, ' ').trim().replace(/ ?\(?\d+\)?$/, '');
      if (!value) return '';
      if (words.has(value) && SAFE.test(value)) return value;
      const head = heads.find(item => value.startsWith(item));
      return head && SAFE.test(head) ? head.trim() + ' *' : '';
    }
    const knownClass = element => [...(element.classList || [])].find(name => words.has(name) && SAFE.test(name));
    function structural(element) {
      const own = knownClass(element), tag = element.tagName.toLowerCase();
      const name = own ? tag + '.' + own : known(element.getAttribute('role')) || tag;
      for (let up = element.parentElement; up && !own; up = up.parentElement) {
        const parent = knownClass(up);
        if (parent) return parent + '>' + name;
      }
      return name;
    }
    function control(element) {
      const explicit = element.getAttribute('data-usage');
      // Rendered chat or document HTML can carry any attribute, so these too must be the app's own words.
      if (known(explicit)) return known(explicit);
      if (element.tagName === 'A' && element.closest(CONTENT)) return 'content-link';
      const row = element.closest(ROW), kind = row && ROWS.find(name => row.classList.contains(name));
      // A row's visible text is a title or a name, so only its static attributes may name it.
      const candidates = [element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('data-tooltip'),
        // .labels walks the whole document, which froze a long chat for seconds when every button was asked.
        /^(SELECT|INPUT)$/.test(element.tagName) ? element.labels?.[0]?.firstChild?.textContent : '', row || element.tagName === 'SELECT' ? '' : element.textContent];
      let name = '';
      for (const candidate of candidates) if ((name = known(candidate))) break;
      name ||= structural(element);
      return (kind ? kind + ':' + name : name).slice(0, 80);
    }
    const target = node => node?.closest?.(PDF_PAGES) ? null : node?.closest?.(INTERACTIVE + ',' + ROW) || null;
    let rightMenu = false;
    const note = (element, how = 'click') => record('click', {control: control(element), how: rightMenu && element.closest('[role=menu]') ? 'right-click' : how, element});
    function link(resource, destination, how = 'click') { record('link', {...linkFields(resource, destination), how}); }
    function onClick(event) {
      const element = target(event.target);
      if (!element || element.tagName === 'SELECT') return;
      // A click the keyboard made has no pointer detail.
      note(element, event.isTrusted && event.detail === 0 ? 'shortcut' : 'click');
      if (plainLinks && element.tagName === 'A' && element.closest(CONTENT))
        link({kind: 'url', url: element.href}, element.target === '_blank' ? 'browser' : '', event.metaKey || event.ctrlKey ? 'modified-click' : 'click');
    }
    function onChange(event) { if (event.target?.tagName === 'SELECT') note(event.target); }
    function onShortcut(event) {
      if (event.repeat || !(event.metaKey || event.ctrlKey) || !KEYS.test(event.code)) return;
      const keys = [event.metaKey && 'Cmd', event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.code.replace(/^(?:Key|Digit)/, '')].filter(Boolean).join('+');
      if (EDITING.test(keys)) return;
      // Only a key the page answered is a shortcut.
      setTimeout(() => { if (event.defaultPrevented) record('click', {control: 'key:' + keys, how: 'shortcut'}); }, 0);
    }
    function onKey(event) {
      if (event.repeat || (event.key !== 'Enter' && event.key !== ' ')) return;
      const element = target(event.target);
      // Native buttons and links raise their own click for Enter and Space.
      if (element && element === event.target && !/^(BUTTON|A|SUMMARY|INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) note(element, 'shortcut');
    }
    function scan() {
      scanTimer = null;
      if (doc.hidden || !words.size) return;
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) { day = today; seen = new Set(); done = new WeakSet(); }
      for (const element of doc.querySelectorAll(INTERACTIVE)) {
        if (done.has(element) || !element.getClientRects().length) continue;
        done.add(element);
        const name = control(element), key = surface(element) + '|' + name;
        if (seen.has(key)) continue;
        seen.add(key);
        record('seen', {control: name, element});
      }
    }
    let scanTimer = null;
    function scanSoon() { scanTimer ||= setTimeout(() => { try { scan(); } catch { /* inventory is best effort */ } }, 3000); }
    function error(value, sig = signature(value)) {
      const now = Date.now(), previous = errors.get(sig);
      // A repeating error is counted and written once a minute.
      if (previous && now - previous.at < 60000) { previous.n++; return; }
      errors.set(sig, {at: now, n: 0});
      record('pane_error', {sig, n: 1 + (previous?.n || 0)});
    }
    let empty = 0;
    function checkBlank() {
      const root = doc.getElementById('root');
      if (!root || doc.hidden || !win.innerWidth || !win.innerHeight) { empty = 0; return; }
      if (root.textContent.trim() || root.querySelector('textarea,input,button,svg,img,canvas,iframe')) { empty = 0; return; }
      if (++empty === 2) record('pane_blank', {control: 'root'});
    }
    doc.addEventListener('click', onClick, true);
    doc.addEventListener('change', onChange, true);
    doc.addEventListener('keydown', onKey, true);
    win.addEventListener('keydown', onShortcut, true);
    doc.addEventListener('contextmenu', () => { rightMenu = true; }, true);
    doc.addEventListener('pointerdown', event => { if (event.button === 0 && !event.target?.closest?.('[role=menu]')) rightMenu = false; }, true);
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) flush(); else scanSoon(); });
    win.addEventListener('pagehide', flush);
    win.addEventListener('error', event => { if (event.error || event.message) error(event.error || event); });
    win.addEventListener('unhandledrejection', event => error(event.reason, 'rejection:' + signature(event.reason)));
    win.addEventListener('library-usage', event => {
      const {type, control: name, surface: place} = event.detail || {};
      // Custom commands and skills are named after her files and projects.
      if (type === 'slash') record('slash', {control: known(name) || 'custom'});
      if (type === 'view') record('view', {surface: VIEWS[place] ? place : 'other', control: VIEWS[place]?.includes(name) ? name : 'unnamed'});
    });
    if (win.MutationObserver && doc.documentElement) new win.MutationObserver(scanSoon).observe(doc.documentElement, {childList: true, subtree: true});
    if (win.PerformanceObserver?.supportedEntryTypes?.includes('longtask'))
      new win.PerformanceObserver(list => { for (const entry of list.getEntries()) if (entry.duration >= 2000) record('stall', {control: 'main-thread', ms: Math.round(entry.duration)}); }).observe({entryTypes: ['longtask']});
    const blank = setInterval(checkBlank, 10000);
    blank.unref?.();
    if (labels) setLabels(labels);
    // Sent from the page so a frozen window stops sending; hidden panes keep sending.
    const alive = () => { record('alive'); flush(); };
    alive();
    setInterval(alive, 60000).unref?.();
    return {record, link, error, flush, setLabels, control, scan, checkBlank};
  }

  g.LibraryCapture = {create, signature, linkFields};

  // The two browser clients load this file as a plain script and send to their own server.
  if (g.__LIBRARY_BOOT__ || !g.document || !g.location?.protocol.startsWith('http') || g.__LIBRARY_CAPTURE_MANUAL__) return;
  const workbench = g.location.pathname.startsWith('/workbench');
  const id = (g.sessionStorage.getItem('library.capture.window') || Math.random().toString(16).slice(2, 10));
  g.sessionStorage.setItem('library.capture.window', id);
  const build = () => g.document.querySelector('script[src*="/assets/index-"]')?.src.match(/index-([\w-]+)\.js/)?.[1] || '';
  const post = events => g.fetch('/api/ui-events', {method: 'POST', headers: {'Content-Type': 'application/json'}, keepalive: true,
    body: JSON.stringify({client: workbench ? 'workbench' : 'library', build: build(), window: id, events})});
  const surfaces = [['.sidebar,#sidebar,aside', 'sidebar'], ['.chat-composer,.conversation,#chat', 'chat'], ['.settings-page,#settings', 'settings']];
  const capture = g.LibraryCapture.instance = create({send: post, plainLinks: !workbench, surface: element => surfaces.find(([selector]) => element?.closest?.(selector))?.[1] || 'main'});
  g.fetch('/api/ui-events').then(reply => reply.ok ? reply.json() : null).then(value => { if (value) capture.setLabels(value); }).catch(() => {});
})(globalThis);
