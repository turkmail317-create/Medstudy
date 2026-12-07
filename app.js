'use strict';
/* MedStudy Hub v4 — offline HTML study library for iPad
   - Files live in IndexedDB on this device
   - Each file's progress (ticked boxes, open sections, scroll position, and anything
     the file saves itself with localStorage) is kept separately per file */

const DB_NAME = 'medstudy-hub-db', STORE = 'documents', UNSORTED = 'Unsorted';
const COLORS = [
  { id: 'red', hex: '#e5484d', name: 'Red' }, { id: 'orange', hex: '#f76b15', name: 'Orange' },
  { id: 'yellow', hex: '#e2b100', name: 'Yellow' }, { id: 'green', hex: '#30a46c', name: 'Green' },
  { id: 'blue', hex: '#3e7bfa', name: 'Blue' }, { id: 'purple', hex: '#8e4ec6', name: 'Purple' }
];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const $ = id => document.getElementById(id);
let db, docs = [], folders = loadFolders(), activeDoc = null, currentView = 'library',
  activeFolder = null, activeColor = null, theme = safeGet('msh-theme') || 'light', editingId = null,
  folderMode = 'create', frameUrl = null, colorNames = loadNames(),
  selectMode = false, selected = new Set(), lastList = [], suppressClickUntil = 0,
  fileColor = null, fileReads = 0;

