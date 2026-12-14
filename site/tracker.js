// Ordinance tracker. Reads pieces.json from this site, then follows each piece on the public chain:
// output N of the split transaction pays for piece N, the transaction that spends it is the piece's
// commit, and the transaction that spends output 0 of the commit is its reveal. A piece counts as
// landed once a block holds its reveal. Nothing here writes HTML from data: every value goes in as text.
'use strict';
(() => {
  const TICK_MS = 30000;      // ask for the newest block this often
  const PIECES_MS = 60000;    // look for a newer pieces.json this often
  const FINAL_DEPTH = 3;      // a block this deep is not asked about again
  const PARALLEL = 4;         // explorer requests in flight at once
  const TIMEOUT_MS = 12000;
  const SOURCES = [
    { name: 'mempool.space', api: 'https://mempool.space/api' },
    { name: 'blockstream.info', api: 'https://blockstream.info/api' },
  ];
  const TX = 'https://mempool.space/tx/', BLOCK = 'https://mempool.space/block/', ORD = 'https://ordinals.com';
  const WORDS = { none: 'not sent', wait: 'sent, waiting for a block', done: 'in a block' };
  // Another page can draw the same state its own way: it sets this before the script runs, and this
  // script then touches none of the tracker page's own elements. The frame X shows in a post does.
  const VIEW = window.ORDINANCE_VIEW || null;

  const $ = (id) => document.getElementById(id);
  const num = (n) => Number(n).toLocaleString('en-US');
  const hex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
  const whole = (n) => Number.isInteger(n) && n >= 0;
  const okBlock = (b) => !!b && whole(b.h) && b.h > 0 && (b.hash == null || hex64(b.hash)) && (b.t == null || whole(b.t));
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const link = (href, text, cls) => { const a = el('a', cls, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  const when = (t) => new Date(t * 1000).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';

  // S.pieces holds one record per piece: what pieces.json says, plus what this visit learned from the chain.
  const S = { data: null, pieces: [], split: { txid: null, block: null, at: null }, tip: null, checked: 0, err: null, src: 0, sel: null, ui: new Map(),
    groups: [], busy: false, live: false, ticks: 0, shown: null };
  const state = (p) => (p.block ? 'done' : (p.commit || p.reveal ? 'wait' : 'none'));
  const settled = (p) => !!p.block && (p.fixed || (S.tip != null && S.tip - p.block.h + 1 >= FINAL_DEPTH));
  const inscription = (p) => p.id || (p.reveal ? p.reveal + 'i0' : null);

  // ---- the explorers ---------------------------------------------------------------------------------
  // Ask the source that answered last, then the other. 404 is an answer: the explorer has not seen it.
  async function ask(path, text) {
    let fault;
    for (let k = 0; k < SOURCES.length; k++) {
      const at = (S.src + k) % SOURCES.length, ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      try {
        const r = await fetch(SOURCES[at].api + path, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal });
        if (r.status === 404) { S.src = at; return null; }
        if (!r.ok) throw new Error(SOURCES[at].name + ' answered ' + r.status);
        const v = text ? await r.text() : await r.json();
        S.src = at;
        return v;
      } catch (e) { fault = e; } finally { clearTimeout(timer); }
    }
    throw fault;
  }

  async function pool(items, width, job) {
    let i = 0, fault = null;
    const run = async () => { while (i < items.length && !fault) { const it = items[i++]; try { await job(it); } catch (e) { fault = e; } } };
    await Promise.all(Array.from({ length: Math.min(width, items.length) }, run));
    if (fault) throw fault;
  }

  const blockOf = (s) => (s && s.confirmed === true && whole(s.block_height) && s.block_height > 0
    ? { h: s.block_height, hash: hex64(s.block_hash) ? s.block_hash : null, t: whole(s.block_time) ? s.block_time : null } : null);

  async function follow() {
    const sp = S.split, tip = S.tip;
    if (!sp.txid) return;
    const jobs = [];
    // once any piece has a commit the split is spent, and whether a block holds it changes nothing on the page
    if (!sp.block && sp.at !== tip && S.pieces.every((p) => !p.commit)) jobs.push(ask('/tx/' + sp.txid + '/status').then((s) => { sp.block = blockOf(s); sp.at = tip; }));
    if (S.pieces.some((p) => !p.commit && p.vout != null)) jobs.push(ask('/tx/' + sp.txid + '/outspends').then((outs) => {
      if (!Array.isArray(outs)) return;
      for (const p of S.pieces) {
        const o = p.commit || p.vout == null ? null : outs[p.vout];
        if (o && o.spent === true && hex64(o.txid)) p.commit = o.txid;
      }
    }));
    await Promise.all(jobs);
    const todo = S.pieces.filter((p) => p.commit && !settled(p) && p.at !== tip);
    await pool(todo, PARALLEL, async (p) => {
      const outs = await ask('/tx/' + p.commit + '/outspends');
      p.at = tip;
      const o = Array.isArray(outs) ? outs[0] : null;
      if (!o || o.spent !== true || !hex64(o.txid) || (p.recorded && o.txid !== p.reveal)) { if (!p.fixed) p.block = null; return; }
      p.reveal = o.txid;
      if (!p.fixed) p.block = blockOf(o.status);
    });
    remember();
  }

  // What is deep enough to be final stays in this browser, so a reload does not ask again.
  const storeKey = () => 'ordinance:' + S.split.txid;
  function remember() {
    if (!S.split.txid) return;
    const keep = {};
    for (const p of S.pieces) if (settled(p) && p.vout != null && p.commit && p.reveal) keep[p.vout] = { c: p.commit, r: p.reveal, b: p.block };
    try { localStorage.setItem(storeKey(), JSON.stringify(keep)); } catch (e) { /* no storage: ask again next time */ }
  }
  function recall() {
    if (!S.split.txid) return;
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(storeKey()) || 'null'); } catch (e) { kept = null; }
    if (!kept || typeof kept !== 'object') return;
    for (const p of S.pieces) {
      const k = p.vout == null ? null : kept[p.vout];
      if (!k || p.block || !hex64(k.c) || !hex64(k.r) || !okBlock(k.b)) continue;
      if ((p.commit && p.commit !== k.c) || (p.reveal && p.reveal !== k.r)) continue;
      p.commit = k.c; p.reveal = k.r; p.block = { h: k.b.h, hash: k.b.hash || null, t: k.b.t == null ? null : k.b.t }; p.fixed = true;
    }
  }

  // ---- pieces.json -----------------------------------------------------------------------------------
  function adopt(data) {
    if (!data || !Array.isArray(data.pieces) || !data.pieces.length) throw new Error('pieces.json lists no pieces');
    const txid = data.split && hex64(data.split.txid) ? data.split.txid : null;
    const same = txid && txid === S.split.txid, old = new Map(S.pieces.map((p) => [p.key, p]));
    const pieces = data.pieces.map((d, i) => {
      let o = same ? old.get(d.key) : null;
      if (o && hex64(d.reveal) && o.reveal && o.reveal !== d.reveal) o = null;
      const fixed = okBlock(d.block);
      return { key: String(d.key), label: String(d.label), group: String(d.group), part: d.part | 0, parts: d.parts | 0, bytes: whole(d.bytes) ? d.bytes : 0,
        note: d.note ? String(d.note) : '', n: i + 1, vout: whole(d.vout) ? d.vout : null, id: typeof d.id === 'string' && /^[0-9a-f]{64}i\d+$/.test(d.id) ? d.id : null,
        recorded: hex64(d.reveal), commit: hex64(d.commit) ? d.commit : (o ? o.commit : null), reveal: hex64(d.reveal) ? d.reveal : (o ? o.reveal : null),
        block: fixed ? { h: d.block.h, hash: d.block.hash || null, t: d.block.t == null ? null : d.block.t } : (o ? o.block : null),
        fixed: fixed || (o ? o.fixed : false), at: o ? o.at : null };
    });
    const groups = (Array.isArray(data.groups) ? data.groups : []).map((g) => ({ id: String(g.id), title: String(g.title), about: String(g.about || '') }));
    const known = new Set(groups.map((g) => g.id));
    if (pieces.some((p) => !known.has(p.group))) { groups.push({ id: '', title: 'Other', about: '' }); for (const p of pieces) if (!known.has(p.group)) p.group = ''; }
    const reshaped = pieces.length !== S.pieces.length || pieces.some((p, i) => p.key !== S.pieces[i].key);
    S.split = { txid, block: data.split && okBlock(data.split.block) ? data.split.block : (same ? S.split.block : null), at: same ? S.split.at : null };
    S.data = data; S.pieces = pieces; S.groups = groups;
    recall();
    if (reshaped) { if (!VIEW) build(); S.shown = null; }
  }

  async function loadPieces() {
    const r = await fetch('/pieces.json', { cache: 'no-store' });
    if (!r.ok) throw new Error('pieces.json answered ' + r.status);
    const data = await r.json();
    if (!S.data || data.generated !== S.data.generated) adopt(data);
  }

  // ---- the page --------------------------------------------------------------------------------------
  function build() {
    const groups = $('groups'), rows = $('rows');
    groups.replaceChildren(); rows.replaceChildren(); S.ui = new Map();
    for (const g of S.groups) {
      const mine = S.pieces.filter((p) => p.group === g.id);
      if (!mine.length) continue;
      const box = el('div', 'group'), head = el('div', 'ghead'), list = el('ul', 'cells');
      g.count = el('span', 'gcount'); g.mine = mine;
      head.append(el('span', 'gtitle', g.title), g.count, el('span', 'gabout', g.about));
      for (const p of mine) {
        const li = el('li'), b = el('button', 'cell');
        b.type = 'button';
        b.addEventListener('click', () => select(p.key));
        b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') hint(p, b); });
        b.addEventListener('pointerleave', unhint);
        b.addEventListener('focus', () => { if (b.matches(':focus-visible')) hint(p, b); });
        b.addEventListener('blur', unhint);
        li.append(b); list.append(li);
        S.ui.set(p.key, { cell: b, sig: null });
      }
      box.append(head, list); groups.append(box);
    }
    for (const p of S.pieces) {
      const tr = el('tr'), name = el('td', 'piece'), st = el('td', 'state');
      name.append(el('span', 'pname', p.label));
      if (p.parts > 1) name.append(el('span', 'ppart', ' part ' + p.part + ' of ' + p.parts));
      if (p.note) name.append(el('span', 'ppart', ' ' + p.note));
      tr.append(el('td', 'num n', String(p.n)), name, el('td', 'num', num(p.bytes)), st);
      tr.setAttribute('role', 'row');                  // a narrow screen lays the row out as a grid; the roles keep it a table
      for (const td of tr.children) td.setAttribute('role', 'cell');
      rows.append(tr);
      const ui = S.ui.get(p.key);
      if (ui) { ui.row = tr; ui.state = st; }
    }
  }

  const title = (p) => p.label + (p.parts > 1 ? ', part ' + p.part + ' of ' + p.parts : '');
  const where = (p) => (p.block ? 'in block ' + num(p.block.h) + (p.block.t ? ', ' + when(p.block.t) : '') : WORDS[state(p)]);
  function links(p) {
    const out = [];
    if (p.block && inscription(p)) out.push(link(ORD + '/inscription/' + inscription(p), 'inscription'));
    if (p.reveal) out.push(link(TX + p.reveal, 'reveal'));
    if (p.commit) out.push(link(TX + p.commit, 'commit'));
    return out;
  }

  function paint(p) {
    const ui = S.ui.get(p.key);
    if (!ui) return;
    const st = state(p), sig = [st, p.block ? p.block.h : '', p.commit || '', p.reveal || ''].join('|');
    ui.cell.classList.toggle('sel', S.sel === p.key);
    if (ui.row) ui.row.classList.toggle('sel', S.sel === p.key);
    if (sig === ui.sig) return;
    const landed = S.live && st === 'done' && ui.sig !== null && !ui.sig.startsWith('done');
    ui.sig = sig;
    ui.cell.classList.remove('s-none', 's-wait', 's-done');
    ui.cell.classList.add('s-' + st);
    ui.cell.setAttribute('aria-label', title(p) + ', ' + num(p.bytes) + ' bytes, ' + where(p));
    if (landed) { ui.cell.classList.remove('pop'); void ui.cell.offsetWidth; ui.cell.classList.add('pop'); }
    if (ui.state) {
      const words = el('span', 'stext');
      if (p.block && p.block.hash) words.append(link(BLOCK + p.block.hash, 'block ' + num(p.block.h))); else words.textContent = p.block ? 'block ' + num(p.block.h) : WORDS[st];
      const more = el('span', 'slinks');
      more.append(...links(p));
      ui.state.replaceChildren(el('span', 'key s-' + st), words, more);
    }
  }

  function detail() {
    const box = $('detail'), p = S.pieces.find((x) => x.key === S.sel);
    const sig = p ? [p.key, state(p), p.block ? p.block.h : '', p.commit || '', p.reveal || ''].join('|') : '';
    if (sig === S.shown) return;
    S.shown = sig;
    if (!p) { box.replaceChildren('Pick a box to see what it holds and where it sits on the chain.'); return; }
    const top = el('div'), mid = el('div', 'dstate'), more = el('div', 'dlinks');
    top.append(el('span', 'dname', title(p)), ' · ' + num(p.bytes) + ' bytes' + (p.note ? ' · ' + p.note : '') + ' · piece ' + p.n + ' of ' + S.pieces.length);
    const st = state(p);
    mid.textContent = st === 'none' ? 'Not sent.' : st === 'wait' ? 'Sent. Waiting for a block.' : 'In block ' + num(p.block.h) + (p.block.t ? ', ' + when(p.block.t) : '') + '.';
    more.append(...links(p));
    box.replaceChildren(top, mid, more);
  }

  function select(key) {
    S.sel = S.sel === key ? null : key;
    for (const p of S.pieces) paint(p);
    detail();
  }

  function hint(p, cell) {
    const box = $('hint'), r = cell.getBoundingClientRect();
    box.replaceChildren(el('span', 'hstate', where(p)), el('span', 'hname', title(p)), el('span', '', num(p.bytes) + ' bytes' + (p.note ? ' · ' + p.note : '')));
    box.hidden = false;
    const w = box.offsetWidth, h = box.offsetHeight, vw = document.documentElement.clientWidth;
    const left = Math.max(8, Math.min(vw - w - 8, r.left + r.width / 2 - w / 2)), top = r.top - h - 10 >= 8 ? r.top - h - 10 : r.bottom + 10;
    box.style.left = left + 'px'; box.style.top = top + 'px';
  }
  function unhint() { $('hint').hidden = true; }

  function phase(n, done, wait) {
    if (done === n) return 'done';
    if (done + wait === 0) return !S.split.txid ? 'idle' : (S.split.block ? 'funded' : 'funding');
    return n - done - wait > 0 ? 'sending' : 'waiting';
  }

  function chainLine() {
    const box = $('chain');
    if (S.tip == null) { box.replaceChildren(S.err ? 'The block explorers are not answering. Trying again.' : 'Asking for the newest block'); return; }
    const age = Math.max(0, Math.round((Date.now() - S.checked) / 1000)), ago = age < 90 ? age + ' s ago' : Math.round(age / 60) + ' min ago';
    box.replaceChildren(el('span', S.err ? 'dot off' : 'dot'), el('b', '', 'Bitcoin block ' + num(S.tip)),
      el('span', '', S.err ? 'explorers not answering, last answer ' + ago : 'checked ' + ago + ' · ' + SOURCES[S.src].name));
  }

  function render() {
    const n = S.pieces.length;
    if (!n) return;
    let done = 0, wait = 0, bytes = 0, low = Infinity, high = 0;
    for (const p of S.pieces) {
      const st = state(p);
      if (st === 'done') { done++; bytes += p.bytes; low = Math.min(low, p.block.h); high = Math.max(high, p.block.h); } else if (st === 'wait') wait++;
      paint(p);
    }
    const total = S.pieces.reduce((s, p) => s + p.bytes, 0), ph = phase(n, done, wait);
    for (const id of ['n-lede', 'n-all', 'n-grid']) $(id).textContent = String(n);
    $('n-done').textContent = String(done);
    $('c-none').textContent = String(n - done - wait); $('c-wait').textContent = String(wait); $('c-done').textContent = String(done);
    $('bytes-done').textContent = num(bytes); $('bytes-all').textContent = num(total);
    const m = $('meter');
    m.setAttribute('aria-valuemax', String(total)); m.setAttribute('aria-valuenow', String(bytes));
    $('meter-fill').style.width = bytes ? 'max(6px, ' + (100 * bytes / total).toFixed(3) + '%)' : '0';
    for (const g of S.groups) if (g.count) g.count.textContent = g.mine.filter((p) => state(p) === 'done').length + ' of ' + g.mine.length;

    const more = [];
    let head, text;
    if (ph === 'idle') {
      head = 'Not sent yet';
      text = 'All ' + n + ' pieces are built and tested. None is on Bitcoin yet. Each box below fills in when a block holds its piece.';
    } else if (ph === 'funding') {
      head = 'Funding sent';
      text = 'One transaction splits the funds into ' + n + ' coins, one for each piece. It waits for its first block.';
    } else if (ph === 'funded') {
      head = 'Funded';
      text = 'The ' + n + ' coins are in block ' + num(S.split.block.h) + '. The pieces go out next.';
    } else if (ph === 'sending') {
      head = 'Going out';
      text = (done + wait) + ' of ' + n + ' pieces are sent: ' + done + ' in a block, ' + wait + ' waiting for one.';
    } else if (ph === 'waiting') {
      head = 'Waiting for blocks';
      text = 'All ' + n + ' pieces are sent: ' + done + ' in a block, ' + wait + ' waiting for one. Blocks come about every ten minutes, and each of the big pieces takes a tenth of a block.';
    } else {
      head = 'All on Bitcoin';
      text = 'All ' + n + ' pieces sit in ' + (low === high ? 'block ' + num(low) : 'blocks ' + num(low) + ' to ' + num(high)) + '. The page loads them from the chain, checks every hash and runs Brok in your browser.';
      const page = S.pieces.find((p) => p.key === 'index.html'), list = S.pieces.find((p) => p.key === 'manifest.json');
      if (page && inscription(page)) more.push(link(ORD + '/content/' + inscription(page), 'Open Brok', 'go'));
      if (page && inscription(page)) more.push(link(ORD + '/inscription/' + inscription(page), 'the page inscription'));
      if (list && inscription(list)) more.push(link(ORD + '/inscription/' + inscription(list), 'the manifest'));
    }
    if (S.split.txid) more.push(link(TX + S.split.txid, 'the funding transaction'));
    if ($('phase-title').textContent !== head) $('phase-title').textContent = head;
    if ($('phase-text').textContent !== text) $('phase-text').textContent = text;
    const sig = more.map((a) => a.href).join(' ');
    if ($('phase-links').dataset.sig !== sig) { $('phase-links').replaceChildren(...more); $('phase-links').dataset.sig = sig; }
    $('rel').textContent = S.data && S.data.version ? ' v' + S.data.version : '';
    document.title = ph === 'idle' ? 'Ordinance tracker' : done + '/' + n + ' · Ordinance tracker';
    document.body.dataset.phase = ph;
    detail(); chainLine();
  }

  // What another view gets: plain values only, nothing it can change here.
  function snapshot() {
    const n = S.pieces.length;
    let done = 0, wait = 0, bytes = 0, total = 0, low = Infinity, high = 0;
    const pieces = S.pieces.map((p) => {
      const st = state(p);
      total += p.bytes;
      if (st === 'done') { done++; bytes += p.bytes; low = Math.min(low, p.block.h); high = Math.max(high, p.block.h); } else if (st === 'wait') wait++;
      return { n: p.n, key: p.key, label: p.label, part: p.part, parts: p.parts, bytes: p.bytes, state: st, block: p.block ? p.block.h : null, id: p.block ? inscription(p) : null };
    });
    return { ready: !!S.data, n, done, wait, bytes, total, low: done ? low : null, high: done ? high : null, phase: n ? phase(n, done, wait) : 'loading',
      tip: S.tip, checked: S.checked, down: !!S.err, source: SOURCES[S.src].name, version: S.data && S.data.version ? String(S.data.version) : null,
      split: S.split.txid ? { txid: S.split.txid, block: S.split.block ? S.split.block.h : null } : null, live: S.live, ticks: S.ticks, pieces };
  }
  function draw() {
    if (VIEW) { VIEW.render(snapshot()); return; }
    if (S.data) render(); else $('phase-title').textContent = 'This page could not load its list of pieces. It will try again.';
    chainLine();
  }

  // ---- the clock -------------------------------------------------------------------------------------
  async function tick() {
    if (S.busy) return;
    S.busy = true;
    let landed = false;
    try {
      try { await loadPiecesIfDue(); } catch (e) { if (!S.data) throw e; }
      const h = parseInt(await ask('/blocks/tip/height', true), 10);
      if (!whole(h) || h < 1) throw new Error('the explorer gave no block height');
      S.tip = h; S.checked = Date.now();
      await follow();
      S.err = null; landed = true;
    } catch (e) {
      S.err = e;
    } finally {
      S.busy = false; S.ticks++;
      draw();
      if (landed) S.live = true;
      document.body.dataset.ticks = String(S.ticks);
    }
  }
  let piecesAt = 0;
  async function loadPiecesIfDue() {
    if (S.data && Date.now() - piecesAt < PIECES_MS - 500) return;
    await loadPieces();
    piecesAt = Date.now();
  }

  setInterval(() => { if (!document.hidden) tick(); }, TICK_MS);
  if (!VIEW) setInterval(() => { if (!document.hidden) chainLine(); }, 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  if (!VIEW) window.addEventListener('scroll', unhint, { passive: true });
  (async () => {
    try { await loadPieces(); piecesAt = Date.now(); if (VIEW) VIEW.render(snapshot()); else render(); } catch (e) { /* the first tick reports it */ }
    tick();
  })();
})();
