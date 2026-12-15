export const ROOT =
  "be6284721005b36fa6b1def3ec5d01be7970b796ea76d8350bb59357356df5a7";
export const MANIFEST =
  "a43cad713d9babab21955e9ccf25b4aaa72fff20673246103e31492d4709fcdci0";
export const MANIFEST_HASH =
  "026ec7fc03f8efceb8951354d8266c0768358c54d439fbff72e75c3a568f93e9";
export const FORMAT = "ordbranch/output-adapter-v1";
export const WIDTH = 384;
const encoder = new TextEncoder();
export async function digest(bytes) {
  return Array.from(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        typeof bytes === "string" ? encoder.encode(bytes) : bytes,
      ),
    ),
    (n) => n.toString(16).padStart(2, "0"),
  ).join("");
}
export function check(ok, message) {
  if (!ok) throw Error(message);
}
export function size(value) {
  return encoder.encode(JSON.stringify(value)).length;
}
export function leaf(bundle) {
  return bundle.layers.at(-1)?.id || ROOT;
}
export const foundation = () => ({ format: FORMAT, base: ROOT, layers: [] });
export function branchDifference(a, b) {
  let shared = 0;
  while (
    shared < Math.min(a.layers.length, b.layers.length) &&
    a.layers[shared].id === b.layers[shared].id
  )
    shared++;
  return {
    ancestor: a.layers[shared - 1]?.id ?? ROOT,
    left: a.layers.slice(shared),
    right: b.layers.slice(shared),
  };
}
function payload(layer) {
  return {
    parent: layer.parent,
    name: layer.name,
    corpus: layer.corpus,
    examples: layer.examples,
    rows: layer.rows,
    ...(layer.numeric ? { numeric: layer.numeric } : {}),
  };
}
export async function validate(bundle) {
  check(
    bundle?.format === FORMAT &&
      Object.keys(bundle).length === 3 &&
      bundle.base === ROOT &&
      Array.isArray(bundle.layers) &&
      bundle.layers.length <= 12 &&
      size(bundle) <= 380000,
    "Invalid package, unsupported base, or package exceeds the format limits.",
  );
  let parent = ROOT;
  for (const layer of bundle.layers) {
    check(
      layer?.parent === parent &&
        Object.keys(layer).length === (layer.numeric === undefined ? 6 : 7) &&
        typeof layer.name === "string" &&
        layer.name.trim() &&
        layer.name.length <= 64 &&
        /^[0-9a-f]{64}$/.test(layer.corpus) &&
        Number.isInteger(layer.examples) &&
        layer.examples >= 1 &&
        layer.examples <= 48,
      "Invalid branch metadata or parent.",
    );
    check(
      Array.isArray(layer.rows) &&
        layer.rows.length > 0 &&
        layer.rows.length <= 128,
      "Invalid output adapter.",
    );
    if (layer.numeric !== undefined)
      check(
        Array.isArray(layer.numeric) &&
          layer.numeric.length <= 16 &&
          layer.numeric.every(
            (r) =>
              Array.isArray(r) &&
              r.length === 4 &&
              /^OP_[A-Z0-9_]{1,24}$/.test(r[0]) &&
              r.slice(1).every((n) => Number.isFinite(n) && Math.abs(n) < 1e6),
          ),
        "Invalid numeric head.",
      );
    let prev = -1;
    for (const row of layer.rows) {
      check(Array.isArray(row) && row.length === 3, "Invalid weight row.");
      const [id, scale, data] = row;
      check(
        Number.isInteger(id) &&
          id > prev &&
          id < 4096 &&
          typeof scale === "number" &&
          Number.isFinite(scale) &&
          scale > 0 &&
          scale <= 100 &&
          typeof data === "string" &&
          /^[A-Za-z0-9+/]{512}$/.test(data),
        "Invalid quantized weights.",
      );
      prev = id;
    }
    check(
      (await digest(JSON.stringify(payload(layer)))) === layer.id,
      "Branch fingerprint mismatch.",
    );
    parent = layer.id;
  }
  return bundle;
}
function matrices(bundle) {
  return bundle.layers.flatMap((layer) =>
    layer.rows.map(([id, scale, data]) => {
      const signed = new Int8Array(
        Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer,
      );
      return [id, Float32Array.from(signed, (x) => x * scale)];
    }),
  );
}
function dot(a, b) {
  let s = 0;
  for (let j = 0; j < a.length; j++) s += a[j] * b[j];
  return s;
}
function adjust(logits, hidden, rows) {
  for (const [id, w] of rows) logits[id] += dot(w, hidden);
  return logits;
}
export function parsePairs(text) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((x) => x.trim());
  check(lines.length >= 1 && lines.length <= 48, "Use 1–48 example lines.");
  return lines.map((line, i) => {
    const parts = line.split("=>").map((s) => s.trim());
    check(
      parts.length === 2 &&
        parts.every(Boolean) &&
        parts[0].length <= 180 &&
        parts[1].length <= 80,
      "Line " +
        (i + 1) +
        " must contain a prompt => answer (up to 180 and 80 characters).",
    );
    return parts;
  });
}
export function corpusFingerprint(pairs) {
  return digest(JSON.stringify(pairs));
}
export function parseTestSet(text) {
  const count = text.split(/\r?\n/).filter((line) => line.trim()).length;
  check(count >= 1 && count <= 8, "Use 1-8 test prompts.");
  const pairs = parsePairs(text);
  check(
    new Set(pairs.map(([p]) => p)).size === pairs.length,
    "Each test prompt must be unique.",
  );
  return pairs;
}
export const scriptPairs =
  "OP_1 OP_2 OP_ADD => 3\nOP_2 OP_3 OP_ADD => 5\nOP_1 OP_3 OP_ADD => 4\nOP_3 OP_2 OP_SUB => 1\nOP_4 OP_2 OP_SUB => 2\nOP_4 OP_4 OP_SUB => 0\nOP_2 OP_4 OP_ADD => 6\nOP_5 OP_2 OP_ADD => 7";
