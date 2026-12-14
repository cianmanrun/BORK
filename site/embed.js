// Ordinance tracker as a text screen: 48 columns by 24 rows of 8 x 16 glyphs, drawn on a canvas for the
// frame X shows inside a post. tracker.js follows the chain and hands its state to render() below; this
// file asks the network nothing. Every glyph comes from embed-font.js, so the screen looks the same on
// every machine. The map of the pieces and the big count are drawn in the same pixels.
// The screen is a thing to play: a click on a piece picks it and sounds its note, and the pieces sound
// by themselves as the chain takes them. Only the bar at the bottom leaves the post.
// Once every piece is in a block the screen can also run what the pieces hold: Brok, the model, loads
// here from a copy of the pieces, each held to its inscribed SHA-256, and answers on this screen.
'use strict';
(() => {
  const COLS = 48, ROWS = 24, CW = 8, CH = 16, W = COLS * CW, H = ROWS * CH;
  const FRAME_MS = 100;       // the screen looks for something to redraw this often
  const BLINK_MS = 500, SHIMMER_MS = 600, FACT_MS = 5200, FLASH_MS = 1800, FLASH_STEP_MS = 150;
  const SCAN_MS = 100, SCAN_TAIL = 4, SCAN_REST = 14;   // the look that walks the pieces not sent yet: its pace, its trail, its pause
  const TYPE_PER_FRAME = 4;   // characters the bottom line types per frame
  const BOOT_PER_FRAME = 13, BOOT_HOLD_MS = 350, WIPE_MS = 400;
  const MAX_SCALE = 4;        // canvas pixels per screen pixel, at most
  const PRESS_MS = 160;       // how long a pressed piece stays lit
  const HOLD_MS = 20000;      // a picked piece lets go once nobody has touched the screen for this long
  const SWITCH_COL = 23;      // where the top bar shows the sound switch
  // sound: 13 notes to the octave, so one row of the map is one octave and the 65 pieces span five
  const VOLUME = 0.11, BASE_HZ = 110, PER_OCTAVE = 13, TOP_HZ = 3600;
  const DECAY_HZ = 60;        // a note's loudness falls in steps, this many a second, as the old game machines' did
  const SENT_GAP = 0.055, LAND_GAP = 0.26, RUN_GAP = 0.045;   // seconds between the notes of pieces that sound together
  const SITE = 'https://brok.agenc.ag/', ORD = 'https://ordinals.com';
  const LOGO = ['    ___                    ______', '   /   | ____ ____  ____  / ____/', '  / /| |/ __ `/ _ \\/ __ \\/ /',
    ' / ___ / /_/ /  __/ / / / /___', '/_/  |_\\__, /\\___/_/ /_/\\____/', '      /____/'];
  const LOGO_X = (W - 33 * CW) / 2, LOGO_ROW = 2;
  // facts of this release: README.md, "What the model does" and "Space by part"
  const WEIGHTS = '15,735,168', BITS_EACH = '3.417', CANON_TEXTS = 14;

  const query = new URLSearchParams(location.search);
  const STILL = query.has('still');     // one fixed frame: the picture X shows before it loads the frame
  const CALM = STILL || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  const PRESS = window.matchMedia && window.matchMedia('(pointer: coarse)').matches ? 'TAP' : 'CLICK';

  const $ = (id) => document.getElementById(id);
  const num = (n) => Number(n).toLocaleString('en-US');
  const now = () => performance.now();

  // ---- the glyphs and the colours --------------------------------------------------------------------
  const FONT = window.ORDINANCE_FONT;
  const GLYPH = new Map([...FONT.chars].map((c, i) => [c, i]));
  const BITS = new Uint8Array(FONT.bits.length / 2);
  for (let i = 0; i < BITS.length; i++) BITS[i] = parseInt(FONT.bits.substr(i * 2, 2), 16);
  // a canvas keeps a pixel as alpha, blue, green, red
  const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return (0xff000000 | ((n & 0xff) << 16) | (n & 0xff00) | (n >> 16)) >>> 0; };
  const C = { hot: rgb('#fff3d6'), l1: rgb('#ffe2a6'), l2: rgb('#ffc35c'), acc: rgb('#f7931a'), l4: rgb('#dd7a12'), l5: rgb('#b85d0c'),
    l6: rgb('#8a4208'), dim: rgb('#4a2a06'), ink: rgb('#0b0b0b') };
  const BANDS = [C.l1, C.l2, C.acc, C.l4, C.l5, C.l6];

  // ---- the screen ------------------------------------------------------------------------------------
  const cv = $('crt'), ctx = cv.getContext('2d');
  const small = document.createElement('canvas');
  small.width = W; small.height = H;
  const sctx = small.getContext('2d'), img = sctx.createImageData(W, H), px = new Uint32Array(img.data.buffer);
  let lines = [];                       // the screen's text, row by row: what a test or a screen reader gets

  function clear() { px.fill(0); lines = Array.from({ length: ROWS }, () => ' '.repeat(COLS)); }
  function rect(x, y, w, h, c) {
    const x0 = Math.max(0, x), x1 = Math.min(W, x + w);
    if (x1 <= x0) return;
    for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) px.fill(c, j * W + x0, j * W + x1);
  }
  function frame(x, y, w, h, c) { rect(x, y, w, 1, c); rect(x, y + h - 1, w, 1, c); rect(x, y, 1, h, c); rect(x + w - 1, y, 1, h, c); }
  // a fill with holes: part is how many pixels in four stay lit, 4 for all of them
  function shade(x, y, w, h, c, part, shift) {
    for (let j = Math.max(0, y); j < Math.min(H, y + h); j++) {
      for (let i = Math.max(0, x); i < Math.min(W, x + w); i++) {
        const a = (i + (shift || 0)) & 1, b = j & 1;
        if (part >= 4 || (part === 3 ? !(a && b) : part === 2 ? a === b : !a && !b)) px[j * W + i] = c;
      }
    }
  }
  function glyph(x, y, ch, c, k) {
    const g = GLYPH.get(ch);
    if (g === undefined) return;
    for (let j = 0; j < CH; j++) {
      const bits = BITS[g * CH + j];
      if (!bits) continue;
      for (let i = 0; i < CW; i++) if (bits & (0x80 >> i)) rect(x + i * (k || 1), y + j * (k || 1), k || 1, k || 1, c);
    }
  }
  function note(col, row, s) {
    if (row < 0 || row >= ROWS || col >= COLS) return;
    lines[row] = (lines[row].slice(0, col) + s + lines[row].slice(col + s.length)).slice(0, COLS).padEnd(COLS);
  }
  function text(col, row, s, c, quiet) {
    for (let i = 0; i < s.length; i++) glyph((col + i) * CW, row * CH, s[i], c);
    if (!quiet) note(col, row, s);
  }

  let scale = 0, dirty = true;
  function fit() {
    const wide = cv.getBoundingClientRect().width || W;
    const k = Math.max(1, Math.min(MAX_SCALE, Math.ceil(wide * (window.devicePixelRatio || 1) / W)));
    if (k !== scale) { scale = k; cv.width = W * k; cv.height = H * k; dirty = true; }
  }
  function show() {
    sctx.putImageData(img, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, cv.width, cv.height);
    if (scale >= 2) {                   // scan lines, on lit pixels only
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = 'rgba(11,11,11,.26)';
      for (let y = scale - 1; y < cv.height; y += scale) ctx.fillRect(0, y, cv.width, 1);
    }
    const said = lines.map((l) => l.replace(/\s+$/, '')).join('\n');
    if ($('mirror').textContent !== said) $('mirror').textContent = said;
    document.body.dataset.painted = String(+document.body.dataset.painted + 1);
  }

  // ---- what the tracker knows ------------------------------------------------------------------------
  const EMPTY = { ready: false, n: 0, done: 0, wait: 0, bytes: 0, total: 0, low: null, high: null, phase: 'loading', tip: null, down: false,
    version: null, split: null, live: false, pieces: [] };
  let snap = EMPTY, before = new Map(), lastTip = null, lastPhase = null;
  // what the viewer has done: the piece under the pointer, the piece picked, the piece just pressed
  let hover = null, picked = null, pressed = null, touched = false, lastTouch = 0, barHot = false, countCol = 0;
  const flashes = new Map(), events = [];
  let eventAt = null, typedText = '', typedAt = 0, geo = null;
  const born = now();
  const HINT = PRESS + ' A PIECE TO HEAR IT';

  const pagePiece = (s) => s.pieces.find((p) => p.key === 'index.html');
  // where the bottom bar leads: the picked piece's inscription once a block holds it, Brok once all is in, else the tracker
  function target(s) {
    if (mode === 'ask') return { href: ORD + '/content/' + ROOT.page, words: 'THE INSCRIBED PAGE ►', say: 'Open the page inscribed on Bitcoin' };
    const p = picked == null ? null : s.pieces[picked];
    if (p && p.id) return { href: ORD + '/inscription/' + p.id, words: 'OPEN PIECE ' + p.n + ' ►', say: 'Open piece ' + p.n + ' on ordinals.com' };
    const page = s.phase === 'done' ? pagePiece(s) : null;
    if (page && page.id) return { href: ORD + '/content/' + page.id, words: 'RUN BROK ►', say: 'Run Brok' };
    return { href: SITE, words: 'OPEN THE TRACKER ►', say: 'Open the tracker' };
  }
  function status(s) {
    if (!s.ready) return 'NO LIST OF PIECES YET';
    return { loading: 'LINKING TO THE CHAIN', idle: 'NOT SENT YET', funding: 'FUNDING SENT, NO BLOCK YET', funded: 'FUNDED, PIECES GO OUT NEXT',
      sending: 'GOING OUT', waiting: 'ALL SENT, WAITING FOR BLOCKS', done: 'ALL ON BITCOIN' }[s.phase] || '';
  }
  function facts(s) {
    const first = !s.ready ? 'THE LIST OF PIECES DID NOT LOAD. TRYING AGAIN'
      : s.phase === 'idle' ? 'ALL ' + s.n + ' PIECES ARE BUILT AND TESTED'
        : s.phase === 'funding' ? 'ONE TRANSACTION SPLITS THE FUNDS IN ' + s.n + ' COINS'
          : s.phase === 'funded' ? 'THE ' + s.n + ' COINS ARE IN BLOCK ' + num(s.split.block)
            : s.phase === 'sending' ? (s.done + s.wait) + ' OF ' + s.n + ' SENT, ' + s.done + ' IN A BLOCK'
              : s.phase === 'waiting' ? 'BIG PIECES TAKE A TENTH OF A BLOCK EACH'
                : s.phase === 'done' ? (s.low === s.high ? 'IN BLOCK ' + num(s.low) : 'IN BLOCKS ' + num(s.low) + ' TO ' + num(s.high)) : 'LINKING TO THE CHAIN';
    return [first, 'BROK: A LANGUAGE MODEL TRAINED ON THE CANON', WEIGHTS + ' WEIGHTS AT ' + BITS_EACH + ' BITS EACH',
      num(s.total) + ' BYTES IN ' + s.n + ' INSCRIPTIONS', CANON_TEXTS + ' CYPHERPUNK TEXTS, WORD FOR WORD',
      'SPEC, C RUNNER, TRAINING CODE AND TESTS', 'LOADS FROM THE CHAIN, RUNS IN YOUR BROWSER', 'EVERY SHA-256 CHECKED IN YOUR BROWSER'];
  }
  const summary = (s) => (!s.ready ? 'Ordinance tracker. The list of pieces did not load yet.'
    : 'Ordinance tracker. ' + s.done + ' of ' + s.n + ' pieces in a Bitcoin block, ' + s.wait + ' sent and waiting. ' + status(s).toLowerCase() + '.');
  // words for a screen reader: the picked piece, or where the whole release stands
  function tell() {
    const p = picked == null ? null : snap.pieces[picked];
    const words = !p ? summary(snap) : 'Piece ' + p.n + ' of ' + snap.n + ': ' + p.label + (p.parts > 1 ? ', part ' + p.part + ' of ' + p.parts : '') + ', ' + num(p.bytes) + ' bytes, '
      + (p.state === 'done' ? 'in block ' + num(p.block) : p.state === 'wait' ? 'sent, no block yet' : 'not sent yet') + '.';
    if ($('say').textContent !== words) { $('say').textContent = words; cv.setAttribute('aria-label', words); }
    document.body.dataset.picked = p ? String(p.n) : '';
  }

  window.ORDINANCE_VIEW = {
    render(s) {
      if (s.ready && s.live && mode !== 'ask') {
        let sent = 0, landed = 0;
        s.pieces.forEach((p, i) => {
          const was = before.get(p.key);
          if (was === undefined || was === p.state) return;
          if (p.state === 'done') {
            flashes.set(p.key, now());
            events.push('PIECE ' + p.n + ' LANDED IN BLOCK ' + num(p.block));
            chime('landed', LAND_GAP * landed++, i);
          } else if (p.state === 'wait' && was === 'none') chime('sent', SENT_GAP * sent++, i);
        });
        if (s.phase === 'done' && lastPhase && lastPhase !== 'done') chime('all', LAND_GAP * landed + 0.5, s.n);
        else if (!landed && lastTip != null && s.tip > lastTip) chime('block', 0);
      }
      before = new Map(s.pieces.map((p) => [p.key, p.state]));
      if (s.tip != null) lastTip = s.tip;
      lastPhase = s.phase;
      if (picked != null && !s.pieces[picked]) picked = null;
      snap = s;
      document.body.dataset.phase = s.phase;
      if (mode === 'ask') askTell(); else tell();
      retitle();
      dirty = true;
    },
  };

  // ---- the parts of the screen -----------------------------------------------------------------------
  function bar(row, left, right, hot) {
    rect(0, row * CH, W, CH, hot ? C.l1 : C.acc);
    text(1, row, left, C.ink);
    text(COLS - 1 - right.length, row, right, C.ink);
  }
  // a rule that fades from solid to a quarter lit, as the page's own does
  function rule(row, back) {
    const y = row * CH + 5, step = W / 4, tint = [C.acc, C.acc, C.l5, C.l6];
    for (let k = 0; k < 4; k++) shade((back ? 3 - k : k) * step, y, step, 6, tint[k], 4 - k);
  }
  function logo() {
    LOGO.forEach((line, r) => {
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < line.length; i++) glyph(LOGO_X + i * CW + (pass ? 0 : 1), (LOGO_ROW + r) * CH + (pass ? 0 : 1), line[i], pass ? BANDS[r] : C.dim);
      }
      note(Math.floor(LOGO_X / CW), LOGO_ROW + r, line);
    });
  }
  function count(s) {
    const done = s.ready ? String(s.done) : '-', all = '/' + (s.ready ? s.n : '--');
    const slot = Math.max(2, all.length - 1), k = slot + all.length > 5 ? 2 : 3, y = 9 * CH + (k === 3 ? 0 : 8);
    let x = CW + (slot - done.length) * CW * k;
    for (const ch of done) { glyph(x, y, ch, C.l1, k); x += CW * k; }
    for (const ch of all) { glyph(x, y, ch, C.l5, k); x += CW * k; }
    note(1, 10, done + all);
    return Math.ceil((x + CW) / CW);      // the first free column to the right
  }
  // the piece under the pointer, or the picked one, where the count's words were
  function card(col, p, s) {
    const room = COLS - 1 - col, size = num(p.bytes) + ' BYTES';
    const where = p.state === 'done' ? 'BLOCK ' + num(p.block) : p.state === 'wait' ? 'SENT, NO BLOCK' : 'NOT SENT';
    text(col, 9, ('PIECE ' + p.n + ' OF ' + s.n + (p.parts > 1 ? '  PART ' + p.part + '/' + p.parts : '')).slice(0, room), C.l5);
    text(col, 10, p.label.toUpperCase().slice(0, room), C.l1);
    text(col, 11, size, C.l2);
    text(Math.max(col + size.length + 2, COLS - 1 - where.length), 11, where, p.state === 'done' ? C.acc : p.state === 'wait' ? C.l2 : C.l5);
  }
  function meter(col, row, s) {
    const cells = COLS - 1 - 5 - col, sent = s.pieces.reduce((n, p) => n + (p.state === 'wait' ? p.bytes : 0), 0);
    const part = (b) => (!s.total || !b ? 0 : Math.max(1, Math.round(cells * b / s.total)));
    const a = Math.min(cells, part(s.bytes)), b = Math.min(cells - a, part(sent));
    for (let i = 0; i < cells; i++) glyph((col + i) * CW, row * CH, i < a ? '█' : i < a + b ? '▒' : '░', i < a ? C.acc : i < a + b ? C.l5 : C.l6);
    const pct = (s.total ? Math.floor(100 * s.bytes / s.total) : 0) + '%';
    text(COLS - 1 - pct.length, row, pct, C.l2);
    note(col, row, '#'.repeat(a) + '+'.repeat(b) + '.'.repeat(cells - a - b));
  }
  function legend(row, s) {
    const items = [['█', C.acc, 'IN A BLOCK', s.done], ['▒', C.l5, 'SENT', s.wait], ['░', C.l6, 'NOT SENT', s.n - s.done - s.wait]];
    const wide = items.reduce((n, it) => n + 2 + it[2].length + 1 + String(it[3]).length, 0) + 3 * (items.length - 1);
    let col = Math.floor((COLS - wide) / 2);
    for (const [ch, c, word, n] of items) {
      glyph(col * CW, row * CH, ch, c); note(col, row, ch);
      text(col + 2, row, word, C.l5);
      text(col + 3 + word.length, row, String(n), C.l1);
      col += 2 + word.length + 1 + String(n).length + 3;
    }
  }
  // one square per piece, numbered: a quarter lit while it is not sent, half lit and moving once it is
  // sent, solid when a block holds it
  function map(t, s) {
    const n = s.pieces.length;
    if (!n) return;
    const roomy = n <= 65, per = roomy ? 13 : 26, pitch = roomy ? 28 : 14, size = pitch - 2, rows = Math.ceil(n / per);
    const x0 = Math.floor((W - (per * pitch - 2)) / 2), y0 = 13 * CH + Math.max(0, Math.floor((9 * CH - (rows * pitch - 2)) / 2));
    const move = CALM ? 0 : Math.floor(t / SHIMMER_MS) % 2;
    const scan = CALM ? -1 : Math.floor(t / SCAN_MS) % (n + SCAN_REST);
    geo = { x0, y0, per, pitch, size, n };
    s.pieces.forEach((p, i) => {
      const x = x0 + (i % per) * pitch, y = y0 + Math.floor(i / per) * pitch, label = String(p.n).padStart(2, '0');
      const since = flashes.has(p.key) ? t - flashes.get(p.key) : null;
      if (since != null && since >= FLASH_MS) flashes.delete(p.key);
      const hot = !CALM && since != null && since < FLASH_MS && Math.floor(since / FLASH_STEP_MS) % 2 === 0;
      let ink;
      if (p.state === 'done') {
        rect(x, y, size, size, hot ? C.hot : C.acc);
        if (!hot) { rect(x, y, size, 1, C.l1); rect(x, y, 1, size, C.l1); rect(x, y + size - 1, size, 1, C.l5); rect(x + size - 1, y, 1, size, C.l5); }
        ink = C.ink;
      } else if (p.state === 'wait') {
        shade(x, y, size, size, C.l5, 2, move);
        rect(x + 3, y + 5, size - 6, size - 10, 0);
        ink = C.l1;
      } else if (STILL) {                 // the poster: every piece lit the same way, in the logo's bands
        ink = BANDS[Math.floor(i / per) % BANDS.length];
        shade(x, y, size, size, ink, 1, 0);
        rect(x + 3, y + 5, size - 6, size - 10, 0);
        frame(x, y, size, size, ink);
      } else {
        const near = scan - i;            // 0 where the look is now, then its trail
        shade(x, y, size, size, near === 0 ? C.l5 : C.dim, 1, 0);
        rect(x + 3, y + 5, size - 6, size - 10, 0);
        if (near >= 0 && near < SCAN_TAIL) frame(x, y, size, size, [C.l2, C.l5, C.l6, C.dim][near]);
        ink = near === 0 ? C.l1 : near > 0 && near < SCAN_TAIL ? C.l5 : C.l6;
      }
      if (!CALM && pressed && pressed.i === i && t - pressed.at < PRESS_MS) { rect(x, y, size, size, C.hot); ink = C.ink; }
      if (roomy) for (let k = 0; k < label.length; k++) glyph(x + (size - label.length * CW) / 2 + k * CW, y + (size - CH) / 2, label[k], ink);
      if (picked === i) { frame(x - 1, y - 1, size + 2, size + 2, C.hot); frame(x, y, size, size, C.hot); } else if (hover === i) frame(x - 1, y - 1, size + 2, size + 2, C.l2);
    });
    if (STILL) return;
    const marks = s.pieces.map((p) => (p.state === 'done' ? '#' : p.state === 'wait' ? '+' : '.')).join('');
    note(1, 13, 'MAP ' + marks.slice(0, COLS - 6));
    if (n > COLS - 6) note(1, 14, marks.slice(COLS - 6, 2 * COLS - 8));
  }
  // the bottom line: news from the chain first, else the facts in turn, with an invitation until someone plays
  function bottomLine(t, s) {
    let words;
    if (events.length && !CALM) {
      if (eventAt == null) eventAt = t;
      words = events[0];
      if (t - eventAt > FACT_MS) { events.shift(); eventAt = null; }
    } else {
      events.length = 0;
      const list = facts(s), turn = Math.floor((t - born) / FACT_MS);
      words = touched || !s.ready ? list[turn % list.length] : turn % 2 ? list[(turn >> 1) % list.length] : HINT;
    }
    words = words.slice(0, COLS - 4);
    if (words !== typedText) { typedText = words; typedAt = t; }
    const typed = CALM ? words.length : Math.min(words.length, Math.floor((t - typedAt) / FRAME_MS + 1) * TYPE_PER_FRAME);
    glyph(CW, 22 * CH, '»', C.l5);
    text(3, 22, words.slice(0, typed), C.l2, true);
    note(1, 22, '» ' + words);
  }

  // The picture X shows where it does not load the frame. X keeps a picture for as long as it likes, so
  // this one says what the pieces are and nothing about where they stand.
  function poster(s) {
    clear();
    bar(0, 'ORDINANCE // TRACKER', 'LIVE ●');
    rule(1, false);
    logo();
    rule(8, true);
    let x = CW;
    for (const ch of String(s.n)) { glyph(x, 9 * CH, ch, C.l1, 3); x += CW * 3; }
    note(1, 10, String(s.n));
    const col = Math.ceil(x / CW) + 2;
    text(col, 9, 'PIECES GOING ONTO BITCOIN', C.l2);
    text(col, 10, 'A CYPHERPUNK CANON, WORD FOR WORD,', C.l4);
    text(col, 11, 'AND A LANGUAGE MODEL NAMED BROK', C.l4);
    const stats = [[WEIGHTS, 'WEIGHTS'], [num(s.total), 'BYTES'], [String(CANON_TEXTS), 'TEXTS']];
    let at = Math.floor((COLS - stats.reduce((n, p) => n + p[0].length + 1 + p[1].length, 2 * (stats.length - 1))) / 2);
    for (const [n, word] of stats) { text(at, 12, n, C.l1); text(at + n.length + 1, 12, word, C.l5); at += n.length + 1 + word.length + 2; }
    map(0, s);
    glyph(CW, 22 * CH, '»', C.l5);
    text(3, 22, 'LOADS FROM THE CHAIN, RUNS IN YOUR BROWSER', C.l2);
    bar(23, 'brok.agenc.ag', 'WATCH EACH PIECE LAND');
  }

  function main(t, s) {
    const on = CALM || Math.floor(t / BLINK_MS) % 2 === 0, goal = target(s), link = $('go');
    clear();
    const where = s.tip == null ? (s.down ? 'NO SIGNAL' : 'LINKING') : 'BLOCK ' + num(s.tip);
    bar(0, 'ORDINANCE // TRACKER', where + '  ');
    if (AudioMaker) text(SWITCH_COL, 0, '♪ ' + (soundOn ? 'ON' : 'OFF'), C.ink);
    glyph((COLS - 2) * CW, 0, s.down ? '○' : on ? '●' : ' ', C.ink);
    rule(1, false);
    logo();
    rule(8, true);
    const col = countCol = count(s) + 1, shown = hover != null ? hover : picked, p = shown == null ? null : s.pieces[shown];
    if (p) card(col, p, s);
    else {
      const words = status(s);
      text(col, 9, 'PIECES IN A BLOCK', C.l5);
      text(col, 10, words, C.l2);
      if (on && !CALM) glyph((col + words.length) * CW, 10 * CH, '█', C.acc);
      if (canAsk(s)) button(col, 11, '► ASK BROK, IT RUNS HERE', askHot); else meter(col, 11, s);
    }
    legend(12, s);
    map(t, s);
    bottomLine(t, s);
    bar(23, 'brok.agenc.ag', goal.words, barHot);
    if (link.href !== goal.href) link.href = goal.href;
    if (link.getAttribute('aria-label') !== goal.say) link.setAttribute('aria-label', goal.say);
  }

  // ---- sound -------------------------------------------------------------------------------------------
  // Square waves and shift-register noise, made here: no file is loaded. A browser lets a frame make sound
  // only once the viewer has clicked, tapped or pressed a key in it, so the screen starts silent.
  const AudioMaker = STILL ? null : window.AudioContext || window.webkitAudioContext;
  let audio = null, mix = null, hiss = null, voices = 0;
  function saved() { try { return localStorage.getItem('ordinance.sound'); } catch (e) { return null; } }
  function save(v) { try { localStorage.setItem('ordinance.sound', v); } catch (e) { /* a frame with no storage of its own */ } }
  let soundOn = !!AudioMaker && saved() !== 'off';
  function mark() {
    document.body.dataset.sound = !soundOn ? 'off' : audio && audio.state === 'running' ? 'on' : 'ready';
    document.body.dataset.voices = String(voices);
  }
  const hz = (i) => BASE_HZ * Math.pow(2, i / PER_OCTAVE);
  const under = (f) => { while (f > TOP_HZ) f /= 2; return f; };
  // Call it from a click, a tap or a key only: a browser refuses sound asked for at any other time.
  function wake() {
    if (!soundOn) return null;
    if (!audio) {
      try { audio = new AudioMaker(); } catch (e) { soundOn = false; mark(); return null; }
      mix = audio.createGain(); mix.gain.value = VOLUME; mix.connect(audio.destination);
      audio.onstatechange = mark;
    }
    if (audio.state !== 'running') audio.resume().then(mark, () => {});
    return audio;
  }
  // a voice's loudness falls in sixteen steps
  function fall(g, at, ms, vol) {
    const steps = Math.max(1, Math.round(ms * DECAY_HZ / 1000));
    for (let k = 0; k < steps; k++) g.gain.setValueAtTime(vol * Math.round(15 * (1 - k / steps)) / 15, at + k / DECAY_HZ);
    g.gain.setValueAtTime(0, at + ms / 1000);
  }
  function tone(at, f, ms, vol, bend) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square';
    o.frequency.setValueAtTime(f, at);
    if (bend) o.frequency.linearRampToValueAtTime(f * bend, at + ms / 1000);
    fall(g, at, ms, vol);
    o.connect(g); g.connect(mix);
    o.start(at); o.stop(at + ms / 1000 + 0.02);
    voices++;
  }
  function noise(at, ms, vol, rate) {
    if (!hiss) {                        // half a second of a 9-bit shift register, each bit held for six samples
      const n = audio.sampleRate >> 1, d = (hiss = audio.createBuffer(1, n, audio.sampleRate)).getChannelData(0);
      for (let i = 0, reg = 0x1ff; i < n; i++) { if (i % 6 === 0) reg = (reg >> 1) | (((reg ^ (reg >> 4)) & 1) << 8); d[i] = reg & 1 ? 1 : -1; }
    }
    const src = audio.createBufferSource(), g = audio.createGain();
    src.buffer = hiss; src.loop = true; src.playbackRate.value = rate;
    fall(g, at, ms, vol);
    src.connect(g); g.connect(mix);
    src.start(at); src.stop(at + ms / 1000 + 0.02);
    voices++;
  }
  const SOUNDS = {
    // a pressed piece: one note, an echo if it waits for a block, the octave on top if a block holds it
    piece(at, i, state, quick) {
      tone(at, hz(i), quick ? 55 : 70, 0.8);
      if (quick) return;
      if (state === 'wait') tone(at + 0.09, hz(i), 60, 0.4);
      if (state === 'done') tone(at + 0.075, under(hz(i) * 2), 110, 0.8);
    },
    sent(at, i) { tone(at, under(hz(i) * 2), 40, 0.5); },
    landed(at, i) { noise(at, 50, 0.3, 0.7); tone(at, hz(i), 80, 0.9); tone(at + 0.08, under(hz(i) * 2), 80, 0.9); tone(at + 0.16, under(hz(i) * 4), 200, 0.9); },
    block(at) { noise(at, 70, 0.4, 0.35); tone(at, 55, 110, 0.7, 0.6); },
    run(at, list) { list.forEach((i, k) => tone(at + k * RUN_GAP, hz(i), 50, 0.7)); },
    // every piece is in: all the notes low to high, then three octaves and a held one
    all(at, n) {
      for (let i = 0; i < n; i++) tone(at + i * 0.038, hz(i), 45, 0.7);
      const end = at + n * 0.038 + 0.06;
      tone(end, 440, 100, 0.9); tone(end + 0.11, 880, 100, 0.9); tone(end + 0.22, 1760, 100, 0.9); tone(end + 0.34, 880, 520, 0.9);
    },
    on(at) { tone(at, 440, 50, 0.8); tone(at + 0.06, 880, 90, 0.8); },
    off(at) { tone(at, 880, 50, 0.8); tone(at + 0.06, 440, 90, 0.8); },
    logo(at) { [26, 30, 34, 39, 34, 39].forEach((i, k) => tone(at + k * 0.085, hz(i), k === 5 ? 220 : 80, 0.8)); },
    none(at) { tone(at, 82.4, 130, 0.7, 0.8); },
    // Brok: loading asked for, the model ready, a question sent, the reply typing, a sentence found in the canon,
    // one that is not, the reply done, a stop
    load(at) { tone(at, 220, 60, 0.7); tone(at + 0.07, 330, 60, 0.7); tone(at + 0.14, 440, 140, 0.7); },
    ready(at) { [26, 30, 34, 39, 43, 47, 52].forEach((i, k) => tone(at + k * 0.07, hz(i), k === 6 ? 300 : 80, 0.8)); },
    ask(at) { tone(at, 660, 40, 0.6); tone(at + 0.05, 990, 80, 0.6); },
    blip(at, n) { tone(at, hz(35 + (n * 7) % 9), 24, 0.3); },
    quote(at, n) { const i = 39 + Math.min(n, 13); tone(at, hz(i), 50, 0.7); tone(at + 0.055, under(hz(i) * 2), 90, 0.7); },
    doubt(at) { tone(at, 98, 130, 0.6, 0.8); },
    told(at) { tone(at, 880, 60, 0.7); tone(at + 0.07, 1320, 60, 0.7); tone(at + 0.14, 1760, 180, 0.7); },
    bad(at) { noise(at, 180, 0.4, 0.3); tone(at, 73.4, 300, 0.8, 0.7); },
  };
  // a sound the viewer asked for with a click, a tap or a key
  function play(name, ...rest) {
    const a = wake();
    if (!a) return;
    const go = () => { if (soundOn && a.state === 'running') { SOUNDS[name](a.currentTime + 0.005, ...rest); mark(); } };
    if (a.state === 'running') go(); else a.resume().then(go, () => {});
  }
  // a sound the chain asked for: only once the viewer has woken the sound, and only while the screen is in sight
  function chime(name, delay, ...rest) {
    if (!soundOn || !audio || audio.state !== 'running' || !inView || document.hidden) return;
    SOUNDS[name](audio.currentTime + 0.005 + delay, ...rest);
    mark();
  }
  function setSound(want) {
    if (want) { soundOn = true; play('on'); } else { play('off'); soundOn = false; }
    save(want ? 'on' : 'off');
    mark();
  }

  // ---- Brok, run on this screen ------------------------------------------------------------------------
  // The model the pieces hold, run here. A click loads a copy of the inscribed manifest, of the 35 pieces
  // the model and the canon are made of, and of the engine, all from this site. Each is held to the
  // SHA-256 the manifest gives it, by the engine's own code, before anything runs: a copy that differs by
  // one bit stops the screen. The model then runs in this page, and nothing the viewer types leaves it.
  const ROOT = window.ORDINANCE_ROOT || null;
  const NEEDED = ['weights', 'tokenizer', 'canon'];      // what the inscribed page loads to run the model
  const LOADERS = 4, TRIES = 3, RETRY_MS = 400;          // pieces asked for at once, attempts per piece, the first pause between two attempts
  const LAND_MS = 55, LAND_FLASH_MS = 320;               // checked pieces light one at a time, this far apart
  const STEPS_MIN = 80, STEPS_MAX = 140;                 // a reply ends with the first sentence that closes past STEPS_MIN tokens, at STEPS_MAX at the latest
  const TEMP = 0.7, TOPP = 0.9, REP = 1.1, SEED = 42;    // the inscribed page's own settings: the same words get the same reply there and here
  const TYPE_CPS = 110, BLIP_MS = 48, STAMP_MS = 130, STAMP_FLASH_MS = 170;
  const BODY_ROW = 5, BODY_ROWS = 16, BODY_COLS = COLS - 2, FIELD_COLS = COLS - 5;
  const EXAMPLES = ['Why does privacy matter?', 'What is privacy?', 'Why did Satoshi build Bitcoin?', 'How does proof-of-work stop double-spending?',
    'Cypherpunks write code', 'The state will of course try to'];
  const ASK_FACTS = ['NOTHING YOU TYPE LEAVES YOUR MACHINE', 'THE MODEL RUNS HERE, IN YOUR BROWSER', 'BRIGHT TEXT IS IN THE CANON, WORD FOR WORD', 'EVERY PIECE OF IT IS INSCRIBED ON BITCOIN',
    WEIGHTS + ' WEIGHTS AT ' + BITS_EACH + ' BITS EACH'];
  // characters the canon uses that the screen's font lacks
  const PLAIN = { '‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-', '…': '...', '\u00a0': ' ', '\t': ' ', '\r': '' };
  // a reply's inks: the words it was started on, the words as they are written, a sentence too short to check,
  // one found in the canon, one that is not, and the name of a canon text
  const INK = { lead: C.l4, text: C.l2, p: C.acc, q: C.l1, u: C.l5, chip: C.ink };
  const ENOUGH = {};                                     // thrown through the engine's loop to end a reply
  const field = $('q');
  let mode = ROOT && (query.has('ask') || document.body.hasAttribute('data-ask')) ? 'ask' : 'tracker';
  const brok = { state: 'intro', run: 0, cells: [], queue: [], timer: 0, landAt: 0, drained: null, checked: 0, want: 0, bytes: 0, total: 0, news: '', why: '',
    O: null, tok: null, model: null, canon: null, q: '', lead: '', text: '', tokens: 0, tps: 0, over: false, stop: false, fast: false,
    parts: null, stamped: 0, stampAt: 0, quotes: 0, unver: 0, rows: [[]], count: 0, shown: 0, typeAt: 0, blipAt: 0, scroll: 0, follow: true, hot: null,
    seed: query.has('seed') ? +query.get('seed') >>> 0 : SEED, pending: Promise.resolve() };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const prompting = () => brok.state === 'ready' || brok.state === 'answering' || brok.state === 'answered';
  const canAsk = (s) => !!ROOT && !STILL && s.ready && s.phase === 'done';
  // the tracker's own way in: the button that takes the meter's row once every piece is in a block
  const onAsk = (at) => canAsk(snap) && hover == null && picked == null && at.y >= 10.5 * CH && at.y < 12.25 * CH && at.x >= countCol * CW;
  let askHot = false;

  function askMark() {
    const d = document.body.dataset, shown = mode === 'ask' && prompting();
    d.mode = mode; d.ask = brok.state; d.checked = String(brok.checked); d.tokens = String(brok.tokens); d.quotes = String(brok.quotes); d.unverified = String(brok.unver);
    d.rows = String(brok.rows.length); d.scroll = String(brok.scroll);
    if (field && field.hidden === shown) { field.hidden = !shown; if (!shown) field.blur(); }
    cv.classList.toggle('ask', mode === 'ask');
  }
  function askSay(words) { if ($('say').textContent !== words) { $('say').textContent = words; cv.setAttribute('aria-label', words); } }
  function askTell() {
    const st = brok.state;
    askSay(st === 'intro' ? 'Brok, a language model inscribed on Bitcoin. Press Enter to load it here: ' + (brok.want || 37) + ' pieces, 8 megabytes.'
      : st === 'loading' || st === 'unpack' ? 'Loading Brok. Each piece is checked against its SHA-256.'
        : st === 'error' ? 'Brok did not load: ' + brok.why.toLowerCase() + '. Press Enter to try again.'
          : st === 'ready' ? 'Brok is ready. Type a question or the start of a sentence, then press Enter.'
            : st === 'answering' ? 'Brok is writing.'
              : (brok.lead + brok.text).replace(/\s+/g, ' ').trim() + ' ' + brok.quotes + (brok.quotes === 1 ? ' sentence' : ' sentences') + ' found word for word in the canon, ' + brok.unver + ' unverified.');
  }
  function retitle() {
    const s = snap;
    document.title = mode === 'ask' ? 'Ask Brok, a language model on Bitcoin' : s.ready && s.phase !== 'idle' ? s.done + '/' + s.n + ' · Ordinance tracker' : 'Ordinance tracker, live';
  }
  function focusField() { if (field && !field.hidden && document.activeElement !== field) field.focus({ preventScroll: true }); }
  function enterAsk() {
    mode = 'ask'; picked = null; hover = null; brok.hot = null;
    askMark(); askTell(); retitle(); dirty = true; pump();
    if (PRESS === 'CLICK') focusField();
  }
  function leaveAsk() {
    if (brok.state === 'answering') brok.stop = true;
    mode = 'tracker';
    askMark(); tell(); retitle(); dirty = true;
    cv.focus({ preventScroll: true });
  }

  // ---- loading: the manifest, then each piece against its hash ---------------------------------------
  function fault(kind, cell) { const e = new Error(kind); e.kind = kind; e.cell = cell || null; return e; }
  function engine() {
    return new Promise((done, fail) => {
      let tries = 0;
      const attempt = () => {
        if (window.Ordinance) { done(window.Ordinance); return; }
        const s = document.createElement('script');
        s.src = ROOT.engine;
        s.onload = () => (window.Ordinance ? done(window.Ordinance) : fail(fault('engine')));
        s.onerror = () => { s.remove(); if (++tries < TRIES) setTimeout(attempt, RETRY_MS * 2 ** tries); else fail(fault('engine')); };
        document.head.append(s);
      };
      attempt();
    });
  }
  // One piece, held to its length and its SHA-256. A transfer that failed or came damaged is asked for again.
  async function fetchPiece(O, url, sha, bytes, cell) {
    let err = null;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      if (attempt) await sleep(RETRY_MS * 2 ** attempt);
      try {
        const r = await fetch(url);
        if (!r.ok) { err = fault('load', cell); if (r.status === 404) break; continue; }
        const b = new Uint8Array(await r.arrayBuffer());
        if (b.length === bytes && O.sha256(b) === sha) return b;
        err = fault('hash', cell);
      } catch (e) { err = fault('load', cell); }
    }
    throw err;
  }
  // a whole file: its pieces in order, then the file's own SHA-256
  function join(O, f, parts) {
    const buf = new Uint8Array(f.bytes);
    let o = 0;
    for (const p of parts) { if (o + p.length > buf.length) throw fault('file'); buf.set(p, o); o += p.length; }
    if (o !== f.bytes || O.sha256(buf) !== f.sha256) throw fault('file');
    return buf;
  }
  // a checked piece lights on the map and sounds its note: one at a time, so each can be seen and heard
  // a checked piece lands on the map no sooner than LAND_MS after the one before it, however fast the pieces arrive
  function land(cell) { brok.queue.push(cell); if (!brok.timer) brok.timer = setTimeout(landNext, Math.max(0, brok.landAt + LAND_MS - now())); }
  function landNext() {
    brok.timer = 0;
    const all = CALM || document.hidden || !inView;
    do {
      const c = brok.queue.shift();
      if (!c) break;
      c.state = 'done'; c.at = now(); brok.checked++; brok.bytes += c.bytes;
      brok.news = 'PIECE ' + c.n + ' MATCHES: ' + c.label.toUpperCase() + (c.parts > 1 ? ' ' + c.part + '/' + c.parts : '');
      chime('piece', 0, c.i, 'none', true);
    } while (all);
    brok.landAt = all ? 0 : now();
    askMark(); dirty = true;
    if (brok.queue.length) brok.timer = setTimeout(landNext, LAND_MS);
    else if (brok.drained) { const go = brok.drained; brok.drained = null; go(); }
  }
  const drained = () => new Promise((r) => { if (!brok.queue.length && !brok.timer) r(); else brok.drained = r; });

  async function loadBrok() {
    if (!ROOT || brok.model || brok.state === 'loading' || brok.state === 'unpack') return;
    const run = ++brok.run, live = () => run === brok.run;
    clearTimeout(brok.timer);
    Object.assign(brok, { state: 'loading', cells: [], queue: [], timer: 0, landAt: 0, drained: null, checked: 0, want: 0, bytes: 0, total: 0, news: 'ASKING FOR THE MANIFEST', why: '' });
    askMark(); askTell(); dirty = true; pump();
    let failed = false;
    try {
      const O = brok.O || (brok.O = await engine());
      const raw = await fetchPiece(O, '/content/' + ROOT.manifest, ROOT.sha256, ROOT.bytes, null);
      const manifest = JSON.parse(new TextDecoder().decode(raw)), cells = [];
      // the release's pieces in the tracker's order: every file's parts, then the manifest, then the page
      for (const f of manifest.files) {
        f.chunks.forEach((c, k) => cells.push({ id: c.id, sha: c.sha256, bytes: c.bytes, label: f.name.replace(/^.*\//, ''), part: k + 1, parts: f.chunks.length, role: f.role }));
      }
      cells.push({ id: ROOT.manifest, sha: ROOT.sha256, bytes: raw.length, label: 'manifest.json', part: 1, parts: 1, role: 'manifest' });
      cells.push({ id: ROOT.page, sha: '', bytes: 0, label: 'index.html', part: 1, parts: 1, role: 'page' });
      cells.forEach((c, i) => { c.i = i; c.n = i + 1; c.need = NEEDED.includes(c.role) || c.role === 'browser-engine' || c.role === 'manifest'; c.state = c.need ? 'none' : 'off'; c.at = 0; });
      const code = cells.find((c) => c.role === 'browser-engine'), jobs = cells.filter((c) => NEEDED.includes(c.role)), got = new Map();
      if (!code || !jobs.length) throw fault('file');
      brok.cells = cells; brok.want = cells.filter((c) => c.need).length; brok.total = cells.reduce((n, c) => n + (c.need ? c.bytes : 0), 0);
      land(cells[cells.length - 2]);
      // the engine that is running, read again as bytes and held to the manifest's hash like any other piece
      code.state = 'wait';
      await fetchPiece(O, ROOT.engine, code.sha, code.bytes, code);
      if (!live()) return;
      land(code);
      const worker = async () => {
        while (jobs.length && !failed && live()) {
          const c = jobs.shift();
          c.state = 'wait'; dirty = true;
          try { got.set(c.id, await fetchPiece(O, '/content/' + c.id, c.sha, c.bytes, c)); } catch (e) { failed = true; throw e; }
          if (!failed && live()) land(c);
        }
      };
      await Promise.all(Array.from({ length: LOADERS }, worker));
      await drained();
      if (!live()) return;
      brok.state = 'unpack'; brok.news = 'EVERY PIECE MATCHES ITS SHA-256';
      askMark(); dirty = true; tick();
      await sleep(120);
      const files = {}, named = (role) => manifest.files.find((f) => f.role === role);
      for (const f of manifest.files) if (NEEDED.includes(f.role)) files[f.name] = join(O, f, f.chunks.map((c) => got.get(c.id)));
      got.clear();
      brok.tok = new O.Tokenizer(files[named('tokenizer').name]);
      await sleep(0);
      const model = new O.Model(files[named('weights').name]);
      await sleep(0);
      brok.canon = new O.Canon(manifest.files.filter((f) => f.role === 'canon').map((f) => Object.assign({}, f.meta, { name: f.name, text: new TextDecoder().decode(files[f.name]), bytes: f.bytes })));
      if (!live()) return;
      brok.model = model; brok.state = 'ready'; brok.hot = null;
      askMark(); askTell(); dirty = true;
      chime('ready', 0);
      if (mode === 'ask' && PRESS === 'CLICK') focusField();
    } catch (e) {
      failed = true;
      if (!live()) return;
      clearTimeout(brok.timer); brok.timer = 0; brok.queue.length = 0;
      for (const c of brok.cells) if (c.state === 'wait') c.state = c === e.cell ? 'bad' : 'none';
      const what = e.cell ? 'PIECE ' + e.cell.n : brok.O ? 'THE MANIFEST' : 'THE ENGINE';
      brok.state = 'error';
      brok.why = e.kind === 'hash' ? what.replace(/^THE /, '') + ' FAILED ITS SHA-256' : e.kind === 'load' || e.kind === 'engine' ? what + ' DID NOT LOAD' : 'THE MODEL DID NOT UNPACK';
      brok.news = e.kind === 'hash' ? 'NOTHING RUNS UNLESS EVERY PIECE MATCHES' : 'THE SITE DID NOT ANSWER. TRY AGAIN';
      askMark(); askTell(); dirty = true;
      chime('bad', 0);
    }
  }

  // ---- a reply -----------------------------------------------------------------------------------------
  // The inscribed page's own steps: a question starts the model on the opening words of the canon sentence
  // that fits it best, a sentence start runs as typed, and every sentence of the reply is then looked for
  // in the canon, word for word.
  function submit(q) {
    q = q.replace(/\s+/g, ' ').trim();
    if (!q || !brok.model) return;
    const run = ++brok.run;
    if (field) field.value = '';
    brok.hot = null;
    play('ask');
    brok.pending = brok.pending.then(() => (run === brok.run ? reply(run, q) : null)).catch(() => {
      if (run !== brok.run) return;
      brok.over = true; brok.parts = brok.parts || []; brok.why = 'THE MODEL STOPPED'; dirty = true;
    });
  }
  async function reply(run, q) {
    const O = brok.O, live = () => run === brok.run, dec = new TextDecoder();
    const hits = brok.canon.search(q, 3);
    const question = /\?\s*$/.test(q) || /^(what|why|how|who|when|where|is|are|can|does|do)\b/i.test(q);
    const lead = (question && brok.canon.lead(q, hits)) || q;
    Object.assign(brok, { state: 'answering', q, lead, text: '', tokens: 0, tps: 0, over: false, stop: false, fast: false, parts: null, stamped: 0, quotes: 0, unver: 0,
      shown: 0, typeAt: now(), scroll: 0, follow: true, why: '' });
    reflow(); askMark(); askTell(); dirty = true; pump();
    let first = 0;
    try {
      await O.generate(brok.model, brok.tok, lead, { steps: STEPS_MAX, temp: TEMP, topp: TOPP, rep: REP, seed: brok.seed, yieldMs: 16 }, (id) => {
        if (!live() || brok.stop) throw ENOUGH;
        const piece = dec.decode(brok.tok.bytes(id), { stream: true });
        if (brok.tokens >= STEPS_MIN && /[.!?]["')\]]*$/.test(brok.text) && /^\s/.test(piece)) throw ENOUGH;
        brok.text += piece; brok.tokens++; document.body.dataset.tokens = String(brok.tokens);
        if (!first) first = now(); else brok.tps = (brok.tokens - 1) / ((now() - first) / 1000);
        reflow(); dirty = true;
      });
    } catch (e) { if (e !== ENOUGH) throw e; }
    if (!live()) return;
    const parts = [];
    let off = 0;
    for (const p of brok.canon.verify(lead + brok.text)) {
      const a = Math.max(0, Math.min(p.text.length, lead.length - off));
      off += p.text.length;
      parts.push({ text: p.text, lead: a, doc: p.doc, kind: p.doc ? 'q' : O.norm(p.text).split(' ').length >= 6 && a < p.text.length ? 'u' : 'p' });
    }
    brok.parts = parts; brok.over = true; brok.stampAt = now();
    askMark(); dirty = true; pump();
  }
  // The name of a canon text on its chip: whole when it fits a row, else cut at a word, and not left ending on a small one.
  function chipName(title) {
    const s = String(title).toUpperCase().replace(/\s+/g, ' ').trim(), room = BODY_COLS - 2;
    if (s.length <= room) return s;
    const cut = s.lastIndexOf(' ', room);
    return (cut > 8 ? s.slice(0, cut) : s.slice(0, room)).replace(/(?: (?:OF|THE|A|AN|AND|TO|IN|ON|FOR|-))+$/, '');
  }
  // The reply as rows of BODY_COLS characters. A word that does not fit starts the next row, a line break
  // in the text starts one too, and runs of spaces show as one. Each character keeps how it is drawn.
  function reflow() {
    const cells = [];
    const add = (s, kind, part) => { for (const ch of s) { const m = ch === '\n' || GLYPH.has(ch) ? ch : PLAIN[ch] !== undefined ? PLAIN[ch] : '?'; for (const c of m) cells.push({ ch: c, kind, part }); } };
    if (!brok.parts) { add(brok.lead, 'lead', -1); add(brok.text, 'text', -1); } else {
      let last = null;
      brok.parts.forEach((p, k) => {
        const done = k < brok.stamped;
        // a chip names the canon text a run of quotes comes from
        if (done && p.doc && p.doc !== last) { add(' ' + chipName(p.doc.title) + ' ', 'chip', k); cells.push({ ch: ' ', kind: 'text', part: k }); }
        if (done) last = p.doc ? p.doc : p.kind === 'u' ? null : last;
        add(p.text.slice(0, p.lead), 'lead', k); add(p.text.slice(p.lead), done ? p.kind : 'text', k);
      });
    }
    const rows = [[]], gap = (c) => c.kind !== 'chip' && (c.ch === ' ' || c.ch === '\n');
    let i = 0, count = 0;
    while (i < cells.length) {
      const row = rows[rows.length - 1], c = cells[i];
      if (c.ch === '\n' && c.kind !== 'chip') { if (row.length) rows.push([]); i++; continue; }
      if (gap(c)) { if (row.length && row.length < BODY_COLS && !gap(row[row.length - 1])) { row.push(c); count++; } i++; continue; }
      let j = i;
      while (j < cells.length && !gap(cells[j])) j++;
      if (row.length && row.length + (j - i) > BODY_COLS) rows.push([]);
      for (; i < j; i++) { if (rows[rows.length - 1].length >= BODY_COLS) rows.push([]); rows[rows.length - 1].push(cells[i]); count++; }
    }
    brok.rows = rows; brok.count = count;
  }
  const lastRow = () => { let n = 0, at = 0; brok.rows.forEach((r, k) => { if (n < brok.shown && r.length) at = k; n += r.length; }); return at; };
  const maxScroll = () => Math.max(0, brok.rows.length - BODY_ROWS);
  function scrollBy(rows) {
    const to = Math.max(0, Math.min(maxScroll(), brok.scroll + rows));
    brok.follow = to >= maxScroll();
    if (to !== brok.scroll) { brok.scroll = to; document.body.dataset.scroll = String(to); dirty = true; }
  }
  // what moves while a reply is written and checked: the text types out, then each sentence gets its mark
  function advance(t) {
    if (brok.state !== 'answering') return;
    if (brok.shown < brok.count) {
      const due = CALM || brok.fast ? brok.count : Math.floor((t - brok.typeAt) * TYPE_CPS / 1000);
      if (due > 0) {
        brok.shown = Math.min(brok.count, brok.shown + due); brok.typeAt = t;
        if (t - brok.blipAt >= BLIP_MS && !CALM) { brok.blipAt = t; chime('blip', 0, brok.shown); }
      }
    } else brok.typeAt = t;
    if (brok.follow) brok.scroll = Math.max(0, lastRow() - BODY_ROWS + 1);
    if (!brok.over || brok.shown < brok.count) return;
    while (brok.stamped < brok.parts.length && (CALM || t - brok.stampAt >= STAMP_MS || brok.parts[brok.stamped].kind === 'p')) {
      const p = brok.parts[brok.stamped++];
      if (p.kind === 'p') continue;
      if (p.kind === 'q') { brok.quotes++; chime('quote', 0, brok.quotes); } else { brok.unver++; chime('doubt', 0); }
      brok.stampAt = t;
      if (!CALM) break;
    }
    reflow();
    brok.shown = brok.count;
    if (brok.follow) brok.scroll = maxScroll();
    if (brok.stamped >= brok.parts.length && (CALM || t - brok.stampAt >= STAMP_MS)) {
      brok.state = 'answered';
      askMark(); askTell();
      chime('told', 0);
    }
  }

  // ---- the screen while Brok is asked ----------------------------------------------------------------
  function button(col, row, words, lit) {
    rect(col * CW - 4, row * CH, (COLS - 1 - col) * CW + 4, CH, lit ? C.l1 : C.acc);
    text(col, row, words, C.ink);
  }
  function tally(row, items, left) {
    const wide = items.reduce((n, it) => n + 2 + it[2].length + 1 + String(it[3]).length, 0) + 3 * (items.length - 1);
    let col = left != null ? left : Math.floor((COLS - wide) / 2);
    for (const [ch, c, word, n] of items) {
      glyph(col * CW, row * CH, ch, c); note(col, row, ch);
      text(col + 2, row, word, C.l5);
      text(col + 3 + word.length, row, String(n), C.l1);
      col += 2 + word.length + 1 + String(n).length + 3;
    }
  }
  const grid = (n) => { const per = 13, pitch = 28, rows = Math.ceil(n / per); return { per, pitch, size: pitch - 2, n, x0: Math.floor((W - (per * pitch - 2)) / 2), y0: 13 * CH + Math.max(0, Math.floor((9 * CH - (rows * pitch - 2)) / 2)) }; };
  // every piece the same way, in the logo's bands: the map before anything is loaded
  function bandMap(n) {
    const g = grid(n);
    for (let i = 0; i < n; i++) {
      const x = g.x0 + (i % g.per) * g.pitch, y = g.y0 + Math.floor(i / g.per) * g.pitch, ink = BANDS[Math.floor(i / g.per) % BANDS.length], label = String(i + 1).padStart(2, '0');
      shade(x, y, g.size, g.size, ink, 1, 0);
      rect(x + 3, y + 5, g.size - 6, g.size - 10, 0);
      frame(x, y, g.size, g.size, ink);
      for (let k = 0; k < label.length; k++) glyph(x + (g.size - label.length * CW) / 2 + k * CW, y + (g.size - CH) / 2, label[k], ink);
    }
  }
  // the pieces while they load: solid once checked, half lit while asked for, a quarter lit before, an outline if the model does not need them
  function loadMap(t) {
    const g = grid(brok.cells.length), move = CALM ? 0 : Math.floor(t / SHIMMER_MS) % 2, blink = CALM || Math.floor(t / (BLINK_MS / 2)) % 2 === 0;
    for (const c of brok.cells) {
      const x = g.x0 + (c.i % g.per) * g.pitch, y = g.y0 + Math.floor(c.i / g.per) * g.pitch, label = String(c.n).padStart(2, '0');
      let ink;
      if (c.state === 'done') {
        const hot = !CALM && t - c.at < LAND_FLASH_MS;
        rect(x, y, g.size, g.size, hot ? C.hot : C.acc);
        if (!hot) { rect(x, y, g.size, 1, C.l1); rect(x, y, 1, g.size, C.l1); rect(x, y + g.size - 1, g.size, 1, C.l5); rect(x + g.size - 1, y, 1, g.size, C.l5); }
        ink = C.ink;
      } else if (c.state === 'wait') { shade(x, y, g.size, g.size, C.l5, 2, move); rect(x + 3, y + 5, g.size - 6, g.size - 10, 0); ink = C.l1; }
      else if (c.state === 'bad') { if (blink) rect(x, y, g.size, g.size, C.hot); frame(x, y, g.size, g.size, C.hot); ink = blink ? C.ink : C.hot; }
      else if (c.state === 'none') { shade(x, y, g.size, g.size, C.l6, 1, 0); rect(x + 3, y + 5, g.size - 6, g.size - 10, 0); ink = C.l5; }
      else { frame(x, y, g.size, g.size, C.dim); ink = C.dim; }
      for (let k = 0; k < label.length; k++) glyph(x + (g.size - label.length * CW) / 2 + k * CW, y + (g.size - CH) / 2, label[k], ink);
    }
    note(1, 13, 'MAP ' + brok.cells.map((c) => ({ done: '#', wait: '+', none: '.', bad: '!', off: '-' }[c.state])).join('').slice(0, COLS - 6));
    note(1, 14, brok.cells.map((c) => ({ done: '#', wait: '+', none: '.', bad: '!', off: '-' }[c.state])).join('').slice(COLS - 6));
  }
  function line(words, hot) {
    glyph(CW, 22 * CH, '»', C.l5);
    text(3, 22, words.slice(0, COLS - 4), hot ? C.l1 : C.l2);
    note(1, 22, '»');
  }
  // the first screen, the loading one and the one that says why it stopped: the tracker's own layout
  function front(t, on) {
    const st = brok.state, n = snap.ready ? snap.n : 65;
    logo();
    rule(8, true);
    if (STILL || st === 'intro') {
      let x = CW;
      for (const ch of 'BROK') { glyph(x, 9 * CH, ch, C.l1, 3); x += CW * 3; }
      note(1, 10, 'BROK');
      const col = Math.ceil(x / CW) + 1;
      text(col, 9, 'A LANGUAGE MODEL ON BITCOIN', C.l2);
      text(col, 10, STILL ? 'ASK IT ABOUT THE CYPHERPUNK CANON' : 'IT RUNS HERE, IN YOUR BROWSER', C.l4);
      if (STILL) text(col, 11, 'IT RUNS HERE, IN YOUR BROWSER', C.l4); else button(col, 11, '► ' + PRESS + ' TO LOAD IT, 8 MB', on && !CALM);
      const stats = [[WEIGHTS, 'WEIGHTS']].concat(snap.ready ? [[num(snap.total), 'BYTES']] : [], [[String(CANON_TEXTS), 'TEXTS']]);
      let at = Math.floor((COLS - stats.reduce((k, p) => k + p[0].length + 1 + p[1].length, 2 * (stats.length - 1))) / 2);
      for (const [k, word] of stats) { text(at, 12, k, C.l1); text(at + k.length + 1, 12, word, C.l5); at += k.length + 1 + word.length + 2; }
      bandMap(n);
      const turn = Math.floor((t - born) / FACT_MS);
      line(STILL ? 'TYPE A QUESTION. THE ANSWER IS MADE HERE.' : turn % 2 ? ASK_FACTS[(turn >> 1) % ASK_FACTS.length] : PRESS + ' TO LOAD BROK AND ASK IT');
      return;
    }
    const col = count({ ready: !!brok.want, done: brok.checked, n: brok.want }) + 1;
    if (st === 'error') {
      text(col, 9, 'STOPPED', C.l5);
      text(col, 10, brok.why.slice(0, COLS - 1 - col), C.l1);
      button(col, 11, '► ' + PRESS + ' TO TRY AGAIN', on && !CALM);
    } else {
      const words = st === 'unpack' ? 'UNPACKING ' + WEIGHTS + ' WEIGHTS' : 'SHA-256 AGAINST THE MANIFEST';
      text(col, 9, 'PIECES CHECKED', C.l5);
      text(col, 10, words, C.l2);
      if (on && !CALM) glyph((col + words.length) * CW, 10 * CH, '█', C.acc);
      meter(col, 11, { total: brok.total, bytes: brok.bytes, pieces: brok.cells.filter((c) => c.state === 'wait') });
    }
    const of = (state) => brok.cells.filter((c) => c.state === state).length;
    tally(12, [['█', C.acc, 'CHECKED', brok.checked], ['▒', C.l5, 'LOADING', of('wait')], ['░', C.l6, 'TO COME', brok.want ? brok.want - brok.checked - of('wait') : 0]]);
    if (brok.cells.length) loadMap(t); else bandMap(n);
    line(brok.news, st === 'error');
  }
  // the line the viewer types on. The field itself is a real one laid over these two rows, so a phone
  // shows its keyboard; what it holds is drawn here, in the screen's own glyphs.
  function promptRows(on) {
    const asked = brok.state !== 'ready', v = field ? field.value : '', focus = !!field && document.activeElement === field;
    const shows = (s) => { let out = ''; for (const ch of s) out += GLYPH.has(ch) ? ch : PLAIN[ch] !== undefined ? PLAIN[ch] : '?'; return out; };
    text(1, 2, asked ? ('» ' + shows(brok.q)).slice(0, COLS - 2) : 'ASK THE CANON, OR START A SENTENCE', asked ? C.l2 : C.l5);
    glyph(CW, 3 * CH, '>', C.acc); note(1, 3, '>');
    if (!v && !focus) { text(3, 3, asked ? 'ASK ANOTHER' : PRESS + ' HERE AND TYPE', C.l6); return; }
    let caret = v.length;
    try { if (focus && field.selectionStart != null) caret = field.selectionStart; } catch (e) { /* a field that keeps its caret to itself */ }
    const from = Math.max(0, Math.min(caret - FIELD_COLS + 1, v.length - FIELD_COLS + 1)), seen = shows(v.slice(from, from + FIELD_COLS));
    text(3, 3, seen, C.hot);
    if (focus && (on || CALM) && brok.state !== 'answering') { rect((3 + caret - from) * CW, 3 * CH, CW, CH, C.acc); if (caret < v.length) glyph((3 + caret - from) * CW, 3 * CH, shows(v[caret]), C.ink); }
  }
  function examples() {
    text(1, BODY_ROW, 'OR ' + PRESS + ' ONE OF THESE', C.l5);
    EXAMPLES.forEach((q, k) => {
      const row = BODY_ROW + 2 + 2 * k, hot = brok.hot === k;
      if (hot) rect(0, row * CH - 3, W, CH + 6, C.acc);
      glyph(CW, row * CH, '►', hot ? C.ink : C.acc);
      text(3, row, q, hot ? C.ink : C.l1);
      note(1, row, '►');
    });
  }
  function body(t) {
    let n = 0, end = null;
    const flash = brok.state === 'answering' && brok.over && !CALM && t - brok.stampAt < STAMP_FLASH_MS ? brok.stamped - 1 : -2;
    brok.rows.forEach((cells, r) => {
      const y = BODY_ROW + r - brok.scroll, inside = y >= BODY_ROW && y < BODY_ROW + BODY_ROWS;
      let said = '';
      cells.forEach((c, k) => {
        if (n++ >= brok.shown) return;
        end = { col: 1 + k + 1, row: y, inside };
        if (!inside) return;
        if (c.kind === 'chip') rect((1 + k) * CW, y * CH, CW, CH, C.acc);
        glyph((1 + k) * CW, y * CH, c.ch, c.part === flash && c.kind === 'q' ? C.hot : INK[c.kind]);
        said += c.ch;
      });
      if (inside && said) note(1, y, said);
    });
    if (brok.state === 'answering' && !brok.over && !CALM && Math.floor(t / (BLINK_MS / 2)) % 2 === 0) {
      const at = end && end.inside ? (end.col < COLS - 1 ? end : { col: 1, row: end.row + 1 }) : end ? null : { col: 1, row: BODY_ROW };
      if (at && at.row < BODY_ROW + BODY_ROWS) glyph(at.col * CW, at.row * CH, '█', C.acc);
    }
    if (brok.scroll > 0) text(COLS - 1, BODY_ROW, '▲', C.acc);
    if (brok.scroll < maxScroll()) text(COLS - 1, BODY_ROW + BODY_ROWS - 1, '▼', C.acc);
  }
  function askScreen(t) {
    const on = CALM || Math.floor(t / BLINK_MS) % 2 === 0, st = brok.state, link = $('go');
    const goal = STILL ? { href: SITE + 'ask', words: 'ASK BROK ►', say: 'Ask Brok' } : target(snap);
    advance(t);
    clear();
    bar(0, 'ORDINANCE // BROK', STILL ? 'ON BITCOIN ●' : '◄ TRACKER ');
    if (AudioMaker) text(SWITCH_COL, 0, '♪ ' + (soundOn ? 'ON' : 'OFF'), C.ink);
    rule(1, false);
    if (STILL || !prompting()) front(t, on);
    else {
      promptRows(on);
      rule(4, true);
      if (st === 'ready') {
        examples();
        text(1, 21, brok.want + ' PIECES CHECKED  ' + WEIGHTS + ' WEIGHTS', C.l5);
        line(ASK_FACTS[Math.floor((t - born) / FACT_MS) % ASK_FACTS.length]);
      } else {
        body(t);
        if (st === 'answering' && !brok.over) { text(1, 21, 'WRITING  ' + brok.tokens + ' TOKENS', C.l5); line(PRESS + ' TO SEE IT ALL AT ONCE'); }
        else {
          tally(21, [['█', C.l1, 'CANON QUOTE', brok.quotes], ['░', C.l5, 'UNVERIFIED', brok.unver]], 1);
          if (brok.tps) text(COLS - 1 - (Math.round(brok.tps) + ' TOK/S').length, 21, Math.round(brok.tps) + ' TOK/S', C.l5);
          if (st === 'answering') line('LOOKING FOR EACH SENTENCE IN THE CANON');
          else { rect(CW - 2, 22 * CH, 13 * CW + 4, CH, brok.hot === 'more' ? C.l1 : C.acc); text(1, 22, ' ◄ QUESTIONS ', C.ink); if (brok.why) text(16, 22, brok.why, C.l1); else if (maxScroll()) text(16, 22, 'SCROLL FOR THE REST', C.l5); }
        }
      }
    }
    bar(23, STILL ? 'brok.agenc.ag/ask' : 'brok.agenc.ag', goal.words, barHot);
    if (link.href !== goal.href) link.href = goal.href;
    if (link.getAttribute('aria-label') !== goal.say) link.setAttribute('aria-label', goal.say);
  }

  // ---- the viewer's hands while Brok is asked ----------------------------------------------------------
  const onBack = (at) => at.y < CH + 12 && at.x >= (COLS - 12) * CW;
  const inBody = (at) => at.y >= BODY_ROW * CH && at.y < (BODY_ROW + BODY_ROWS) * CH;
  const onMore = (at) => brok.state === 'answered' && at.y >= 21.5 * CH && at.y < 23 * CH && at.x < 15 * CW;
  function exampleAt(at) {
    const k = Math.floor((at.y / CH - (BODY_ROW + 1.5)) / 2);
    return brok.state === 'ready' && at.y / CH >= BODY_ROW + 1.5 && k < EXAMPLES.length ? k : null;
  }
  function toList() { brok.state = 'ready'; brok.q = ''; brok.hot = null; brok.why = ''; askMark(); askTell(); dirty = true; }
  function askPress(at) {
    const st = brok.state, onLogo = at.y >= LOGO_ROW * CH && at.y < (LOGO_ROW + LOGO.length) * CH;
    touched = true; lastTouch = now();
    if (onSwitch(at)) { setSound(!soundOn); return; }
    if (onBack(at)) { wake(); leaveAsk(); return; }
    if (!prompting()) {
      if (onLogo) play('logo');
      else if ((st === 'intro' || st === 'error') && at.y >= 9 * CH && at.y < 23 * CH) { play('load'); loadBrok(); }
      else wake();
      return;
    }
    const k = exampleAt(at);
    if (k != null) { submit(EXAMPLES[k]); if (PRESS === 'CLICK') focusField(); return; }
    wake();
    if (onMore(at)) toList();
    else if (st === 'answering' && inBody(at)) brok.fast = true;
    else if (st === 'answered' && inBody(at) && at.x >= (COLS - 3) * CW && maxScroll()) scrollBy(at.y < (BODY_ROW + BODY_ROWS / 2) * CH ? 2 - BODY_ROWS : BODY_ROWS - 2);
    if (PRESS === 'CLICK') focusField();
  }
  function askHover(at) {
    const k = exampleAt(at), hot = k != null ? k : onMore(at) ? 'more' : null;
    cv.classList.toggle('hand', hot != null || onSwitch(at) || onBack(at) || ((brok.state === 'intro' || brok.state === 'error') && at.y >= 9 * CH && at.y < 23 * CH));
    if (hot !== brok.hot) { brok.hot = hot; dirty = true; }
  }
  function askEscape() {
    if (brok.state === 'answering') { brok.stop = true; brok.fast = true; }
    else if (brok.state === 'answered') toList();
  }
  // keys while the field holds the keyboard: Enter asks, Escape stops or goes back, the arrows pick a question or scroll
  function fieldKey(e) {
    const st = brok.state, v = field ? field.value : '';
    if (e.key === 'Enter') {
      if (e.isComposing) return false;
      if (v.trim()) { if (PRESS === 'TAP') field.blur(); submit(v); } else if (st === 'ready' && typeof brok.hot === 'number') submit(EXAMPLES[brok.hot]);
    } else if (e.key === 'Escape') askEscape();
    else if (st === 'ready' && !v && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const step = e.key === 'ArrowDown' ? 1 : -1, n = EXAMPLES.length;
      brok.hot = typeof brok.hot === 'number' ? (brok.hot + step + n) % n : step > 0 ? 0 : n - 1;
      play('piece', 26 + brok.hot * 2, 'none', true);
    } else if (st !== 'ready' && { ArrowDown: 1, ArrowUp: 1, PageDown: 1, PageUp: 1 }[e.key]) scrollBy({ ArrowDown: 1, ArrowUp: -1, PageDown: BODY_ROWS - 2, PageUp: 2 - BODY_ROWS }[e.key]);
    else return false;
    return true;
  }
  // keys while the screen itself holds the keyboard
  function askKey(e) {
    const st = brok.state;
    if (!prompting()) {
      if ((e.key === 'Enter' || e.key === ' ') && (st === 'intro' || st === 'error')) { play('load'); loadBrok(); }
      else if (e.key === 'm' || e.key === 'M') setSound(!soundOn);
      else if (e.key === 'Escape') leaveAsk();
      else return false;
      return true;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { if (field.value.length < field.maxLength) field.value += e.key; focusField(); return true; }
    const used = fieldKey(e);
    if (used) focusField();
    return used;
  }

  // ---- the first second: the screen types itself in, then the tracker wipes down over it ---------------
  const BOOT = () => [mode === 'ask' ? 'ORDINANCE BROK' : 'ORDINANCE TRACKER', 'AGENC 2026', '', 'SCREEN ........... ' + COLS + ' X ' + ROWS,
    'PIECES ........... ' + (snap.ready ? snap.n : '..'), 'CHAIN ............ BITCOIN MAINNET', 'MODEL ............ BROK' + (snap.version ? ' v' + snap.version : ''),
    'SOUND ............ ' + (soundOn ? 'AT YOUR FIRST ' + PRESS : 'OFF'), '', 'READY.'];
  const bootChars = BOOT().join('\n').length, bootMs = Math.ceil(bootChars / BOOT_PER_FRAME) * FRAME_MS + BOOT_HOLD_MS;
  function boot(t) {
    clear();
    let left = Math.floor((t - born) / FRAME_MS + 1) * BOOT_PER_FRAME, row = 1, col = 2;
    for (const line of BOOT()) {
      const part = line.slice(0, Math.max(0, left));
      text(2, row, part, row === 1 ? C.l1 : C.l2);
      left -= line.length + 1;
      col = 2 + part.length;
      if (left < 0) break;
      row++; col = 2;
    }
    if (Math.floor(t / (BLINK_MS / 2)) % 2 === 0) glyph(col * CW, row * CH, '█', C.acc);
  }
  function paint(t) {
    const age = t - born;
    if (!CALM && age < bootMs) { boot(t); show(); return; }
    if (mode === 'ask') askScreen(t);
    else if (STILL && snap.ready) { poster(snap); show(); return; }
    else main(t, snap);
    if (!CALM && age < bootMs + WIPE_MS) {          // the rows below the wipe are still dark
      const row = Math.floor((age - bootMs) / WIPE_MS * ROWS) + 1;
      rect(0, row * CH, W, H - row * CH, 0);
      for (let r = row; r < ROWS; r++) lines[r] = ' '.repeat(COLS);
      if (row < ROWS) rect(0, row * CH, W, 2, C.l1);
    }
    show();
  }

  // ---- the viewer's hands ------------------------------------------------------------------------------
  // where on the 384 x 384 screen a pointer is
  function spot(e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height };
  }
  function pieceAt(at) {
    if (!geo) return null;
    const x = at.x - geo.x0, y = at.y - geo.y0;
    if (x < 0 || y < 0 || x % geo.pitch >= geo.size || y % geo.pitch >= geo.size) return null;
    const i = Math.floor(y / geo.pitch) * geo.per + Math.floor(x / geo.pitch);
    return Math.floor(x / geo.pitch) < geo.per && i < geo.n ? i : null;
  }
  const onSwitch = (at) => !!AudioMaker && at.y < CH + 12 && at.x >= (SWITCH_COL - 1) * CW && at.x < (SWITCH_COL + 7) * CW;
  function pick(i, quick) {
    picked = i; pressed = { i, at: now() };
    play('piece', i, snap.pieces[i].state, quick);
    tell();
  }
  // the count, pressed: every piece a block holds, low to high
  function replay() {
    const held = snap.pieces.map((p, i) => (p.state === 'done' ? i : -1)).filter((i) => i >= 0);
    if (!held.length) { play('none'); return; }
    play('run', held);
    if (!CALM) held.forEach((i, k) => setTimeout(() => { pressed = { i, at: now() }; dirty = true; }, k * RUN_GAP * 1000));
  }
  function press(e) {
    const at = spot(e), i = pieceAt(at);
    if (mode === 'ask') { askPress(at); dirty = true; tick(); return; }
    touched = true; lastTouch = now();
    if (onSwitch(at)) setSound(!soundOn);
    else if (i != null) pick(i, false);
    else if (at.y >= LOGO_ROW * CH && at.y < (LOGO_ROW + LOGO.length) * CH) play('logo');
    else if (at.y >= 9 * CH && at.y < 12 * CH && at.x < countCol * CW) replay();
    else if (onAsk(at)) { play('ask'); enterAsk(); }
    else { picked = null; wake(); tell(); }
    dirty = true; tick();
  }
  function listen() {
    let dragging = false, taken = false, grip = null;
    cv.addEventListener('pointerdown', (e) => {
      taken = false;
      grip = e.pointerType === 'touch' && mode === 'ask' ? { y: e.clientY, scroll: brok.scroll, moved: false } : null;      // a finger on a reply drags it
      if (e.pointerType === 'touch' || e.button !== 0) return;      // a finger may be scrolling the page: its tap arrives as a click
      taken = true; dragging = true;
      press(e);
    });
    cv.addEventListener('click', (e) => { if (taken) taken = false; else if (grip && grip.moved) grip = null; else press(e); });
    // a click on the screen must not take the keyboard from the field Brok is asked on
    cv.addEventListener('mousedown', (e) => { if (mode === 'ask' && prompting() && document.activeElement === field) e.preventDefault(); });
    cv.addEventListener('wheel', (e) => { if (mode !== 'ask' || brok.state === 'ready' || !maxScroll()) return; e.preventDefault(); scrollBy(e.deltaY > 0 ? 2 : -2); tick(); }, { passive: false });
    cv.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        if (!grip || mode !== 'ask' || brok.state === 'ready') return;
        const rowPx = cv.getBoundingClientRect().height / ROWS, by = grip.y - e.clientY;
        if (Math.abs(by) > rowPx / 2) grip.moved = true;
        if (grip.moved && maxScroll()) { scrollBy(grip.scroll + Math.round(by / rowPx) - brok.scroll); tick(); }
        return;
      }
      const at = spot(e), i = pieceAt(at);
      lastTouch = now();
      if (mode === 'ask') { askHover(at); if (dirty) tick(); return; }
      if (onAsk(at) !== askHot) { askHot = !askHot; dirty = true; }
      if (dragging && (e.buttons & 1) && i != null && i !== picked) { touched = true; pick(i, true); dirty = true; }      // dragged across the map: each piece sounds as the pointer enters it
      cv.classList.toggle('hand', i != null || onSwitch(at) || askHot);
      if (i !== hover) { hover = i; dirty = true; }
      if (dirty) tick();
    });
    const letGo = () => { dragging = false; };
    cv.addEventListener('pointerup', letGo);
    cv.addEventListener('pointercancel', letGo);
    cv.addEventListener('pointerleave', () => {
      dragging = false; cv.classList.remove('hand');
      if (hover != null || askHot || brok.hot != null) { hover = null; askHot = false; brok.hot = null; dirty = true; tick(); }
    });
    cv.addEventListener('keydown', (e) => {
      if (mode === 'ask') { if (!askKey(e)) return; e.preventDefault(); touched = true; lastTouch = now(); dirty = true; tick(); return; }
      const n = snap.pieces.length, step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: geo ? geo.per : 0, ArrowUp: geo ? -geo.per : 0 }[e.key];
      if (step && n) { const to = picked == null ? 0 : picked + step; pick(to < 0 || to >= n ? picked : to, false); }
      else if ((e.key === 'Enter' || e.key === ' ') && picked != null) pick(picked, false);
      else if (e.key === 'Escape') { picked = null; tell(); }
      else if (e.key === 'm' || e.key === 'M') setSound(!soundOn);
      else if ((e.key === 'a' || e.key === 'A') && canAsk(snap)) { play('ask'); enterAsk(); }
      else return;
      e.preventDefault();
      touched = true; lastTouch = now(); dirty = true; tick();
    });
    if (field) {
      field.addEventListener('input', () => { touched = true; lastTouch = now(); brok.hot = null; dirty = true; tick(); });
      field.addEventListener('keydown', (e) => { if (!fieldKey(e)) return; e.preventDefault(); dirty = true; tick(); });
      field.addEventListener('focus', () => { wake(); dirty = true; tick(); });
      for (const what of ['blur', 'keyup', 'pointerup', 'select']) field.addEventListener(what, () => { dirty = true; tick(); });
    }
    const link = $('go'), heat = (hot) => () => { barHot = hot; dirty = true; tick(); };
    link.addEventListener('pointerenter', heat(true)); link.addEventListener('pointerleave', heat(false));
    link.addEventListener('focus', heat(true)); link.addEventListener('blur', heat(false));
  }

  // ---- what moves, and when the screen is drawn again -------------------------------------------------
  let last = '', inView = true;       // a frame scrolled out of sight draws nothing
  function tick() {
    if (document.hidden || !inView) return;
    fit();
    const t = now(), age = t - born, s = snap;
    if (mode === 'ask') {              // Brok's screen: drawn when something on it changed, and on every look while a reply is written
      let caret = '';
      if (field && !field.hidden) { try { caret = field.value + '~' + (document.activeElement === field) + '~' + field.selectionStart; } catch (e) { caret = field.value; } }
      const sigA = STILL ? 'still' + s.ready : ['ask', brok.state, age < bootMs + WIPE_MS ? Math.floor(age / FRAME_MS) : 'up', Math.floor(t / (BLINK_MS / 2)), Math.floor((t - born) / FACT_MS), brok.checked, brok.scroll, brok.hot, barHot, soundOn, caret].join('#');
      if (!dirty && sigA === last && brok.state !== 'answering') return;
      last = sigA; dirty = false;
      paint(t);
      return;
    }
    if (picked != null && t - lastTouch > HOLD_MS) { picked = null; tell(); dirty = true; }
    const moving = CALM ? '' : [age < bootMs + WIPE_MS ? Math.floor(age / FRAME_MS) : 'up', Math.floor(t / BLINK_MS),
      s.wait ? Math.floor(t / SHIMMER_MS) : '', flashes.size ? Math.floor(t / FLASH_STEP_MS) : '', Math.floor((t - born) / FACT_MS),
      s.n - s.done - s.wait ? Math.floor(t / SCAN_MS) : '', pressed && t - pressed.at < PRESS_MS + FRAME_MS ? Math.floor(t / FRAME_MS) : '',
      events.length, typedText.length && t - typedAt < (typedText.length / TYPE_PER_FRAME + 2) * FRAME_MS ? Math.floor(t / FRAME_MS) : ''].join('|');
    const sig = [moving, hover, picked, barHot, soundOn, askHot, CALM && !STILL ? Math.floor((t - born) / FACT_MS) : ''].join('#');
    if (!dirty && sig === last) return;
    last = sig; dirty = false;
    paint(t);
  }

  // while pieces land or a reply is written the screen is drawn on every frame the browser shows
  let pumping = false;
  function pump() {
    if (pumping || CALM) return;
    pumping = true;
    const step = () => {
      if (mode !== 'ask' || document.hidden || !inView || !['loading', 'unpack', 'answering'].includes(brok.state)) { pumping = false; return; }
      dirty = true; tick();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  window.addEventListener('resize', () => { dirty = true; tick(); });
  document.addEventListener('visibilitychange', () => { dirty = true; tick(); pump(); });
  if (window.IntersectionObserver) new IntersectionObserver((seen) => { inView = seen[seen.length - 1].isIntersecting; if (inView) { dirty = true; tick(); pump(); } }).observe(cv);
  if (STILL) document.body.classList.add('still'); else listen();
  mark();
  askMark();
  if (mode === 'ask') { askTell(); retitle(); }
  setInterval(tick, FRAME_MS);
  tick();
})();
