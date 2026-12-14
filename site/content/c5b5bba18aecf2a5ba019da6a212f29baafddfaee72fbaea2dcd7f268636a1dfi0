/* Ordinance engine: SHA-256, byte-level BPE, the ORDW v2 transformer, sampler, canon search.
   Arithmetic contract (SPEC.txt section 6, shared with ordinance.c): vectors live in
   Float32Array; every sum, product and Math call runs in double and rounds to float32
   when it is stored. */
(function (root) {
  'use strict';

  // ---------- SHA-256 (pure JS, no platform crypto needed) ----------
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  function sha256(bytes) {
    const n = bytes.length, total = ((n + 9 + 63) >> 6) << 6;
    const m = new Uint8Array(total);
    m.set(bytes);
    m[n] = 0x80;
    const bits = n * 8, dv = new DataView(m.buffer);
    dv.setUint32(total - 8, Math.floor(bits / 4294967296));
    dv.setUint32(total - 4, bits >>> 0);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const W = new Uint32Array(64);
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + 4 * i);
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    let hex = '';
    for (let i = 0; i < 8; i++) hex += H[i].toString(16).padStart(8, '0');
    return hex;
  }

  // ---------- tokenizer (ORDT v1) ----------
  class Tokenizer {
    constructor(buf) {
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      if (String.fromCharCode(buf[0], buf[1], buf[2], buf[3]) !== 'ORDT') throw new Error('not an ORDT file');
      if (dv.getUint32(4, true) !== 1) throw new Error('not ORDT version 1');
      const n = dv.getUint32(8, true);
      if (buf.length !== 12 + 4 * n) throw new Error('the tokenizer file has the wrong length');
      this.nMerges = n;
      this.eot = 256 + n;
      this.vocabSize = 257 + n;
      this.rank = new Map();
      this.vocab = new Array(this.vocabSize);
      for (let i = 0; i < 256; i++) this.vocab[i] = Uint8Array.of(i);
      for (let m = 0; m < n; m++) {
        const a = dv.getUint16(12 + 4 * m, true), b = dv.getUint16(14 + 4 * m, true);
        this.rank.set(a * 65536 + b, m);
        const va = this.vocab[a], vb = this.vocab[b], v = new Uint8Array(va.length + vb.length);
        v.set(va); v.set(vb, va.length);
        this.vocab[256 + m] = v;
      }
      this.vocab[this.eot] = new Uint8Array(0);
    }
    encode(text) {
      let ids = Array.from(new TextEncoder().encode(text));
      for (;;) {
        let best = -1, bi = -1;
        for (let i = 0; i + 1 < ids.length; i++) {
          const r = this.rank.get(ids[i] * 65536 + ids[i + 1]);
          if (r !== undefined && (best < 0 || r < best)) { best = r; bi = i; }
        }
        if (best < 0) break;
        const a = ids[bi], b = ids[bi + 1], out = [];
        for (let i = 0; i < ids.length; i++) {
          if (i + 1 < ids.length && ids[i] === a && ids[i + 1] === b) { out.push(256 + best); i++; }
          else out.push(ids[i]);
        }
        ids = out;
      }
      return ids;
    }
    bytes(id) { return this.vocab[id]; }
    decode(ids) {
      const parts = ids.map((i) => this.vocab[i]);
      const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return new TextDecoder().decode(out);
    }
  }

  // ---------- model (ORDW v2) ----------
  const CODE_MAX_BITS = 15, CODE_MAX_SYMBOLS = 255;

  // reads a file's little-endian fields in order
  class Reader {
    constructor(buf) {
      this.buf = buf;
      this.dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      this.pos = 0;
    }
    take(n) {
      if (n > this.buf.length - this.pos) throw new Error('the file is cut short');
      this.pos += n;
      return this.pos - n;
    }
    u32() { return this.dv.getUint32(this.take(4), true); }
    f32() { return this.dv.getFloat32(this.take(4), true); }
    bytes(n) { const p = this.take(n); return this.buf.subarray(p, p + n); }
    floats(n) {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = this.f32();
      return out;
    }
  }

  // The canonical prefix code with these code lengths, as a lookup from the next
  // CODE_MAX_BITS bits to (code length << 8 | symbol). Codes run in order of length,
  // then of symbol. ordinance.c reads the same code one bit at a time.
  function codeTable(lengths) {
    const table = new Uint16Array(1 << CODE_MAX_BITS);
    let code = 0;
    for (let len = 1; len <= CODE_MAX_BITS; len++) {
      for (let sym = 0; sym < lengths.length; sym++) {
        if (lengths[sym] > CODE_MAX_BITS) throw new Error('a code is too long');
        if (lengths[sym] !== len) continue;
        if (code >> len) throw new Error('more codes than a prefix code holds');
        const span = 1 << (CODE_MAX_BITS - len);
        table.fill((len << 8) | sym, code * span, (code + 1) * span);
        code++;
      }
      code <<= 1;
    }
    return table;
  }

  // A matrix of n values: float32 step, uint32 zero symbol, uint32 symbol count, one code
  // length per symbol, uint32 byte count, then n codes, high bit of each byte first.
  // Value = (symbol - zero) * step.
  function readMatrix(r, n) {
    const step = r.f32(), zero = r.u32(), nSym = r.u32();
    if (nSym > CODE_MAX_SYMBOLS || zero >= nSym) throw new Error('bad symbol count');
    const table = codeTable(r.bytes(nSym));
    const bits = r.bytes(r.u32()), out = new Float32Array(n);
    let acc = 0, have = 0, at = 0;
    for (let i = 0; i < n; i++) {
      while (have <= 24) { acc = (acc << 8) | (at < bits.length ? bits[at] : 0); at++; have += 8; }
      const entry = table[(acc >>> (have - CODE_MAX_BITS)) & 0x7fff];
      if (!entry) throw new Error('bad code in a matrix');
      have -= entry >> 8;
      out[i] = ((entry & 255) - zero) * step;
    }
    const left = bits.length * 8 - (at * 8 - have);
    if (left < 0 || left >= 8) throw new Error('a matrix has the wrong number of bits');
    return out;
  }

  function rmsnorm(o, x, w, n, eps) {
    let ss = 0;
    for (let j = 0; j < n; j++) ss += x[j] * x[j];
    const inv = 1 / Math.sqrt(ss / n + eps);
    for (let j = 0; j < n; j++) o[j] = w[j] * (inv * x[j]);
  }
  function matmul(o, x, w, n, d) {
    for (let i = 0; i < d; i++) {
      const r = i * n;
      let s = 0;
      for (let j = 0; j < n; j++) s += w[r + j] * x[j];
      o[i] = s;
    }
  }
  function rope(vec, pos, nh, hd, theta) {
    for (let h = 0; h < nh; h++) {
      for (let i = 0; i < hd; i += 2) {
        const freq = 1 / Math.pow(theta, i / hd);
        const a = pos * freq, c = Math.cos(a), s = Math.sin(a);
        const v0 = vec[h * hd + i], v1 = vec[h * hd + i + 1];
        vec[h * hd + i] = v0 * c - v1 * s;
        vec[h * hd + i + 1] = v0 * s + v1 * c;
      }
    }
  }

  class Model {
    constructor(buf) {
      const r = new Reader(buf);
      if (String.fromCharCode(...r.bytes(4)) !== 'ORDW') throw new Error('not an ORDW file');
      if (r.u32() !== 2) throw new Error('not ORDW version 2');
      const c = this.config = { dim: r.u32(), hidden: r.u32(), nLayers: r.u32(), nHeads: r.u32(), vocab: r.u32(), seqLen: r.u32(),
        eps: r.f32(), theta: r.f32() };
      const D = c.dim, H = c.hidden;
      this.tok = readMatrix(r, c.vocab * D);
      this.layers = [];
      for (let l = 0; l < c.nLayers; l++) {
        const L = { attnNorm: r.floats(D), wq: readMatrix(r, D * D), wk: readMatrix(r, D * D), wv: readMatrix(r, D * D), wo: readMatrix(r, D * D) };
        L.ffnNorm = r.floats(D); L.w1 = readMatrix(r, H * D); L.w2 = readMatrix(r, D * H); L.w3 = readMatrix(r, H * D);
        L.kc = new Float32Array(c.seqLen * D); L.vc = new Float32Array(c.seqLen * D);
        this.layers.push(L);
      }
      this.norm = r.floats(D);
      if (r.pos !== buf.length) throw new Error('bytes left over after the last tensor');
      this.params = c.vocab * D + c.nLayers * (2 * D + 4 * D * D + 3 * H * D) + D;
      this.x = new Float32Array(D); this.xb = new Float32Array(D); this.xb2 = new Float32Array(D);
      this.q = new Float32Array(D); this.k = new Float32Array(D); this.v = new Float32Array(D);
      this.hb = new Float32Array(H); this.hb2 = new Float32Array(H);
      this.att = new Float32Array(c.seqLen); this.logits = new Float32Array(c.vocab);
    }

    forward(token, pos) {
      const c = this.config, D = c.dim, H = c.hidden, nh = c.nHeads, hd = D / nh;
      const { x, xb, xb2, q, k, v, hb, hb2, att } = this;
      x.set(this.tok.subarray(token * D, token * D + D));
      for (const L of this.layers) {
        rmsnorm(xb, x, L.attnNorm, D, c.eps);
        matmul(q, xb, L.wq, D, D); matmul(k, xb, L.wk, D, D); matmul(v, xb, L.wv, D, D);
        rope(q, pos, nh, hd, c.theta); rope(k, pos, nh, hd, c.theta);
        L.kc.set(k, pos * D); L.vc.set(v, pos * D);
        for (let h = 0; h < nh; h++) {
          const qo = h * hd;
          let mx = -Infinity;
          for (let t = 0; t <= pos; t++) {
            const ko = t * D + qo;
            let s = 0;
            for (let i = 0; i < hd; i++) s += q[qo + i] * L.kc[ko + i];
            att[t] = s / Math.sqrt(hd);
            if (att[t] > mx) mx = att[t];
          }
          let sum = 0;
          for (let t = 0; t <= pos; t++) { att[t] = Math.exp(att[t] - mx); sum += att[t]; }
          for (let t = 0; t <= pos; t++) att[t] = att[t] / sum;
          for (let i = 0; i < hd; i++) {
            let s = 0;
            for (let t = 0; t <= pos; t++) s += att[t] * L.vc[t * D + qo + i];
            xb[qo + i] = s;
          }
        }
        matmul(xb2, xb, L.wo, D, D);
        for (let i = 0; i < D; i++) x[i] = x[i] + xb2[i];
        rmsnorm(xb, x, L.ffnNorm, D, c.eps);
        matmul(hb, xb, L.w1, D, H); matmul(hb2, xb, L.w3, D, H);
        for (let i = 0; i < H; i++) { const a = hb[i]; hb[i] = (a / (1 + Math.exp(-a))) * hb2[i]; }
        matmul(xb2, hb, L.w2, H, D);
        for (let i = 0; i < D; i++) x[i] = x[i] + xb2[i];
      }
      rmsnorm(xb, x, this.norm, D, c.eps);
      matmul(this.logits, xb, this.tok, D, c.vocab);
      return this.logits;
    }
  }

  // ---------- sampling: mulberry32, temperature, nucleus ----------
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function sample(logits, temp, topp, rnd) {
    const V = logits.length;
    let best = 0;
    for (let i = 1; i < V; i++) if (logits[i] > logits[best]) best = i;
    if (temp <= 0) return best;
    const mx = logits[best], p = new Float64Array(V);
    let sum = 0;
    for (let i = 0; i < V; i++) { p[i] = Math.exp((logits[i] - mx) / temp); sum += p[i]; }
    if (sum !== sum) throw new Error("the model's scores are not numbers");
    for (let i = 0; i < V; i++) p[i] /= sum;
    const idx = Array.from({ length: V }, (_, i) => i).sort((a, b) => (p[a] !== p[b] ? (p[a] < p[b] ? 1 : -1) : a - b));
    let cum = 0, n = V;
    for (let i = 0; i < V; i++) { cum += p[idx[i]]; if (cum >= topp) { n = i + 1; break; } }
    const r = rnd() * cum;
    let acc = 0;
    for (let i = 0; i < n; i++) { acc += p[idx[i]]; if (r < acc) return idx[i]; }
    return idx[n - 1];
  }

  // repetition penalty, as in ordinance.c: each distinct token among the last 64 of the
  // sequence, <eot> aside, has its score divided by pen when positive, multiplied otherwise
  function penalize(lg, seq, len, pen, eot) {
    if (pen === 1) return;
    const seen = new Set();
    for (let i = Math.max(0, len - 64); i < len; i++) {
      const t = seq[i];
      if (t === eot || seen.has(t)) continue;
      seen.add(t);
      const l = lg[t];
      lg[t] = l > 0 ? l / pen : l * pen;
    }
  }

  // Let the page paint. A message channel has no 4 ms floor, unlike a timer. The channel
  // is made on first use: an open one would keep a Node process alive.
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let channel = null;
  function breathe() {
    if (typeof MessageChannel === 'undefined') return new Promise((r) => setTimeout(r, 0));
    if (!channel) channel = new MessageChannel();
    return new Promise((r) => { channel.port1.onmessage = () => r(); channel.port2.postMessage(0); });
  }

  // generate: the loop of ordinance.c. The sequence is <eot>, then the prompt's tokens. The
  // new tokens reserve room, o.steps of them or half the context if that is less, and a
  // prompt too long for the rest loses tokens from its front.
  // Calls onToken(id) for each new token and yields to the page every o.yieldMs (0 = never).
  async function generate(model, tok, prompt, opts, onToken) {
    const o = Object.assign({ steps: 160, temp: 0.7, topp: 0.9, rep: 1.1, seed: 42, yieldMs: 30 }, opts || {});
    const T = model.config.seqLen, rnd = mulberry32(o.seed), out = [];
    const ids = tok.encode(prompt), reserved = Math.min(o.steps, Math.floor(T / 2));
    const seq = [tok.eot].concat(ids.slice(ids.length - Math.min(ids.length, T - 1 - reserved)));
    const limit = seq.length + o.steps;
    let last = now();
    for (let pos = 0; pos < T && seq.length < limit; pos++) {
      const lg = model.forward(seq[pos], pos);
      if (pos + 1 >= seq.length) {
        penalize(lg, seq, seq.length, o.rep, tok.eot);
        const next = sample(lg, o.temp, o.topp, rnd);
        if (next === tok.eot) break;
        seq.push(next);
        out.push(next);
        if (onToken) onToken(next);
      }
      if (o.yieldMs && now() - last > o.yieldMs) { await breathe(); last = now(); }
    }
    return out;
  }

  // ---------- canon: passages, BM25 search, quote check ----------
  const STOP = new Set('a an and are as at be but by for from has have he her his i if in into is it its me my no not of on or our she so that the their them then there these they this to was we were what when which who will with would you your'.split(' '));
  const words = (s) => (s.toLowerCase().match(/[a-z0-9]+/g) || []);
  const norm = (s) => words(s).join(' ');

  class Canon {
    constructor(docs) {
      this.docs = docs;
      this.passages = [];
      for (const d of docs) {
        const body = d.text.slice(d.text.indexOf('\n\n') + 2);
        d.norm = ' ' + norm(body) + ' ';
        let buf = '';
        const flush = () => { if (buf.trim()) this.passages.push({ doc: d, text: buf.trim() }); buf = ''; };
        for (const para of body.split(/\n\s*\n/)) {
          const p = para.trim();
          if (!p) continue;
          if (p.length > 1100) {
            flush();
            let cur = '';
            for (const s of p.match(/[^.!?]+[.!?]*\s*/g) || [p]) {
              if ((cur + s).length > 700 && cur) { this.passages.push({ doc: d, text: cur.trim() }); cur = ''; }
              cur += s;
            }
            if (cur.trim()) this.passages.push({ doc: d, text: cur.trim() });
            continue;
          }
          buf += (buf ? '\n\n' : '') + p;
          if (buf.length >= 220) flush();
        }
        flush();
      }
      this.df = new Map();
      let total = 0;
      for (const p of this.passages) {
        p.tf = new Map();
        const w = words(p.text).filter((t) => !STOP.has(t));
        p.len = w.length;
        total += w.length;
        for (const t of w) p.tf.set(t, (p.tf.get(t) || 0) + 1);
        for (const t of p.tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
      }
      this.avg = total / Math.max(1, this.passages.length);
    }
    search(query, k = 3) {
      const q = [...new Set(words(query).filter((t) => !STOP.has(t)))];
      const N = this.passages.length, k1 = 1.2, b = 0.75;
      const scored = [];
      for (const p of this.passages) {
        let s = 0;
        for (const t of q) {
          const f = p.tf.get(t);
          if (!f) continue;
          const df = this.df.get(t), idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
          s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * p.len / this.avg));
        }
        if (s > 0) scored.push({ p, s });
      }
      scored.sort((a, b2) => b2.s - a.s);
      return scored.slice(0, k);
    }
    // the opening words of the canon sentence that best fits the query: the sentence in the
    // top passages sharing the most query words (ties go to the better passage, then the
    // earlier sentence); a sentence must start with a capital, digit or quote and run 4+ words
    lead(query, hits, n = 5) {
      const q = new Set(words(query).filter((t) => !STOP.has(t)));
      let best = null, bs = 0;
      for (const h of hits) {
        for (const m of h.p.text.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*["')\]]*\s*/g) || []) {
          const s = m.trim(), w = s.split(' ');
          if (w.length < 4 || !/^["'(A-Z0-9]/.test(s)) continue;
          const sc = new Set(words(s).filter((t) => q.has(t))).size;
          if (sc > bs) { best = w; bs = sc; }
        }
      }
      return best ? best.slice(0, n).join(' ') : '';
    }
    // split model text into sentences; mark the ones found word for word in the canon
    verify(text) {
      const out = [];
      for (const s of text.match(/[^.!?\n]+[.!?]*["')\]]*\s*|\n+/g) || []) {
        const n = norm(s);
        let doc = null;
        if (n.split(' ').length >= 6) doc = this.docs.find((d) => d.norm.includes(' ' + n + ' ')) || null;
        out.push({ text: s, doc });
      }
      return out;
    }
  }

  const api = { sha256, Tokenizer, Model, mulberry32, sample, generate, Canon, norm };
  root.Ordinance = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