export const holdout = [
  "OP_2 OP_2 OP_ADD",
  "OP_5 OP_4 OP_SUB",
  "OP_3 OP_3 OP_ADD",
  "OP_5 OP_3 OP_SUB",
];
export function scriptAnswer(s) {
  const m = /^OP_(\d|1[0-6]) OP_(\d|1[0-6]) OP_(ADD|SUB)$/.exec(s.trim());
  return m
    ? String(
        m[3] === "ADD"
          ? Number(m[1]) + Number(m[2])
          : Number(m[1]) - Number(m[2]),
      )
    : null;
}
export function context(tok, prompt) {
  return [tok.eot, ...tok.encode(prompt + "\nAnswer:")];
}
// Infer the relationship from examples for each opcode string. No opcode semantics
// are supplied to the fit; the separate evaluator never participates in inference.
function operands(text) {
  const m = /^OP_(\d|1[0-6]) OP_(\d|1[0-6]) (OP_[A-Z0-9_]{1,24})$/.exec(
    text.trim(),
  );
  return m && { op: m[3], x: [1, +m[1], +m[2]] };
}
function fitNumeric(examples) {
  const groups = new Map();
  for (const [text, target] of examples) {
    const p = operands(text);
    if (!p || !/^[-]?\d{1,4}$/.test(target)) continue;
    if (!groups.has(p.op)) groups.set(p.op, []);
    groups.get(p.op).push([...p.x, +target]);
  }
  const rows = [];
  for (const [op, points] of groups) {
    if (points.length < 3) continue;
    const a = Array.from({ length: 3 }, (_, i) =>
      Array.from({ length: 4 }, (_, j) =>
        points.reduce((s, p) => s + p[i] * p[j], 0),
      ),
    );
    let valid = true;
    for (let col = 0; col < 3; col++) {
      let k = col;
      for (let i = col + 1; i < 3; i++)
        if (Math.abs(a[i][col]) > Math.abs(a[k][col])) k = i;
      [a[col], a[k]] = [a[k], a[col]];
      const v = a[col][col];
      if (Math.abs(v) < 1e-8) {
        valid = false;
        break;
      }
      a[col] = a[col].map((t) => t / v);
      for (let i = 0; i < 3; i++)
        if (i !== col) {
          const f = a[i][col];
          for (let j = 0; j < 4; j++) a[i][j] -= f * a[col][j];
        }
    }
    if (valid) rows.push([op, ...a.map((r) => +r[3].toFixed(8))]);
  }
  return rows;
}
export function trainingPlan(tok, examples) {
  const distinct = new Set(),
    labels = new Map(),
    errors = [],
    rows = [];
  let total = 0;
  for (const [prompt, target] of examples) {
    if (!labels.has(prompt)) labels.set(prompt, new Set());
    labels.get(prompt).add(target);
  }
  const seen = new Set();
  const encoded = examples.map(([prompt, target], i) => {
    const prefix = context(tok, prompt),
      answer = [...tok.encode(target), tok.eot];
    const notes = [],
      length = prefix.length + answer.length;
    if (answer.length > 17 || length > 192) {
      const error = "Shorten the prompt or answer on example " + (i + 1) + ".";
      errors.push(error);
      if (answer.length > 17) notes.push("Answer exceeds 17 tokens");
      if (length > 192) notes.push("Context exceeds 192 tokens");
    }
    if (labels.get(prompt).size > 1) notes.push("Conflicting answers");
    else if (seen.has(prompt)) notes.push("Repeated example");
    if (holdout.includes(prompt)) notes.push("Built-in test prompt");
    seen.add(prompt);
    answer.forEach((id) => distinct.add(id));
    total += answer.length;
    rows.push({
      prompt,
      target,
      answerTokens: answer.length,
      contextTokens: length,
      notes,
    });
    return { prefix, answer };
  });
  if (total > 240)
    errors.push("Shorten the training set to 240 answer-token observations.");
  if (distinct.size > 128)
    errors.push("Use fewer distinct answer tokens for a single adapter.");
  return { encoded, report: { total, distinct: distinct.size, rows, errors } };
}
export async function train(
  model,
  tok,
  parent,
  name,
  text,
  progress = () => {},
  numeric = false,
) {
  await validate(parent);
  name = name.trim();
  check(
    name && name.length <= 64,
    "Enter a branch name of up to 64 characters.",
  );
  const examples = parsePairs(text),
    { encoded, report } = trainingPlan(tok, examples),
    inherited = matrices(parent),
    samples = [],
    trainable = new Map();
  check(!report.errors.length, report.errors[0]);
  for (const [i, { prefix, answer }] of encoded.entries()) {
    const tokens = [...prefix, ...answer];
    for (let pos = 0; pos < tokens.length - 1; pos++) {
      model.forward(tokens[pos], pos);
      if (pos < prefix.length - 1) continue;
      const id = tokens[pos + 1];
      if (!trainable.has(id)) trainable.set(id, new Float32Array(WIDTH));
      samples.push({
        hidden: model.xb.slice(),
        scores: adjust(model.logits.slice(), model.xb, inherited),
        target: id,
      });
    }
    progress("Encoding example " + (i + 1) + " / " + examples.length);
  }
  // Ridge regression in the sample space. Near-identical final hidden states
  // need a joint solve; sequential updates can collapse to the last label.
  const active = [...trainable.keys()],
    count = samples.length;
  const norms = samples.map((s) => Math.sqrt(dot(s.hidden, s.hidden)) || 1);
  const lower = Array.from({ length: count }, () => new Float64Array(count));
  for (let i = 0; i < count; i++)
    for (let j = 0; j <= i; j++) {
      let v =
        dot(samples[i].hidden, samples[j].hidden) / (norms[i] * norms[j]) +
        (i === j ? 0.0001 : 0);
      for (let k = 0; k < j; k++) v -= lower[i][k] * lower[j][k];
      lower[i][j] = i === j ? Math.sqrt(Math.max(v, 1e-12)) : v / lower[j][j];
    }
  for (const id of active) {
    const a = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let target =
        samples[i].target === id
          ? (Math.max(...samples[i].scores) - samples[i].scores[id] + 9) /
            norms[i]
          : 0;
      for (let j = 0; j < i; j++) target -= lower[i][j] * a[j];
      a[i] = target / lower[i][i];
    }
    for (let i = count - 1; i >= 0; i--) {
      let v = a[i];
      for (let j = i + 1; j < count; j++) v -= lower[j][i] * a[j];
      a[i] = v / lower[i][i];
    }
    const w = trainable.get(id),
      sum = new Float64Array(WIDTH);
    for (let i = 0; i < count; i++)
      for (let k = 0; k < WIDTH; k++)
        sum[k] += (a[i] * samples[i].hidden[k]) / norms[i];
    w.set(sum);
  }
  const rows = active
    .sort((a, b) => a - b)
    .map((id) => {
      const w = trainable.get(id),
        scale = Math.max(1e-12, ...w.map(Math.abs)) / 127;
      return [
        id,
        scale,
        btoa(
          String.fromCharCode(
            ...Uint8Array.from(w, (x) => Math.round(x / scale) & 255),
          ),
        ),
      ];
    });
  const layer = {
    parent: leaf(parent),
    name,
    corpus: await corpusFingerprint(examples),
    examples: examples.length,
    rows,
  };
  if (numeric) {
    const fitted = fitNumeric(examples);
    if (fitted.length) layer.numeric = fitted;
  }
  layer.id = await digest(JSON.stringify(layer));
  return validate({ ...parent, layers: [...parent.layers, layer] });
}
export function infer(model, tok, bundle, prompt, steps = 12) {
  check(
    typeof prompt === "string" && prompt.trim() && prompt.length <= 400,
    "Enter a prompt of 1–400 characters.",
  );
  const prefix = context(tok, prompt),
    rows = matrices(bundle),
    out = [];
  const p = operands(prompt);
  const fit =
    p &&
    bundle.layers
      .flatMap((l) => l.numeric || [])
      .reverse()
      .find((r) => r[0] === p.op);
  const numericTokens = fit
    ? [...tok.encode(String(Math.round(dot(p.x, fit.slice(1))))), tok.eot]
    : [];
  check(
    prefix.length + steps <= model.config.seqLen,
    "Prompt exceeds the model context.",
  );
  let logits;
  if (fit) {
    const tokens = numericTokens.slice(0, -1).slice(0, steps);
    return { text: tok.decode(tokens), tokens, mode: "Learned numeric head" };
  }
  for (const [pos, id] of prefix.entries()) logits = model.forward(id, pos);
  for (let i = 0; i < steps; i++) {
    adjust(logits, model.xb, rows);
    let best = 0;
    for (let k = 1; k < logits.length; k++)
      if (logits[k] > logits[best]) best = k;
    if (best === tok.eot) break;
    out.push(best);
    logits = model.forward(best, prefix.length + i);
  }
  return {
    text: tok.decode(out),
    tokens: out,
    mode: rows.length ? "Transformer + adapter" : "Foundation transformer",
  };
}