/* ---------- small helpers ---------- */
function safeGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function safeSet(k, v) { try { localStorage.setItem(k, v); } catch {} }
function loadFolders() { try { return JSON.parse(safeGet('msh-categories') || '[]'); } catch { return []; } }
function saveFolders() { safeSet('msh-categories', JSON.stringify(folders)); }
function loadNames() { try { return JSON.parse(safeGet('msh-color-names') || '{}'); } catch { return {}; } }
function saveNames() { safeSet('msh-color-names', JSON.stringify(colorNames)); }
function colorName(id) { return colorNames[id] || COLORS.find(c => c.id === id)?.name || id; }
function colorHex(id) { return COLORS.find(c => c.id === id)?.hex || 'transparent'; }
function markRead(d) { d.reads = (d.reads || 0) + 1; (d.readLog || (d.readLog = [])).push(Date.now()); }
function uid() { return crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random(); }
function niceDate(t) { return t ? new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Not opened yet'; }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400); }
function titleFrom(html, name) {
  try { const d = new DOMParser().parseFromString(html, 'text/html'); return d.querySelector('title')?.textContent.trim() || prettyName(name); }
  catch { return prettyName(name); }
}
function prettyName(name) { return name.replace(/\.html?$/i, '').replace(/[-_]+/g, ' ').trim(); }
function allFolders() { return [...new Set([...folders, ...docs.map(d => d.category || UNSORTED)])].sort((a, b) => a === UNSORTED ? 1 : b === UNSORTED ? -1 : a.localeCompare(b)); }

/* ---------- IndexedDB ---------- */
function openDB() { return new Promise((resolve, reject) => { const req = indexedDB.open(DB_NAME, 1); req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' }); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); }); }
function dbPut(doc) { return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(doc); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }
function dbGetAll() { return new Promise((res, rej) => { const r = db.transaction(STORE).objectStore(STORE).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
function dbDelete(id) { return new Promise((res, rej) => { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(id); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); }

/* ---------- progress saving (debounced) ---------- */
const pending = new Map(); let saveTimer = null;
function queueSave(d) { pending.set(d.id, d); clearTimeout(saveTimer); saveTimer = setTimeout(flushSaves, 300); }
async function flushSaves() { clearTimeout(saveTimer); const list = [...pending.values()]; pending.clear(); for (const d of list) { try { await dbPut(d); } catch {} } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaves(); });
window.addEventListener('pagehide', flushSaves);

window.addEventListener('message', e => {
  const m = e.data, frame = $('documentFrame');
  if (!m || m.msh !== 1 || e.source !== frame.contentWindow) return;
  if (m.type === 'error') { if (activeDoc && activeDoc.id === m.doc) addViewerError(String(m.data).slice(0, 300)); return; }
  const d = docs.find(x => x.id === m.doc); if (!d) return;
  const p = d.progress || (d.progress = {});
  if (m.type === 'ls') p.ls = m.data;
  else if (m.type === 'scroll') p.scroll = m.data;
  else if (m.type === 'state') { p.inputs = m.data.inputs; p.details = m.data.details; p.stats = m.data.stats; }
  else return;
  p.updated = Date.now();
  queueSave(d);
});

/* This function is injected into every study file. It runs inside the sandboxed viewer,
   restores saved progress and reports changes back to the app. */
function bridge(S) {
  var DOC = S.doc, P = S.p || {}, has = Object.prototype.hasOwnProperty;
  var lsData = Object.assign({}, P.ls || {});
  var savedInputs = Object.assign({}, P.inputs || {}), inputs = Object.assign({}, savedInputs);
  var savedDetails = Object.assign({}, P.details || {}), details = Object.assign({}, savedDetails);
  var savedScroll = Object.assign({}, P.scroll || {}), scrollNow = Object.assign({}, savedScroll);
  var restoreWindow = true, userActed = false;
  function send(type, data) { try { parent.postMessage({ msh: 1, doc: DOC, type: type, data: data }, '*'); } catch (e) {} }

  /* 0. Report problems (script errors, libraries that failed to load) to the app */
  addEventListener('error', function (e) {
    var t = e.target, msg = null;
    if (t && t !== window && t.tagName) {
      var u = t.src || t.href || '';
      if ((t.tagName === 'SCRIPT' || t.tagName === 'LINK') && u && !/fonts\.(googleapis|gstatic)\.com/i.test(u)) msg = 'Could not load ' + u;
    } else {
      var ln = e.lineno; if (ln && e.filename === location.href && ln > (S.at || 0)) ln -= (S.shift || 0); /* undo the lines added by the app */
      msg = (e.message || 'Script error') + (ln ? ' (line ' + ln + ')' : '');
    }
    if (msg) send('error', msg);
  }, true);
  addEventListener('unhandledrejection', function (e) { var r = e.reason; send('error', 'Unhandled error: ' + (r && r.message ? r.message : String(r))); });

  /* 1. Give the file its own private localStorage, saved in the app */
  function makeStore(data, onChange) {
    var api = {
      getItem: function (k) { k = String(k); return has.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[String(k)] = String(v); if (onChange) onChange(); },
      removeItem: function (k) { delete data[String(k)]; if (onChange) onChange(); },
      clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; }); if (onChange) onChange(); },
      key: function (i) { var ks = Object.keys(data); return i < ks.length ? ks[i] : null; }
    };
    return new Proxy(api, {
      get: function (t, p) { if (p === 'length') return Object.keys(data).length; if (p in t) return t[p]; if (typeof p === 'symbol') return undefined; return t.getItem(p); },
      set: function (t, p, v) { t.setItem(p, v); return true; },
      deleteProperty: function (t, p) { t.removeItem(p); return true; },
      has: function (t, p) { return p in t || has.call(data, p); },
      ownKeys: function () { return Object.keys(data); },
      getOwnPropertyDescriptor: function (t, p) { return has.call(data, p) ? { value: data[p], enumerable: true, configurable: true, writable: true } : undefined; }
    });
  }
  var local = makeStore(lsData, function () { send('ls', lsData); }), session = makeStore({}, null);
  try { Object.defineProperty(window, 'localStorage', { configurable: true, get: function () { return local; } }); } catch (e) {}
  try { Object.defineProperty(window, 'sessionStorage', { configurable: true, get: function () { return session; } }); } catch (e) {}

  /* 2. Checkboxes, radio buttons and collapsible <details> sections */
  var touched = new WeakSet(), restored = new WeakSet();
  function boxes() { return Array.prototype.slice.call(document.querySelectorAll('input[type=checkbox],input[type=radio]')); }
  function dets() { return Array.prototype.slice.call(document.querySelectorAll('details')); }
  function keyOf(el, i, pre) { return el.id ? '#' + el.id : pre + i; }
  function snapshot() {
    var done = 0, total = 0;
    boxes().forEach(function (el, i) {
      var k = keyOf(el, i, 'i'), v;
      if (!restoreWindow || restored.has(el) || touched.has(el) || !has.call(savedInputs, k)) { inputs[k] = el.checked; v = el.checked; }
      else v = savedInputs[k];
      if (el.type === 'checkbox') { total++; if (v) done++; }
    });
    dets().forEach(function (el, i) { details[keyOf(el, i, 'd')] = el.open; });
    send('state', { inputs: inputs, details: details, stats: { done: done, total: total } });
  }
  function restoreInputs() {
    boxes().forEach(function (el, i) {
      var k = keyOf(el, i, 'i');
      if (touched.has(el) || restored.has(el) || !has.call(savedInputs, k)) return;
      restored.add(el);
      var want = !!savedInputs[k];
      if (el.checked !== want && !(el.type === 'radio' && !want)) { try { el.click(); } catch (e) {} if (el.checked !== want) el.checked = want; }
    });
    dets().forEach(function (el, i) { var k = keyOf(el, i, 'd'); if (has.call(savedDetails, k) && !restored.has(el)) { restored.add(el); el.open = !!savedDetails[k]; } });
  }
  document.addEventListener('change', function (e) { var t = e.target; if (t && t.matches && t.matches('input[type=checkbox],input[type=radio]')) { if (e.isTrusted) touched.add(t); snapshot(); } }, true);
  document.addEventListener('click', function () { setTimeout(snapshot, 60); }, true);
  document.addEventListener('toggle', function () { snapshot(); }, true);

  /* 3. Scroll position (the page itself and any scrolling panels inside it) */
  function pathOf(el) {
    if (!el || el === document || el === document.documentElement || el === document.body || el === document.scrollingElement) return 'w';
    var parts = [];
    while (el && el.parentElement && el !== document.body) { var i = 0, s = el; while ((s = s.previousElementSibling)) i++; parts.unshift(i); el = el.parentElement; }
    return parts.join('.');
  }
  function fromPath(p) { var el = document.body, parts = p.split('.'); for (var i = 0; i < parts.length && el; i++) el = el.children[+parts[i]]; return el; }
  function applyScroll() {
    if (userActed) return;
    Object.keys(savedScroll).forEach(function (p) {
      var y = savedScroll[p];
      if (p === 'w') window.scrollTo(0, y); else { var el = fromPath(p); if (el) el.scrollTop = y; }
    });
  }
  var scrollTimer;
  addEventListener('scroll', function (e) {
    if (!userActed) return; /* ignore our own restore jumps */
    var p = pathOf(e.target);
    scrollNow[p] = p === 'w' ? (window.scrollY || document.documentElement.scrollTop || 0) : e.target.scrollTop;
    clearTimeout(scrollTimer); scrollTimer = setTimeout(function () { send('scroll', scrollNow); }, 250);
  }, { capture: true, passive: true });
  ['touchstart', 'pointerdown', 'wheel', 'keydown'].forEach(function (t) { addEventListener(t, function () { userActed = true; }, { capture: true, passive: true }); });

  /* 4. Restore in a few passes, because some files build their content with JavaScript */
  function restoreAll() { restoreInputs(); applyScroll(); }
  document.addEventListener('DOMContentLoaded', restoreAll);
  addEventListener('load', function () {
    restoreAll(); setTimeout(restoreAll, 300); setTimeout(restoreAll, 900);
    setTimeout(function () { restoreAll(); restoreWindow = false; snapshot(); }, 1600);
  });
  addEventListener('pagehide', function () { snapshot(); if (userActed) send('scroll', scrollNow); });
}

function withBridge(html, d) {
  const src = bridge.toString(), shift = (src.match(/\n/g) || []).length;
  let at = 0;
  for (const re of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) { const m = html.match(re); if (m) { at = html.slice(0, m.index + m[0].length).split('\n').length; break; } }
  const state = JSON.stringify({ doc: d.id, p: d.progress || {}, shift, at })
    .replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16));
  const tag = '<script>(' + src + ')(' + state + ');<\/script>';
  for (const re of [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i]) {
    const m = html.match(re);
    if (m) { const at = m.index + m[0].length; return html.slice(0, at) + tag + html.slice(at); }
  }
  return tag + html;
}

/* ---------- library ---------- */
async function refresh() { await flushSaves(); docs = await dbGetAll(); for (const id of [...selected]) if (!docs.some(d => d.id === id)) selected.delete(id); render(); }

async function importFiles(fileList) {
  let added = 0, updated = 0; const touchedIds = [];
  const target = activeFolder || UNSORTED;
  for (const file of fileList) {
    if (!/\.html?$/i.test(file.name)) continue;
    const html = await file.text();
    const existing = docs.find(d => d.name === file.name);
    if (existing) { existing.html = html; existing.title = titleFrom(html, file.name); await dbPut(existing); touchedIds.push(existing.id); updated++; }
    else { const id = uid(); touchedIds.push(id); await dbPut({ id, name: file.name, title: titleFrom(html, file.name), html, category: target, added: Date.now(), lastOpened: 0, bookmarked: false, progress: {}, reads: 0, readLog: [], color: null }); added++; }
  }
  await refresh();
  const parts = [];
  if (added) parts.push(`Added ${added} file${added === 1 ? '' : 's'}${target !== UNSORTED ? ' to ' + target : ''}`);
  if (updated) parts.push(`updated ${updated} (progress kept)`);
  const msg = parts.join(', '); toast(msg ? msg[0].toUpperCase() + msg.slice(1) : 'No HTML files selected');
  for (const id of touchedIds) { const d = docs.find(x => x.id === id); if (d) await cacheExternals(d); }
}

/* Sorting. A–Z keeps numbers in order (Lecture 2 before Lecture 10).
   "Number" sorts by the first number in the title, whatever comes before it. */
function numPart(d) { const m = d.title.match(/\d.*$/) || d.name.match(/\d.*$/); return m ? m[0] : null; }
function sortList(list, sort) {
  const byTitle = (a, b) => collator.compare(a.title, b.title);
  const byNum = dir => (a, b) => {
    const x = numPart(a), y = numPart(b);
    if (x === null && y === null) return byTitle(a, b);
    if (x === null) return 1; if (y === null) return -1;
    return dir * collator.compare(x, y) || byTitle(a, b);
  };
  switch (sort) {
    case 'az': return list.sort(byTitle);
    case 'za': return list.sort((a, b) => byTitle(b, a));
    case 'num': return list.sort(byNum(1));
    case 'numdesc': return list.sort(byNum(-1));
    case 'mostread': return list.sort((a, b) => (b.reads || 0) - (a.reads || 0) || byTitle(a, b));
    case 'leastread': return list.sort((a, b) => (a.reads || 0) - (b.reads || 0) || byTitle(a, b));
    case 'newest': return list.sort((a, b) => b.added - a.added);
    default: return list.sort((a, b) => (b.lastOpened || b.added) - (a.lastOpened || a.added));
  }
}

function render() {
  const q = $('searchInput').value.toLowerCase().trim();
  let list = [...docs];
  if (currentView === 'bookmarks') list = list.filter(d => d.bookmarked);
  if (currentView === 'recent') list = list.filter(d => d.lastOpened);
  if (activeFolder) list = list.filter(d => (d.category || UNSORTED) === activeFolder);
  if (activeColor) list = list.filter(d => d.color === activeColor);
  if (q) list = list.filter(d => (d.title + ' ' + d.name + ' ' + (d.category || '') + ' ' + (d.color ? colorName(d.color) : '')).toLowerCase().includes(q));
  if (currentView === 'recent') list.sort((a, b) => b.lastOpened - a.lastOpened); else sortList(list, $('sortSelect').value);
  lastList = list;

  $('totalCount').textContent = docs.length;
  $('statFiles').textContent = docs.length;
  $('statSaved').textContent = docs.filter(d => d.bookmarked).length;
  $('statRecent').textContent = docs.filter(d => d.lastOpened).length;
  $('resultCount').textContent = `${list.length} item${list.length === 1 ? '' : 's'}`;
  $('emptyState').classList.toggle('show', list.length === 0);
  const labels = { library: ['All materials', 'Your library', 'All your learning materials, together in one place.', 'Library'], recent: ['Recently opened', 'Pick up where you left off', 'Quick access to the files you have been studying.', 'Recently opened'], bookmarks: ['Your bookmarks', 'Saved materials', 'The resources you have saved for quick access.', 'Bookmarks'] }[currentView];
  const scope = activeFolder || (activeColor ? colorName(activeColor) : null);
  $('listHeading').textContent = scope || labels[0];
  $('pageTitle').textContent = scope || labels[1];
  $('pageSubtitle').textContent = activeFolder ? 'Files in this folder. Imports go straight into it.' : activeColor ? 'Files with this colour tag.' : labels[2];
  $('viewName').textContent = scope || labels[3];
  $('folderActions').classList.toggle('show', !!activeFolder && activeFolder !== UNSORTED && !selectMode);

  const grid = $('libraryGrid'); grid.innerHTML = '';
  list.forEach(d => grid.append(makeCard(d)));
  renderFolders(); renderColors(); updateBulkBar();
}

function makeCard(d) {
  const card = document.createElement('article');
  card.className = 'file-card' + (selectMode ? ' selecting' : '') + (selected.has(d.id) ? ' selected' : '');
  if (d.color) { card.classList.add('tagged'); card.style.setProperty('--tag', colorHex(d.color)); }
  const icon = /quiz|question|usmle|test/i.test(d.title) ? 'quiz' : /pharm|katzung/i.test((d.category || '') + ' ' + d.title) ? 'pharm' : '';
  card.innerHTML = `<span class="sel-check">✓</span><div class="file-top"><div class="file-icon ${icon}">▤</div><div class="card-btns"><button class="card-menu star"></button><button class="card-menu more" title="File options">⋯</button></div></div><h3></h3><div class="file-meta"></div><div class="file-progress"></div><div class="file-bottom"><div class="chips"><span class="tag"></span><span class="color-chip"><i></i><b></b></span><span class="reads"></span></div><button class="open-link">OPEN →</button></div>`;
  card.querySelector('h3').textContent = d.title;
  card.querySelector('.file-meta').textContent = d.lastOpened ? 'Last opened ' + niceDate(d.lastOpened) : 'Added ' + niceDate(d.added);
  const st = d.progress?.stats, pr = card.querySelector('.file-progress');
  if (st && st.total) { const pct = Math.round(st.done / st.total * 100); pr.innerHTML = `<div class="bar"><i style="width:${pct}%"></i></div><small>${st.done}/${st.total} ticked</small>`; }
  else if (d.progress?.scroll && Object.keys(d.progress.scroll).length) pr.innerHTML = '<small>↺ Opens where you stopped</small>';
  card.querySelector('.tag').textContent = d.category || UNSORTED;
  if (d.color) card.querySelector('.color-chip b').textContent = colorName(d.color);
  const r = d.reads || 0, rd = card.querySelector('.reads');
  if (r) { rd.textContent = `✓ Read ${r}×`; rd.classList.add(r >= 3 ? 'r3' : 'r' + r); }
  const star = card.querySelector('.star'); star.textContent = d.bookmarked ? '★' : '☆'; star.title = d.bookmarked ? 'Remove bookmark' : 'Bookmark';
  star.onclick = async e => { e.stopPropagation(); d.bookmarked = !d.bookmarked; await dbPut(d); render(); };
  card.querySelector('.more').onclick = e => { e.stopPropagation(); showFileModal(d.id); };
  card.onclick = () => {
    if (Date.now() < suppressClickUntil) return;
    if (selectMode) toggleSelect(d.id); else openDoc(d.id);
  };
  /* long-press a card to start selecting */
  let timer = null, start = null;
  card.addEventListener('pointerdown', e => {
    if (selectMode || e.target.closest('button')) return;
    start = [e.clientX, e.clientY]; clearTimeout(timer);
    timer = setTimeout(() => { suppressClickUntil = Date.now() + 10000; if (navigator.vibrate) navigator.vibrate(15); enterSelect(d.id); }, 550);
  });
  card.addEventListener('pointermove', e => { if (start && Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 10) clearTimeout(timer); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => card.addEventListener(t, () => clearTimeout(timer)));
  card.addEventListener('contextmenu', e => e.preventDefault());
  return card;
}

function renderFolders() {
  const nav = $('categoryNav'); nav.innerHTML = '';
  allFolders().forEach(c => {
    const b = document.createElement('button'); b.className = 'nav-item' + (activeFolder === c ? ' active' : '');
    b.innerHTML = '<span>▭</span>'; const t = document.createElement('span'); t.className = 'folder-name'; t.textContent = c; b.append(t);
    const n = document.createElement('b'); n.textContent = docs.filter(d => (d.category || UNSORTED) === c).length; b.append(n);
    b.onclick = () => { activeFolder = c; activeColor = null; currentView = 'library'; clearViewButtons(); render(); $('sidebar').classList.remove('open'); };
    nav.append(b);
  });
}

function renderColors() {
  const nav = $('colorNav'); nav.innerHTML = '';
  const used = COLORS.filter(c => docs.some(d => d.color === c.id));
  $('colorHint').style.display = used.length ? 'none' : 'block';
  used.forEach(c => {
    const b = document.createElement('button'); b.className = 'nav-item' + (activeColor === c.id ? ' active' : '');
    b.style.setProperty('--tag', c.hex);
    b.innerHTML = '<span class="dot-wrap"><i class="color-dot"></i></span>';
    const t = document.createElement('span'); t.className = 'folder-name'; t.textContent = colorName(c.id); b.append(t);
    const n = document.createElement('b'); n.textContent = docs.filter(d => d.color === c.id).length; b.append(n);
    b.onclick = () => { activeColor = c.id; activeFolder = null; currentView = 'library'; clearViewButtons(); render(); $('sidebar').classList.remove('open'); };
    nav.append(b);
  });
}
/* the tap that ends a long-press should not also toggle the card */
document.addEventListener('pointerup', () => { if (suppressClickUntil > Date.now() + 1000) suppressClickUntil = Date.now() + 150; }, true);
function clearViewButtons() { document.querySelectorAll('[data-view]').forEach(x => x.classList.remove('active')); }

/* ---------- selecting several files ---------- */
function enterSelect(firstId) { selectMode = true; selected.clear(); if (firstId) selected.add(firstId); document.body.classList.add('selecting'); render(); }
function exitSelect() { selectMode = false; selected.clear(); document.body.classList.remove('selecting'); render(); }
function toggleSelect(id) { selected.has(id) ? selected.delete(id) : selected.add(id); render(); }
function selectedDocs() { return docs.filter(d => selected.has(d.id)); }
function updateBulkBar() {
  $('bulkBar').classList.toggle('show', selectMode);
  $('selectBtn').textContent = selectMode ? 'Cancel' : '☑ Select';
  const n = selected.size;
  $('selCount').textContent = `${n} selected`;
  const allOn = lastList.length > 0 && lastList.every(d => selected.has(d.id));
  $('selAllBtn').textContent = allOn ? 'Deselect all' : 'Select all';
  ['bulkMove', 'bulkColor', 'bulkRead', 'bulkBookmark', 'bulkDelete'].forEach(id => $(id).disabled = n === 0);
}
async function bulkApply(fn, msg, keepSelection) {
  const list = selectedDocs(); if (!list.length) return;
  for (const d of list) { fn(d); await dbPut(d); }
  if (!keepSelection) { selectMode = false; selected.clear(); document.body.classList.remove('selecting'); }
  await refresh(); toast(msg(list.length));
}
function showMoveModal() {
  const sel = $('moveFolder'); sel.innerHTML = '';
  [...new Set([UNSORTED, ...allFolders()])].forEach(f => { const o = document.createElement('option'); o.value = o.textContent = f; sel.append(o); });
  const o = document.createElement('option'); o.value = '__new__'; o.textContent = '＋ New folder…'; sel.append(o);
  sel.value = activeFolder && activeFolder !== UNSORTED ? activeFolder : UNSORTED;
  $('moveNewName').value = ''; $('moveNewWrap').style.display = 'none';
  $('moveTitle').textContent = `Move ${selected.size} file${selected.size === 1 ? '' : 's'}`;
  $('moveBackdrop').classList.add('show');
}
async function doMove() {
  let target = $('moveFolder').value;
  if (target === '__new__') {
    target = $('moveNewName').value.trim(); if (!target) return toast('Enter a folder name');
    if (!folders.includes(target)) { folders.push(target); saveFolders(); }
  }
  $('moveBackdrop').classList.remove('show');
  await bulkApply(d => { d.category = target; }, n => `Moved ${n} file${n === 1 ? '' : 's'} to ${target}`);
}
function showColorModal() {
  const box = $('colorChoices'); box.innerHTML = '';
  [...COLORS, { id: null, hex: 'transparent' }].forEach(c => {
    const b = document.createElement('button'); b.className = 'swatch-row' + (c.id ? '' : ' none'); b.style.setProperty('--sw', c.hex);
    b.innerHTML = '<i></i>'; const t = document.createElement('span'); t.textContent = c.id ? colorName(c.id) : 'Remove colour'; b.append(t);
    b.onclick = async () => { $('colorBackdrop').classList.remove('show'); await bulkApply(d => { d.color = c.id; }, n => c.id ? `Tagged ${n} as ${colorName(c.id)}` : `Removed colour from ${n}`, true); };
    box.append(b);
  });
  $('colorTitle').textContent = `Colour for ${selected.size} file${selected.size === 1 ? '' : 's'}`;
  $('colorBackdrop').classList.add('show');
}
async function bulkDelete() {
  const n = selected.size; if (!n) return;
  if (!confirm(`Delete ${n} file${n === 1 ? '' : 's'} from the library? Their progress is deleted too.`)) return;
  for (const id of selected) await dbDelete(id);
  selectMode = false; selected.clear(); document.body.classList.remove('selecting');
  await refresh(); toast(`Deleted ${n} file${n === 1 ? '' : 's'}`);
}

/* ---------- viewer ---------- */
async function openDoc(id) {
  const d = docs.find(x => x.id === id); if (!d) return;
  activeDoc = d; d.lastOpened = Date.now(); await dbPut(d);
  $('viewerTitle').textContent = d.title; $('viewerBookmark').textContent = d.bookmarked ? '★' : '☆'; updateReadBtn();
  viewerErrors = []; $('viewerWarn').classList.remove('show');
  if (frameUrl) URL.revokeObjectURL(frameUrl);
  frameUrl = URL.createObjectURL(new Blob([withBridge(d.html, d)], { type: 'text/html;charset=utf-8' }));
  $('documentFrame').src = frameUrl;
  $('viewer').classList.add('show');
  cacheExternals(d);
}

/* ---------- problems reported by the open file ---------- */
let viewerErrors = [];
function addViewerError(msg) {
  if (viewerErrors.length >= 20 || viewerErrors.includes(msg)) return;
  viewerErrors.push(msg);
  const b = $('viewerWarn'); b.textContent = '⚠ ' + viewerErrors.length; b.classList.add('show');
}
function showErrors() {
  const box = $('errList'); box.innerHTML = '';
  viewerErrors.forEach(m => { const li = document.createElement('li'); li.textContent = m; box.append(li); });
  $('errBackdrop').classList.add('show');
}

/* ---------- offline copies of online libraries ----------
   Some study files load small libraries (icons, charts, maths) from the internet.
   When online, the app downloads them once and stores them inside the file,
   so the file keeps working offline. */
const EXT_SCRIPT = /<script\b([^>]*?)\ssrc\s*=\s*(["']?)(https?:\/\/[^"'\s>]+)\2([^>]*)>\s*<\/script\s*>/gi;
const EXT_LINK = /<link\b[^>]*>/gi;
function externalRefs(html) {
  const refs = [];
  html.replace(EXT_SCRIPT, (m, a1, q, url, a2) => {
    if (!/\btype\s*=\s*["']?(module|text\/babel)/i.test(a1 + ' ' + a2)) refs.push({ m, url, kind: 'js' });
    return m;
  });
  html.replace(EXT_LINK, m => {
    if (!/\brel\s*=\s*["']?stylesheet/i.test(m)) return m;
    const h = m.match(/\bhref\s*=\s*(["']?)(https?:\/\/[^"'\s>]+)\1/i);
    if (h && !/fonts\.googleapis\.com/i.test(h[2])) refs.push({ m, url: h[2], kind: 'css' });
    return m;
  });
  return refs;
}
async function fetchText(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', signal: ctl.signal });
    if (!r.ok) return null;
    const txt = await r.text(); return txt.length > 6e6 ? null : txt;
  } catch { return null; } finally { clearTimeout(t); }
}
function absolutizeCss(css, base) {
  const abs = u => { try { return new URL(u.trim(), base).href; } catch { return u; } };
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => /^\s*(data:|https?:|\/\/|#)/i.test(u) ? m : `url(${q}${abs(u)}${q})`)
    .replace(/@import\s+(['"])([^'"]+)\1/g, (m, q, u) => /^(https?:|\/\/)/i.test(u) ? m : `@import ${q}${abs(u)}${q}`);
}
const caching = new Set();
async function cacheExternals(d) {
  if (!navigator.onLine || caching.has(d.id)) return 0;
  const refs = externalRefs(d.html); if (!refs.length) return 0;
  caching.add(d.id);
  try {
    let html = d.html, done = 0;
    for (const r of refs) {
      const txt = await fetchText(r.url); if (txt == null) continue;
      const rep = r.kind === 'js'
        ? `<script data-offline-copy="${r.url}">${txt.replace(/<\/script/gi, '<\\/script')}</script>`
        : `<style data-offline-copy="${r.url}">${absolutizeCss(txt, r.url).replace(/<\/style/gi, '<\\/style')}</style>`;
      const i = html.indexOf(r.m); if (i < 0) continue;
      html = html.slice(0, i) + rep + html.slice(i + r.m.length); done++;
    }
    if (done) { const cur = docs.find(x => x.id === d.id) || d; cur.html = html; await dbPut(cur); }
    return done;
  } finally { caching.delete(d.id); }
}
function updateReadBtn() {
  const r = activeDoc?.reads || 0, b = $('viewerRead');
  b.textContent = r ? `✓ Read · ${r}×` : '✓ Mark as read'; b.classList.toggle('done', r > 0);
}
async function closeViewer() {
  $('documentFrame').src = 'about:blank';
  $('viewer').classList.remove('show'); activeDoc = null;
  setTimeout(async () => { await flushSaves(); render(); }, 150);
}

/* ---------- folders ---------- */
function showFolderModal(mode) {
  folderMode = mode;
  $('modalTitle').textContent = mode === 'rename' ? 'Rename folder' : 'New folder';
  $('modalDescription').textContent = mode === 'rename' ? 'Files inside keep their progress.' : 'Create a folder to organize your study files.';
  $('modalSave').textContent = mode === 'rename' ? 'Rename' : 'Create folder';
  $('categoryName').value = mode === 'rename' ? activeFolder : '';
  $('modalBackdrop').classList.add('show'); $('categoryName').focus();
}
async function saveFolder() {
  const name = $('categoryName').value.trim();
  if (!name) return toast('Enter a folder name');
  if (folderMode === 'rename') {
    const old = activeFolder;
    if (name !== old) {
      if (allFolders().includes(name)) return toast('A folder with that name already exists');
      folders = folders.filter(f => f !== old); folders.push(name); saveFolders();
      for (const d of docs.filter(d => d.category === old)) { d.category = name; await dbPut(d); }
      activeFolder = name;
    }
    toast('Folder renamed');
  } else {
    if (!folders.includes(name)) { folders.push(name); saveFolders(); }
    activeFolder = name; activeColor = null; currentView = 'library'; clearViewButtons();
    toast('Folder created — imports now go here');
  }
  $('modalBackdrop').classList.remove('show'); refresh();
}
async function deleteFolder() {
  const name = activeFolder; if (!name || name === UNSORTED) return;
  const inside = docs.filter(d => d.category === name);
  if (!confirm(`Delete the folder "${name}"? ${inside.length ? `Its ${inside.length} file${inside.length === 1 ? '' : 's'} will move to Unsorted (not deleted).` : ''}`)) return;
  for (const d of inside) { d.category = UNSORTED; await dbPut(d); }
  folders = folders.filter(f => f !== name); saveFolders();
  activeFolder = null; setView('library'); await refresh(); toast('Folder deleted');
}

/* ---------- colour tag names ---------- */
function showNamesModal() {
  const box = $('nameRows'); box.innerHTML = '';
  COLORS.forEach(c => {
    const row = document.createElement('label'); row.className = 'name-row'; row.style.setProperty('--sw', c.hex);
    row.innerHTML = '<i></i>'; const inp = document.createElement('input'); inp.maxLength = 30; inp.placeholder = c.name; inp.value = colorNames[c.id] || ''; inp.dataset.id = c.id; row.append(inp); box.append(row);
  });
  $('namesBackdrop').classList.add('show');
}
function saveNamesFromModal() {
  document.querySelectorAll('#nameRows input').forEach(i => { const v = i.value.trim(); if (v) colorNames[i.dataset.id] = v; else delete colorNames[i.dataset.id]; });
  saveNames(); $('namesBackdrop').classList.remove('show'); render(); toast('Colour names saved');
}

/* ---------- file options ---------- */
function buildSwatches() {
  const box = $('fileSwatches'); box.innerHTML = '';
  [{ id: null, hex: 'transparent' }, ...COLORS].forEach(c => {
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'swatch' + (c.id ? '' : ' none') + (fileColor === c.id ? ' on' : '');
    b.style.setProperty('--sw', c.hex); b.title = c.id ? colorName(c.id) : 'No colour'; if (!c.id) b.textContent = '⊘';
    b.onclick = () => { fileColor = c.id; buildSwatches(); };
    box.append(b);
  });
  $('fileColorName').textContent = fileColor ? colorName(fileColor) : 'No colour';
}
function updateStepper(d) {
  $('readCount').textContent = fileReads;
  const last = d.readLog?.length ? d.readLog[d.readLog.length - 1] : 0;
  $('readLast').textContent = fileReads && last ? 'Last marked ' + niceDate(last) : '';
}
function showFileModal(id) {
  const d = docs.find(x => x.id === id); if (!d) return; editingId = id;
  $('fileTitle').value = d.title;
  const sel = $('fileFolder'); sel.innerHTML = '';
  [...new Set([UNSORTED, ...allFolders()])].forEach(f => { const o = document.createElement('option'); o.value = o.textContent = f; sel.append(o); });
  sel.value = d.category || UNSORTED;
  $('fileName').textContent = d.name;
  fileColor = d.color || null; fileReads = d.reads || 0;
  buildSwatches(); updateStepper(d);
  $('fileBackdrop').classList.add('show');
}
async function saveFile() {
  const d = docs.find(x => x.id === editingId); if (!d) return;
  d.title = $('fileTitle').value.trim() || prettyName(d.name);
  d.category = $('fileFolder').value || UNSORTED;
  d.color = fileColor;
  const old = d.reads || 0;
  if (fileReads > old) for (let i = old; i < fileReads; i++) markRead(d);
  else if (fileReads < old) { d.reads = fileReads; d.readLog = (d.readLog || []).slice(0, fileReads); }
  await dbPut(d); $('fileBackdrop').classList.remove('show'); await refresh(); toast('Saved');
}
async function resetProgress() {
  const d = docs.find(x => x.id === editingId); if (!d) return;
  if (!confirm('Reset saved progress for this file? Ticks and reading position are cleared (times read is kept).')) return;
  d.progress = {}; await dbPut(d); $('fileBackdrop').classList.remove('show'); await refresh(); toast('Progress reset');
}
async function deleteFile() {
  const d = docs.find(x => x.id === editingId); if (!d) return;
  if (!confirm(`Delete "${d.title}" from the library? This also deletes its progress.`)) return;
  await dbDelete(d.id); $('fileBackdrop').classList.remove('show'); await refresh(); toast('File deleted');
}

function setView(view) {
  currentView = view; activeFolder = null; activeColor = null;
  document.querySelectorAll('[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  render(); $('sidebar').classList.remove('open');
}

/* ---------- wiring ---------- */
const closeModal = id => () => $(id).classList.remove('show');
$('importBtn').onclick = $('emptyImportBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = e => { const files = [...e.target.files]; e.target.value = ''; importFiles(files); };
$('searchInput').oninput = render;
$('sortSelect').value = safeGet('msh-sort') || 'recent';
if (!$('sortSelect').value) $('sortSelect').value = 'recent';
$('sortSelect').onchange = () => { safeSet('msh-sort', $('sortSelect').value); render(); };
$('newCategoryBtn').onclick = () => showFolderModal('create');
$('renameFolderBtn').onclick = () => showFolderModal('rename');
$('deleteFolderBtn').onclick = deleteFolder;
$('modalClose').onclick = $('modalCancel').onclick = closeModal('modalBackdrop');
$('modalSave').onclick = saveFolder;
$('categoryName').onkeydown = e => { if (e.key === 'Enter') saveFolder(); };
$('fileClose').onclick = $('fileCancel').onclick = closeModal('fileBackdrop');
$('fileSave').onclick = saveFile; $('fileReset').onclick = resetProgress; $('fileDelete').onclick = deleteFile;
$('readMinus').onclick = () => { fileReads = Math.max(0, fileReads - 1); updateStepper(docs.find(x => x.id === editingId) || {}); };
$('readPlus').onclick = () => { fileReads++; updateStepper(docs.find(x => x.id === editingId) || {}); };
$('selectBtn').onclick = () => selectMode ? exitSelect() : enterSelect();
$('selDone').onclick = exitSelect;
$('selAllBtn').onclick = () => { const allOn = lastList.length && lastList.every(d => selected.has(d.id)); lastList.forEach(d => allOn ? selected.delete(d.id) : selected.add(d.id)); render(); };
$('bulkMove').onclick = showMoveModal;
$('bulkColor').onclick = showColorModal;
$('bulkRead').onclick = () => bulkApply(markRead, n => `Marked ${n} file${n === 1 ? '' : 's'} as read +1`, true);
$('bulkBookmark').onclick = () => { const all = selectedDocs().every(d => d.bookmarked); bulkApply(d => { d.bookmarked = !all; }, n => `${all ? 'Removed bookmark from' : 'Bookmarked'} ${n} file${n === 1 ? '' : 's'}`, true); };
$('bulkDelete').onclick = bulkDelete;
$('moveFolder').onchange = () => { $('moveNewWrap').style.display = $('moveFolder').value === '__new__' ? 'block' : 'none'; if ($('moveFolder').value === '__new__') $('moveNewName').focus(); };
$('moveSave').onclick = doMove; $('moveClose').onclick = $('moveCancel').onclick = closeModal('moveBackdrop');
$('colorClose').onclick = closeModal('colorBackdrop');
$('editColorsBtn').onclick = showNamesModal;
$('namesSave').onclick = saveNamesFromModal; $('namesClose').onclick = $('namesCancel').onclick = closeModal('namesBackdrop');
document.addEventListener('keydown', e => { if (e.key === 'Escape' && selectMode && !document.querySelector('.modal-backdrop.show')) exitSelect(); });
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => setView(b.dataset.view));
$('backBtn').onclick = $('viewerClose').onclick = closeViewer;
$('viewerBookmark').onclick = async () => { if (!activeDoc) return; activeDoc.bookmarked = !activeDoc.bookmarked; await dbPut(activeDoc); $('viewerBookmark').textContent = activeDoc.bookmarked ? '★' : '☆'; };
$('viewerRead').onclick = async () => { if (!activeDoc) return; markRead(activeDoc); await dbPut(activeDoc); updateReadBtn(); toast(`Marked as read — ${activeDoc.reads}× so far`); };
$('menuBtn').onclick = () => $('sidebar').classList.toggle('open');
$('viewerWarn').onclick = showErrors;
$('errClose').onclick = $('errOk').onclick = closeModal('errBackdrop');
$('errCopy').onclick = async () => { try { await navigator.clipboard.writeText((activeDoc ? activeDoc.name + '\n' : '') + viewerErrors.join('\n')); toast('Copied'); } catch { toast('Could not copy'); } };
function applyTheme() { document.body.classList.toggle('dark', theme === 'dark'); safeSet('msh-theme', theme); }
$('themeBtn').onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; applyTheme(); }; applyTheme();

$('backupBtn').onclick = async () => {
  await flushSaves();
  const data = await dbGetAll();
  const blob = new Blob([JSON.stringify({ app: 'MedStudy Hub', version: 3, exported: new Date().toISOString(), folders, colorNames, documents: data })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `medstudy-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000); toast('Backup exported — save it to Files');
};
$('restoreBtn').onclick = () => $('backupInput').click();
$('backupInput').onchange = async e => {
  try {
    const data = JSON.parse(await e.target.files[0].text());
    if (!Array.isArray(data.documents)) throw Error();
    for (const d of data.documents) await dbPut(d);
    if (Array.isArray(data.folders)) { folders = [...new Set([...folders, ...data.folders])]; saveFolders(); }
    if (data.colorNames && typeof data.colorNames === 'object') { colorNames = { ...data.colorNames, ...colorNames }; saveNames(); }
    await refresh(); toast(`Restored ${data.documents.length} files`);
  } catch { toast('That backup file could not be read'); }
  e.target.value = '';
};

(async () => {
  try { db = await openDB(); await refresh(); } catch { toast('Storage unavailable in this browser'); }
  try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch {}
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    const hadController = !!navigator.serviceWorker.controller, started = Date.now();
    /* when a new version arrives right after launch, switch to it straight away */
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (Date.now() - started < 15000 && !activeDoc && !selectMode) { flushSaves().then(() => location.reload()); }
      else toast('App updated — it will refresh next time you open it');
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
})();
