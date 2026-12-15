import {
  MANIFEST,
  MANIFEST_HASH,
  digest,
  check,
  validate,
  train,
  infer,
  leaf,
} from "./branch.mjs";
import { onchain } from "./chain.mjs";
import "./engine.js";
let model, tok, mode;
const status = (text) => postMessage({ status: text });
async function part(id, source) {
  if (source === "bitcoin") return onchain(id);
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch("./content/" + id);
      if (response.status === 429 || response.status >= 500)
        throw new TypeError("Model archive temporarily unavailable.");
      check(
        response.ok,
        "Model archive unavailable (HTTP " + response.status + ").",
      );
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      if (!(error instanceof TypeError) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }
}
async function init(source) {
  if (model && mode === source) return;
  status("Verifying the foundation manifest…");
  const raw = await part(MANIFEST, source);
  check(
    (await digest(raw)) === MANIFEST_HASH,
    "Foundation manifest checksum mismatch.",
  );
  const manifest = JSON.parse(new TextDecoder().decode(raw));
  let loaded = 0;
  async function file(name) {
    const entry = manifest.files.find((x) => x.name === name),
      out = new Uint8Array(entry.bytes);
    let pos = 0;
    for (const item of entry.chunks) {
      const bytes = await part(item.id, source);
      check(
        bytes.length === item.bytes && (await digest(bytes)) === item.sha256,
        "Inscription chunk checksum mismatch.",
      );
      out.set(bytes, pos);
      pos += bytes.length;
      loaded++;
      status("Verified " + loaded + " model and tokenizer chunks…");
    }
    check(
      pos === entry.bytes && (await digest(out)) === entry.sha256,
      "Assembled file checksum mismatch.",
    );
    return out;
  }
  const nextModel = new Ordinance.Model(await file("model.ordw"));
  const nextTokenizer = new Ordinance.Tokenizer(await file("tokenizer.ordt"));
  model = nextModel;
  tok = nextTokenizer;
  mode = source;
}
self.onmessage = async ({ data }) => {
  try {
    await init(data.source || "mirror");
    let result;
    if (data.kind === "train")
      result = await train(
        model,
        tok,
        data.parent,
        data.name,
        data.text,
        status,
        data.numeric === true,
      );
    else if (data.kind === "compare") {
      const versions = await Promise.all(data.versions.map(validate));
      result = [];
      for (const p of data.prompts) {
        status("Running “" + p.slice(0, 40) + "”…");
        result.push({
          prompt: p,
          outputs: versions.map((b) => ({
            branch: leaf(b),
            ...infer(model, tok, b, p),
          })),
        });
      }
    } else if (data.kind === "verify")
      result = { parameters: model.params, context: model.config.seqLen };
    else throw Error("Unknown runner task.");
    postMessage({ result });
  } catch (e) {
    postMessage({ error: e.message });
  }
};
