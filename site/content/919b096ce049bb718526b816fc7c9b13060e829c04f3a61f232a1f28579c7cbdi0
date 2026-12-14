// node parity.js tokenizer.ordt [model.ordw] < cases.json  ->  JSON results on stdout
// cases: {"encode": [strings], "greedy": [{"prompt": s, "steps": n}], "sample": [{"prompt", "steps", "temp", "topp", "seed"}],
//         "logits": [prompts]}
const fs = require('fs');
const path = require('path');
const O = require(path.join(__dirname, '..', 'engine.js'));

(async () => {
  const tok = new O.Tokenizer(new Uint8Array(fs.readFileSync(process.argv[2])));
  const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
  const out = { encode: (cases.encode || []).map((s) => tok.encode(s)) };
  if (process.argv[3]) {
    const buf = new Uint8Array(fs.readFileSync(process.argv[3]));
    const t0 = Date.now();
    const model = new O.Model(buf);
    out.load_ms = Date.now() - t0;
    out.sha256 = O.sha256(buf);
    // every decoded weight in file order, hashed as the bytes of this machine's float32
    const parts = [model.tok];
    for (const L of model.layers) parts.push(L.attnNorm, L.wq, L.wk, L.wv, L.wo, L.ffnNorm, L.w1, L.w2, L.w3);
    parts.push(model.norm);
    const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of parts) { all.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), at); at += p.byteLength; }
    out.weights_sha256 = O.sha256(all);
    const run = async (c, temp, topp, seed, rep) => {
      const t1 = Date.now();
      const ids = await O.generate(model, tok, c.prompt, { steps: c.steps, temp, topp, seed, rep, yieldMs: 0 });
      return { ids, text: tok.decode(ids), ms: Date.now() - t1 };
    };
    out.greedy = [];
    for (const c of cases.greedy || []) out.greedy.push(await run(c, 0, 0.9, 42, c.rep || 1));
    out.sample = [];
    for (const c of cases.sample || []) out.sample.push(await run(c, c.temp, c.topp, c.seed, c.rep || 1));
    // the scores after <eot> + a prompt, hashed as little-endian float32
    out.logits_sha256 = (cases.logits || []).map((prompt) => {
      const seq = [tok.eot, ...tok.encode(prompt)];
      let lg;
      for (let p = 0; p < seq.length; p++) lg = model.forward(seq[p], p);
      const bytes = new Uint8Array(4 * lg.length), view = new DataView(bytes.buffer);
      for (let i = 0; i < lg.length; i++) view.setFloat32(4 * i, lg[i], true);
      return O.sha256(bytes);
    });
  }
  process.stdout.write(JSON.stringify(out));
})();
