import {
  ROOT,
  MANIFEST,
  FORMAT,
  foundation,
  leaf,
  validate,
  size,
  check,
  scriptPairs,
  holdout,
  scriptAnswer,
  parsePairs,
  corpusFingerprint,
  parseTestSet,
  branchDifference,
} from "./branch.mjs";
import {
  testSet,
  readTestSet,
  saveTestSet,
  savedTestSets,
  removeTestSet,
  matchChange,
} from "./test-sets.mjs";
import { inscription } from "./chain.mjs";
import { publication, resolvePublication } from "./publication.mjs";
import { put, readAll } from "./store.mjs";
import { watchOfficialMint } from "./token-config.mjs";
import {
  loadResearch,
  researchHome,
  researchPage,
  sidebar,
  verifyFile,
} from "./research.mjs";
const $ = (s) => document.querySelector(s),
  main = $("#main");
const pumpLink = $("#official-pump");
let officialMint = "";
function showOfficialMint() {
  pumpLink.href = officialMint
    ? "https://pump.fun/coin/" + officialMint
    : "https://pump.fun/";
  const field = $("#official-ca");
  if (!field) return;
  const value = document.createElement("code");
  value.textContent = officialMint || "TBA";
  if (!officialMint) {
    field.replaceChildren(value);
    return;
  }
  const link = document.createElement("a");
  link.href = pumpLink.href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(value);
  field.replaceChildren(link);
}
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const versions = new Map(),
  locations = new Map(),
  submissions = new Map();
let demo,
  chosen,
  worker,
  stopJob,
  revision = 0,
  lastRun,
  storageWarning = "";
const base = foundation();
versions.set(ROOT, base);
const branchName = (b) => b.layers.at(-1)?.name || "Brok v0.1";
const short = (id) => id.slice(0, 8) + "…" + id.slice(-6);
const btn = (text, path, primary = false) =>
  '<a class="btn ' +
  (primary ? "hot" : "") +
  '" href="#/' +
  path +
  '">' +
  text +
  "</a>";
const ex = (url, label) =>
  '<a target="_blank" rel="noopener noreferrer" href="' +
  esc(url) +
  '">' +
  esc(label) +
  "</a>";
const label = (k, title, desc) =>
  '<div class="intro"><p class="eyebrow">' +
  k +
  "</p><h1>" +
  title +
  '</h1><p class="lead">' +
  desc +
  "</p></div>";
const details = (pairs) =>
  '<dl class="detail">' +
  pairs.map(([k, v]) => "<dt>" + esc(k) + "</dt><dd>" + v + "</dd>").join("") +
  "</dl>";
const state =
  '<p id="message" class="status" role="status" aria-live="polite"></p>';
$(".skip").onclick = (event) => {
  event.preventDefault();
  main.focus();
};
const sourceControl =
  '<label>Foundation source<select id="source"><option value="mirror">Verified inscription mirror · faster</option><option value="bitcoin">Bitcoin transaction witnesses · independent explorers</option></select></label>';
function select(id, selected, excludeRoot = false) {
  return (
    '<select id="' +
    id +
    '">' +
    Array.from(versions)
      .filter(([key]) => !excludeRoot || key !== ROOT)
      .map(
        ([key, b]) =>
          '<option value="' +
          key +
          '" ' +
          (key === selected ? "selected" : "") +
          ">" +
          esc(branchName(b)) +
          " · " +
          short(key) +
          "</option>",
      )
      .join("") +
    "</select>"
  );
}
function card(b) {
  const id = leaf(b),
    type =
      id === ROOT
        ? "Bitcoin foundation"
        : locations.has(id)
          ? "Indexed inscription"
          : id === demo
            ? "Published example file"
            : "Local branch";
  return (
    '<article class="card"><span class="tag">' +
    type +
    '</span><h3><a class="name" href="#/model/' +
    id +
    '">' +
    esc(branchName(b)) +
    "</a></h3><p>" +
    (id === ROOT
      ? "A 15.7M-parameter transformer trained on cypherpunk texts."
      : b.layers.at(-1).examples +
        " training examples · " +
        b.layers.length +
        " adapter layer" +
        (b.layers.length > 1 ? "s" : "") +
        " · " +
        size(b).toLocaleString() +
        " bytes in the portable package.") +
    '</p><a href="#/model/' +
    id +
    '">Inspect version</a></article>'
  );
}
function home() {
  return researchHome(versions, demo);
}
function libraryMatches(query = "") {
  const q = query.trim().toLowerCase();
  return [...versions.values()].filter(
    (b) => branchName(b).toLowerCase().includes(q) || leaf(b).includes(q),
  );
}
function libraryCount(n) {
  return n + (n === 1 ? " version" : " versions") + " in view";
}
function diffSide(title, branch, layers) {
  const name = esc(branchName(branch));
  const heading =
    '<section class="card"><h2>' + title + " &middot; " + name + "</h2>";
  if (!layers.length)
    return (
      heading +
      "<p>No additional layers after the common ancestor.</p></section>"
    );
  return (
    heading +
    layers
      .map(
        (l) =>
          '<div class="row"><h3><a href="#/model/' +
          l.id +
          '">' +
          esc(l.name) +
          "</a></h3>" +
          details([
            ["Training examples", l.examples],
            ["Output weight rows", l.rows.length],
            [
              "Numeric rules fitted",
              l.numeric?.map(([opcode]) => esc(opcode)).join(", ") || "None",
            ],
          ]) +
          "</div>",
      )
      .join("") +
    "</section>"
  );
}
function diffResult(a, b) {
  const { ancestor, left, right } = branchDifference(a, b);
  const relation =
    leaf(a) === leaf(b)
      ? "Both selections are the same version."
      : !left.length
        ? "Version B descends from Version A."
        : !right.length
          ? "Version A descends from Version B."
          : "These versions diverge after their common ancestor.";
  return (
    "<p>" +
    relation +
    "</p>" +
    details([
      [
        "Closest common ancestor",
        '<a href="#/model/' +
          ancestor +
          '">' +
          esc(branchName(versions.get(ancestor))) +
          "</a> <code>" +
          short(ancestor) +
          "</code>",
      ],
    ]) +
    '<div class="grid">' +
    diffSide("Version A", a, left) +
    diffSide("Version B", b, right) +
    "</div>" +
    (leaf(a) === leaf(b)
      ? ""
      : '<div class="actions">' +
        btn("Test these versions", "compare/" + leaf(a) + "/" + leaf(b), true) +
        "</div>")
  );
}
function diffPage(left, right) {
  if ((left && !versions.has(left)) || (right && !versions.has(right)))
    return missing();
  const a = versions.get(left || ROOT),
    b = versions.get(right || chosen || demo);
  return (
    label(
      "Model library",
      "Branch differences.",
      "Choose two versions to see where their histories separate and what each added.",
    ) +
    '<div class="grid"><label>Version A' +
    select("diff-left", leaf(a)) +
    "</label><label>Version B" +
    select("diff-right", leaf(b)) +
    '</label></div><section id="diff-result" aria-live="polite">' +
    diffResult(a, b) +
    "</section>"
  );
}
function library() {
  return (
    label(
      "Model library",
      "Explore the lineage.",
      "Inspect the foundation, open a trained branch or restore a version published by someone else.",
    ) +
    '<div class="actions">' +
    btn("Inspect branch differences", "diff") +
    '</div><label>Find a version<input type="search" id="library-query" placeholder="Name or fingerprint" autocomplete="off"></label>' +
    '<p class="note" id="library-count" role="status">' +
    libraryCount(versions.size) +
    '</p><div id="library-results" class="grid">' +
    libraryMatches().map(card).join("") +
    '</div><section class="band"><h2>Restore a branch</h2><div class="split"><div class="card"><form id="restore"><label>Bitcoin inscription ID<input id="inscription" required placeholder="Transaction ID followed by i0"></label><button>Read inscription</button></form></div><div class="card"><label>Portable branch package<input type="file" id="import" accept=".json,application/json"></label><p class="note">Imports are checked against the foundation and every parent fingerprint.</p></div></div>' +
    state +
    "</section>"
  );
}
function corpusPanel(b) {
  return (
    '<section class="band"><h2>Verify training examples</h2><p>Check a set of ordered prompt and answer pairs against the fingerprint recorded in a layer. Blank lines and spaces around the separator are ignored.</p>' +
    '<div class="split"><div><label>Training layer<select id="corpus-layer">' +
    b.layers
      .map(
        (l, i) =>
          '<option value="' +
          i +
          '"' +
          (i === b.layers.length - 1 ? " selected" : "") +
          ">" +
          (i + 1) +
          ". " +
          esc(l.name) +
          " &middot; " +
          short(l.id) +
          "</option>",
      )
      .join("") +
    '</select></label><label>Examples<textarea id="corpus-text" rows="4" spellcheck="false" placeholder="prompt =&gt; answer"></textarea></label><div class="actions"><button id="corpus-check" class="hot">Verify examples</button>' +
    (b.layers.some((l) => l.id === demo)
      ? '<button id="corpus-example">Use starter examples</button>'
      : "") +
    '</div></div><div><label>Open a training text file<input type="file" id="corpus-file" accept=".txt,text/plain"></label><p class="note">The check runs on this device. A match verifies the submitted pairs against the layer record. It does not identify the author.</p></div></div><div id="corpus-result" role="status" aria-live="polite"></div></section>'
  );
}
function wireCorpusPanel(bundle) {
  const layer = $("#corpus-layer"),
    editor = $("#corpus-text"),
    file = $("#corpus-file"),
    result = $("#corpus-result");
  let revision = 0;
  const invalidate = () => {
    revision++;
    result.replaceChildren();
  };
  const clearFile = () => {
    file.value = "";
    syncFileName(file);
  };
  editor.oninput = () => {
    invalidate();
    clearFile();
  };
  layer.onchange = invalidate;
  const verify = async () => {
    invalidate();
    const request = revision;
    try {
      const pairs = parsePairs(editor.value);
      const hash = await corpusFingerprint(pairs);
      if (revision !== request) return;
      const selected = bundle.layers[Number(layer.value)];
      const matches = hash === selected.corpus;
      const other = matches
        ? []
        : bundle.layers.filter((l) => l.corpus === hash);
      result.innerHTML =
        "<h3>" +
        (matches ? "Fingerprint matches." : "Fingerprint differs.") +
        "</h3>" +
        details([
          ["Submitted pairs", pairs.length],
          ["Computed SHA-256", "<code>" + hash + "</code>"],
          ["Recorded SHA-256", "<code>" + selected.corpus + "</code>"],
        ]) +
        (other.length
          ? "<p>Matches another layer in this branch: " +
            other
              .map(
                (l) => '<a href="#/model/' + l.id + '">' + esc(l.name) + "</a>",
              )
              .join(", ") +
            "</p>"
          : "");
    } catch (error) {
      if (request === revision) result.textContent = error.message;
    }
  };
  $("#corpus-check").onclick = verify;
  if ($("#corpus-example"))
    $("#corpus-example").onclick = () => {
      invalidate();
      clearFile();
      editor.value = scriptPairs;
    };
  file.onchange = async () => {
    invalidate();
    const request = revision,
      selected = file.files[0];
    if (!selected) return;
    try {
      check(
        selected.size <= 131072,
        "Choose a training text file of 128 KiB or less.",
      );
      const text = await selected.text();
      if (request !== revision) return;
      editor.value = text;
      await verify();
    } catch (error) {
      if (request === revision) result.textContent = error.message;
    }
  };
}
function modelPage(id) {
  const b = versions.get(id);
  if (!b) return missing();
  const addr = locations.get(id);
  return (
    label(
      "Version record",
      esc(branchName(b)),
      id === ROOT
        ? "The Bitcoin-inscribed foundation by Tetsuo and the Ordinance contributors."
        : "A fingerprinted output adapter for the original Bitcoin foundation.",
    ) +
    '<div class="split"><section class="card"><h2>Provenance</h2>' +
    details([
      ["Fingerprint", "<code>" + id + "</code>"],
      [
        "Foundation",
        ex(
          "https://ordinals.com/inscription/" + MANIFEST,
          "Original Bitcoin manifest",
        ),
      ],
      [
        "Source",
        id === ROOT
          ? "Bitcoin inscriptions"
          : addr
            ? ex("https://ordinals.com/inscription/" + addr, addr)
            : id === demo
              ? "Bundled trained example · no inscription linked"
              : "Saved in this browser · no inscription linked",
      ],
      ...(b.layers.length
        ? [
            ["Training examples", b.layers.at(-1).examples],
            [
              "Learned numeric rules",
              b.layers
                .flatMap((l) => l.numeric || [])
                .map((r) => esc(r[0]) + " (" + r.slice(1).join(", ") + ")")
                .join(" · ") || "None",
            ],
            [
              "Training corpus SHA-256",
              "<code>" + b.layers.at(-1).corpus + "</code>",
            ],
            ["Portable bytes", size(b).toLocaleString()],
          ]
        : []),
    ]) +
    '<div class="actions">' +
    btn("Fork this model", "studio/" + id, true) +
    btn("Compare", "compare/" + id) +
    btn(
      "Inspect branch differences",
      id === ROOT ? "diff" : "diff/" + b.layers.at(-1).parent + "/" + id,
    ) +
    '</div></section><section class="card"><h2>Lineage</h2>' +
    [
      base,
      ...b.layers.map((_, i) => ({ ...b, layers: b.layers.slice(0, i + 1) })),
    ]
      .map(
        (v) =>
          '<div class="row"><a href="#/model/' +
          leaf(v) +
          '">' +
          esc(branchName(v)) +
          "</a><br><code>" +
          short(leaf(v)) +
          "</code></div>",
      )
      .join("") +
    (id !== ROOT
      ? '<div class="actions"><button id="export">Download package</button>' +
        btn("Publish", "publish/" + id) +
        "</div>"
      : '<div class="actions">' +
        ex("./brok/", "Open the original model runner") +
        "</div>") +
    "</section></div>" +
    (b.layers.length ? corpusPanel(b) : "") +
    state
  );
}
function studio(id) {
  return (
    label(
      "Branch studio",
      "Train a branch.",
      "Fit new output weights on your device. Your examples stay in this browser; the package contains the trained changes and a fingerprint of the training set.",
    ) +
    '<div class="split"><form class="card" id="train"><label>Parent version' +
    select("parent", id || ROOT) +
    '</label><label>Branch name<input id="branch-name" maxlength="64" placeholder="Name your branch" required></label><label>Training pairs<textarea rows="9" id="pairs" required>' +
    esc(scriptPairs) +
    '</textarea></label><small>One prompt =&gt; answer per line. Up to 48 examples and 240 answer tokens including end markers.</small><div class="actions"><button class="hot">Train locally</button><button type="button" id="check-training">Check training set</button><button type="button" data-cancel hidden>Cancel</button></div>' +
    state +
    '<div id="training-report"></div><div id="completed"></div></form><aside class="card"><h2>Training settings</h2><label class="toggle"><input id="numeric" type="checkbox" checked> Fit a numeric head for Script pairs</label><p class="note">Learns a linear rule per opcode from three or more independent numeric examples. Free-text prompts use the transformer adapter.</p>' +
    sourceControl +
    details([
      ["Method", "Regularized output-layer fitting"],
      ["Foundation", "Frozen transformer"],
      ["Export", "Quantized int8 weight rows"],
    ]) +
    '<p class="note">The starter pairs teach examples of Bitcoin Script arithmetic. Generalization is measured separately in Compare.</p></aside></div>'
  );
}
function trainingReport(report) {
  const notices = report.errors.map((e) => "<p>" + esc(e) + "</p>").join("");
  return (
    '<section class="band"><h2>Training set check</h2>' +
    details([
      ["Examples", report.rows.length + " / 48"],
      ["Answer tokens", report.total + " / 240"],
      ["Distinct answer tokens", report.distinct + " / 128"],
    ]) +
    notices +
    '<p class="note">Counts include the end marker for each answer. Context includes the prompt template and answer. Test overlap checks the four built-in prompts.</p><div class="scroll-table"><table class="tb"><thead><tr><th>Prompt</th><th>Answer</th><th>Answer tokens / 17</th><th>Context / 192</th><th>Notes</th></tr></thead><tbody>' +
    report.rows
      .map(
        (r) =>
          "<tr><td>" +
          esc(r.prompt) +
          "</td><td>" +
          esc(r.target) +
          "</td><td>" +
          r.answerTokens +
          "</td><td>" +
          r.contextTokens +
          "</td><td>" +
          (r.notes.map(esc).join(" / ") || "OK") +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table></div></section>"
  );
}
function compare(id, other) {
  if (other && (!versions.has(id) || !versions.has(other))) return missing();
  return (
    label(
      "Inference lab",
      "Compare two versions.",
      "Run the same prompt on both versions. The reference answer for supported Script arithmetic is calculated separately.",
    ) +
    '<form id="compare" class="card"><div class="grid"><label>Version A' +
    select(
      "left",
      other
        ? id
        : id && versions.get(id)?.layers.length
          ? versions.get(id).layers.at(-1).parent
          : ROOT,
    ) +
    "</label><label>Version B" +
    select("right", other || id || chosen || demo) +
    '</label></div><label>Prompt<input id="prompt" maxlength="400" value="OP_2 OP_3 OP_ADD" required></label><details><summary>Runner settings</summary>' +
    sourceControl +
    '<p>Greedy decoding · first 12 output tokens · frozen ORDW v2 foundation.</p></details><div class="actions"><button class="hot">Run comparison</button><button type="button" id="benchmark">Run four test prompts</button><button type="button" data-cancel hidden>Cancel</button></div>' +
    '<details id="test-set"><summary>Custom test set</summary><label>Prompts and reference answers<textarea id="test-pairs" rows="5" spellcheck="false">' +
    esc(
      holdout
        .slice(0, 3)
        .map((p) => p + " => " + scriptAnswer(p))
        .join("\n"),
    ) +
    '</textarea></label><p class="note">Enter 1-8 lines as prompt =&gt; answer. Scoring is case-sensitive and ignores surrounding whitespace. Downloading a receipt includes these prompts and answers.</p><button type="button" id="run-test-set">Run test set</button>' +
    '<details><summary>Save or transfer a test set</summary><div class="grid"><div><label>Set name<input id="suite-name" maxlength="64" placeholder="e.g. Script arithmetic"></label><div class="actions"><button type="button" id="suite-save">Save to this browser</button><button type="button" id="suite-export">Export set JSON</button></div></div>' +
    '<div><label>Saved sets<select id="suite-list"></select></label><div class="actions"><button type="button" id="suite-load">Load selected set</button><button type="button" id="suite-remove">Remove saved set</button></div></div></div><label>Import a test set<input type="file" id="suite-import" accept=".json,application/json"></label><p id="suite-status" role="status"></p></details></details>' +
    state +
    '</form><section id="outputs" aria-live="polite"></section><section class="band"><h2>Replay a saved run</h2><label class="file">Load a comparison receipt<input id="replay" type="file" accept=".json,application/json"></label></section>'
  );
}
function publishPage(id) {
  return (
    label(
      "Bitcoin publishing",
      "Inscribe a branch.",
      "Preserve the trained weights on Bitcoin. Review the package and approve the network fee in your own wallet.",
    ) +
    '<div class="split"><section class="card"><h2>Review package</h2><label>Branch' +
    select("pub", id || chosen || demo, true) +
    '</label><div id="pub-fields"></div><div class="actions"><button id="publish" class="hot">Review in Xverse</button><button id="export">Download JSON</button></div>' +
    state +
    '<div id="receipts"></div></section><aside class="card"><h2>Publish with ord</h2><p>Download the same JSON and use your own funded Bitcoin Core / ord wallet. Replace the fee rate below with your chosen sats/vB.</p><pre id="command"></pre><p>' +
    ex("https://docs.ordinals.com/guides/wallet.html", "Ord wallet guide") +
    "</p><p>Once confirmed, restore the inscription in the library and share its link.</p></aside></div>"
  );
}
function guide() {
  return (
    label(
      "Field guide",
      "How OrdBranch works.",
      "From the original Bitcoin weights to a reproducible branch comparison.",
    ) +
    '<div class="split"><div class="card">' +
    [
      [
        "Where is the model?",
        "The Brok v0.1 foundation is split across Bitcoin inscriptions. OrdBranch checks the pinned manifest, each weight chunk and the assembled model and tokenizer with SHA-256. Choose Bitcoin transaction witnesses in the Studio or Compare runner settings to reconstruct directly via public Bitcoin explorers.",
      ],
      [
        "What can I check before training?",
        "In Studio, choose Check training set to count tokens with the verified Brok tokenizer before loading model weights. Inspect per-example limits, repeated examples, conflicting answers and exact overlap with the four built-in test prompts. Overlap matters when interpreting a score on those same prompts.",
      ],
      [
        "What does training change?",
        "The browser collects final hidden states for your examples and fits a sparse output adapter using ridge regression. It quantizes the fitted rows to int8. The optional numeric head learns three coefficients per opcode from numeric example pairs. For matching two-operand prompts it returns its fitted integer directly. The bundled Script branch includes this head. The parent weights remain available. The package includes all ancestor adapters, so a clean browser can restore it without finding a previous local draft.",
      ],
      [
        "How are answers evaluated?",
        "Both versions use the same prompt template, tokenizer and greedy decoder. The Script checker covers exactly two small integer pushes followed by OP_ADD or OP_SUB. It computes the expected result separately. The four test prompts are absent from the bundled training set. An exact match is scored only when the decoded output matches the expected number after trimming whitespace. In Compare, open Custom test set to supply up to eight prompts and your own reference answers. Save a named set in this browser or export its questions and references as JSON to use it on another device. The scorecard shows what Version B gained or lost relative to Version A.",
      ],
      [
        "How can someone check my training examples?",
        "After training, download the training text separately from the branch package. Open the version record, choose a layer and import the text or paste the ordered pairs. OrdBranch compares their SHA-256 fingerprint to that layer. Editing an answer or reordering distinct pairs changes the fingerprint. The package contains the commitment; sharing examples is optional.",
      ],
      [
        "What does a receipt prove?",
        "A receipt includes the two portable versions, prompts, any supplied references, runner revision and output token sequences. Load it in Compare to repeat inference and check the token IDs. Independent replay checks a specific computation; it does not establish general intelligence or accuracy.",
      ],
      [
        "When is my branch public?",
        "Training saves a branch to this browser. Export it to make a backup. Approving an inscription in your wallet publishes its contents on Bitcoin and incurs miner fees. A wallet submission is shown separately from confirmed, readable inscription content. If the parent has a verified inscription, only the new layer and a parent reference are inscribed. Otherwise the inscription includes the ancestor adapters. A shared restore link reconstructs and checks the entire lineage.",
      ],
      [
        "Who made the foundation?",
        "The archived Ordinance / Brok v0.1 release credits Tetsuo, Boob Lazar and AgenC. OrdBranch builds the branch training, portable adapter format, comparison and publication interface on top.",
      ],
    ]
      .map(
        ([q, a], i) =>
          "<details " +
          (i === 0 ? "open" : "") +
          "><summary>" +
          q +
          "</summary><p>" +
          a +
          "</p></details>",
      )
      .join("") +
    '</div><aside class="card"><h2>Original materials</h2><div class="row">' +
    ex("https://ordinals.com/inscription/" + MANIFEST, "Bitcoin manifest") +
    '</div><div class="row">' +
    ex("./brok/", "Original model and canon") +
    '</div><div class="row">' +
    ex("./archive/", "Foundation inscription tracker") +
    '</div><div class="row">' +
    ex(
      "https://github.com/cianmanrun/BORK",
      "Source and reproducibility tools",
    ) +
    "</div></aside></div>"
  );
}
function missing() {
  return (
    label(
      "Library",
      "Version unavailable.",
      "Import the portable package or open the confirmed inscription link on this device.",
    ) + btn("Open library", "library")
  );
}

function message(s) {
  const n = $("#message");
  if (n) n.textContent = s;
}
function blobDownload(name, data) {
  const blob =
    data instanceof Blob
      ? data
      : new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const filename = (b) => "ordbranch-" + leaf(b).slice(0, 12) + ".json";
function add(b, location) {
  b.layers.forEach((layer, i) =>
    versions.set(layer.id, { ...b, layers: b.layers.slice(0, i + 1) }),
  );
  if (location) locations.set(leaf(b), location);
}
async function remember(b, location) {
  await validate(b);
  check(b.layers.length, "This is the foundation, not a branch file.");
  await put("versions", {
    id: leaf(b),
    bundle: b,
    location: location || locations.get(leaf(b)) || "",
  });
  add(b, location);
  chosen = leaf(b);
}
function run(data, onProgress = message) {
  if (stopJob) throw Error("A model operation is already running.");
  worker ??= new Worker("./worker.js", { type: "module" });
  const w = worker;
  const buttons = [...main.querySelectorAll("button:not([data-cancel])")];
  buttons.forEach((b) => (b.disabled = true));
  const cancel = $("[data-cancel]");
  if (cancel) cancel.hidden = false;
  return new Promise((resolve, reject) => {
    const done = (fn, value) => {
      w.onmessage = w.onerror = null;
      stopJob = null;
      buttons.forEach((b) => (b.disabled = false));
      if (cancel) cancel.hidden = true;
      fn(value);
    };
    stopJob = () => {
      w.terminate();
      worker = null;
      done(reject, Error("Operation stopped."));
    };
    w.onerror = (e) => {
      w.terminate();
      worker = null;
      done(reject, Error(e.message || "The model worker stopped."));
    };
    w.onmessage = ({ data: d }) => {
      if (d.status) onProgress(d.status);
      else if (d.error) done(reject, Error(d.error));
      else done(resolve, d.result);
    };
    w.postMessage(data);
  });
}
async function boundedJson(file, max) {
  check(file && file.size <= max, "Choose a smaller, valid JSON file.");
  return JSON.parse(await file.text());
}
async function restore(id, expected) {
  const started = revision;
  check(inscription.test(id), "Enter a valid Bitcoin inscription ID.");
  message("Checking confirmed Bitcoin transaction and branch fingerprints…");
  const lineage = await resolvePublication(id);
  if (expected)
    check(
      leaf(lineage.at(-1).bundle) === expected,
      "The inscription fingerprint differs from the selected branch.",
    );
  for (const item of lineage) await remember(item.bundle, item.id);
  const b = lineage.at(-1).bundle;
  if (started === revision) location.hash = "/model/" + leaf(b);
}
function displayOutputs(result, answers, supplied) {
  const scored = result.flatMap((row, i) =>
    answers[i] === null
      ? []
      : [
          {
            prompt: row.prompt,
            reference: answers[i],
            matches: row.outputs.map((o) => o.text.trim() === answers[i]),
          },
        ],
  );
  const summary = scored.length
    ? ["Version A", "Version B"]
        .map(
          (name, i) =>
            name +
            " matched " +
            scored.filter((row) => row.matches[i]).length +
            "/" +
            scored.length,
        )
        .join(" \u00b7 ")
    : "";
  const changes = ["Gained", "Lost", "Both matched", "Both missed"];
  const changeSummary = changes.map(
    (name) =>
      name +
      " (" +
      scored.filter((row) => matchChange(row.matches) === name).length +
      ")",
  );
  const scorecard = summary
    ? '<section class="band" id="scorecard"><h2>Test results</h2><p>' +
      esc(summary) +
      '</p><label>Filter by change from A to B<select id="change-filter"><option value="">All outcomes</option>' +
      changes
        .map(
          (name, i) =>
            '<option value="' + name + '">' + changeSummary[i] + "</option>",
        )
        .join("") +
      '</select></label><p class="note">' +
      changeSummary.join(" &middot; ") +
      '</p><p id="no-change-results" hidden>No prompts match this outcome.</p><div class="scroll-table"><table class="tb"><thead><tr><th>Prompt</th><th>Reference</th><th>Version A</th><th>Version B</th><th>Change</th></tr></thead><tbody>' +
      scored
        .map(
          (row) =>
            '<tr data-outcome="' +
            matchChange(row.matches) +
            '"><td>' +
            esc(row.prompt) +
            "</td><td>" +
            esc(row.reference) +
            "</td>" +
            row.matches
              .map((hit) => "<td>" + (hit ? "Match" : "Miss") + "</td>")
              .join("") +
            "<td>" +
            matchChange(row.matches) +
            "</td></tr>",
        )
        .join("") +
      "</tbody></table></div></section>"
    : "";

  const output = $("#outputs");
  output.innerHTML =
    scorecard +
    result
      .map((row, i) => {
        const expected = answers[i];
        return (
          '<article class="band"><h2>' +
          esc(row.prompt) +
          "</h2>" +
          (expected !== null
            ? '<p class="note">' +
              (supplied ? "Supplied reference" : "Script reference result") +
              " <b>" +
              esc(expected) +
              "</b></p>"
            : "") +
          '<div class="grid">' +
          row.outputs
            .map(
              (o) =>
                '<section class="card"><p class="eyebrow">' +
                esc(branchName(versions.get(o.branch))) +
                '</p><pre class="result">' +
                esc(o.text || "〈end of text〉") +
                "</pre><small>" +
                o.tokens.length +
                " output tokens · " +
                esc(o.mode) +
                (expected === null
                  ? ""
                  : " · " +
                    (o.text.trim() === expected
                      ? "Exact match"
                      : "Does not match reference")) +
                "</small></section>",
            )
            .join("") +
          "</div></article>"
        );
      })
      .join("") +
    '<div class="actions"><button id="save-run">Download replay receipt</button></div>';
  if (scored.length) {
    const filter = $("#change-filter");
    const articles = [...output.querySelectorAll("article")];
    const outcomes = new Map(
      scored.map((row) => [row.prompt, matchChange(row.matches)]),
    );
    filter.onchange = () => {
      for (const row of output.querySelectorAll("[data-outcome]"))
        row.hidden = Boolean(
          filter.value && row.dataset.outcome !== filter.value,
        );
      articles.forEach((article, i) => {
        article.hidden = Boolean(
          filter.value && outcomes.get(result[i].prompt) !== filter.value,
        );
      });
      $("#no-change-results").hidden =
        !filter.value || [...outcomes.values()].includes(filter.value);
    };
  }
  $("#save-run").onclick = () => blobDownload("ordbranch-replay.json", lastRun);
  return summary;
}
const RUNNER = "ordbranch/greedy-12-v1";
async function compareRun(
  prompts,
  expectedReceipt,
  references = expectedReceipt?.references,
) {
  const rev = revision,
    bs =
      expectedReceipt?.versions ||
      [$("#left"), $("#right")].map((n) => versions.get(n.value));
  check(
    bs.length === 2 && leaf(bs[0]) !== leaf(bs[1]),
    "Choose two different versions.",
  );
  check(
    Array.isArray(prompts) &&
      prompts.length >= 1 &&
      prompts.length <= 8 &&
      prompts.every(
        (p) => typeof p === "string" && p.trim() && p.length <= 400,
      ),
    "Invalid comparison prompts.",
  );
  if (references !== undefined) {
    check(
      Array.isArray(references) && references.length === prompts.length,
      "Invalid test set in replay receipt.",
    );
    const pairs = parseTestSet(
      prompts.map((p, i) => p + " => " + references[i]).join("\n"),
    );
    check(
      pairs.length === prompts.length &&
        pairs.every(([p, r], i) => p === prompts[i] && r === references[i]),
      "Invalid test set in replay receipt.",
    );
  }
  if (expectedReceipt) {
    for (const b of bs) {
      await validate(b);
      add(b);
    }
  }
  lastRun = null;
  $("#outputs").replaceChildren();
  const result = await run({
    kind: "compare",
    source: $("#source").value,
    versions: bs,
    prompts,
  });
  if (rev !== revision) return;
  lastRun = {
    runner: RUNNER,
    versions: bs,
    prompts,
    ...(references ? { references } : {}),
    tokens: result.map((r) => r.outputs.map((o) => o.tokens)),
  };
  const summary = displayOutputs(
    result,
    references ?? prompts.map(scriptAnswer),
    Boolean(references),
  );
  if (expectedReceipt) {
    for (const [i, id] of ["left", "right"].entries()) {
      const field = $("#" + id);
      for (const b of bs)
        if (![...field.options].some((o) => o.value === leaf(b)))
          field.add(new Option(branchName(b), leaf(b)));
      field.value = leaf(bs[i]);
    }
    $("#prompt").value = prompts[0];
    $("#test-set").open = Boolean(references);
    if (references) {
      $("#suite-name").value = "";
      $("#suite-list").value = "";
      $("#suite-status").textContent = "";
      $("#test-pairs").value = prompts
        .map((p, i) => p + " => " + references[i])
        .join("\n");
    }
    message(
      JSON.stringify(expectedReceipt.tokens) === JSON.stringify(lastRun.tokens)
        ? "Replay verified. Every output token matches."
        : "Replay mismatch. The generated token IDs differ from the receipt.",
    );
  } else message(summary || "Comparison complete.");
}
function wireTestSets() {
  const name = $("#suite-name"),
    editor = $("#test-pairs"),
    list = $("#suite-list"),
    status = $("#suite-status");
  name.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      $("#suite-save").click();
    }
  };
  let entries = [];
  function refresh(id = list.value) {
    entries = savedTestSets();
    const options = entries.map(
      (entry) =>
        new Option(entry.set.name + " / " + entry.id.slice(0, 8), entry.id),
    );
    list.replaceChildren(
      new Option(options.length ? "Choose a saved set" : "No saved sets", ""),
      ...options,
    );
    list.value = entries.some((entry) => entry.id === id) ? id : "";
  }
  function fill(set) {
    name.value = set.name;
    editor.value = set.text;
  }
  try {
    refresh();
  } catch {
    status.textContent =
      "Browser storage unavailable. You can still import and export files.";
  }
  $("#suite-save").onclick = handle(async () => {
    const set = testSet(name.value, editor.value);
    let id;
    try {
      id = await saveTestSet(set);
      refresh(id);
    } catch {
      throw Error(
        "Could not save this set in your browser. Export a JSON copy instead.",
      );
    }
    status.textContent = "Saved in this browser.";
  });
  $("#suite-load").onclick = handle(() => {
    refresh();
    const entry = entries.find((e) => e.id === list.value);
    check(entry, "Choose a saved test set.");
    fill(entry.set);
    status.textContent = "Loaded into the editor.";
  });
  $("#suite-remove").onclick = handle(() => {
    const entry = entries.find((e) => e.id === list.value);
    check(entry, "Choose a saved test set.");
    if (confirm('Remove "' + entry.set.name + '" from this browser?')) {
      removeTestSet(entry.id);
      refresh();
      status.textContent = "Removed from saved sets. The editor is unchanged.";
    }
  });
  $("#suite-export").onclick = handle(() => {
    const set = testSet(name.value, editor.value);
    blobDownload("ordbranch-test-set.json", set);
    status.textContent = "Exported questions and reference answers.";
  });
  $("#suite-import").onchange = handle(async (e) => {
    const set = readTestSet(await boundedJson(e.target.files[0], 32000));
    fill(set);
    list.value = "";
    status.textContent =
      "Imported into the editor. Run the test or save it in this browser.";
  });
}
function pubInfo() {
  const b = versions.get($("#pub").value),
    id = leaf(b),
    history = submissions.get(id);
  $("#pub-fields").innerHTML = details([
    ["Network", "Bitcoin mainnet"],
    ["Fingerprint", "<code>" + id + "</code>"],
    [
      "Inscription content",
      size(publication(b, locations)).toLocaleString() + " bytes · JSON",
    ],
    [
      "Includes",
      locations.has(b.layers.at(-1).parent)
        ? "New adapter only, with a verified parent inscription reference"
        : b.layers.length +
          " adapter layer(s), parent fingerprints and foundation reference",
    ],
    ["Miner fee", "Shown by your wallet before approval"],
  ]);
  $("#command").textContent =
    "ord wallet inscribe --fee-rate <sats/vB> --file " + filename(b);
  $("#receipts").innerHTML = history
    ? '<p class="note">Wallet submission · ' +
      ex("https://mempool.space/tx/" + history.tx, "Inspect transaction") +
      "</p>" +
      btn("Check inscription", "restore/" + history.tx + "i0/" + id)
    : "";
  $("#publish").disabled = Boolean(history || locations.has(id));
  if (locations.has(id))
    $("#receipts").innerHTML =
      "<p>Confirmed inscription · " +
      ex(
        "https://ordinals.com/inscription/" + locations.get(id),
        "Open record",
      ) +
      "</p>";
}
function handle(fn) {
  const rev = revision;
  return async (e) => {
    e?.preventDefault();
    try {
      await fn(e);
    } catch (err) {
      if (rev === revision) message(err.message || String(err));
    }
  };
}
function syncFileName(input) {
  const name = input.files[0]?.name || "No file selected";
  document.getElementById(input.getAttribute("aria-describedby")).textContent =
    name;
}
function prepareFilePickers() {
  for (const input of main.querySelectorAll('input[type="file"]')) {
    input.setAttribute("aria-label", input.labels[0].textContent.trim());
    const picker = document.createElement("span");
    picker.className = "file-picker";
    picker.innerHTML =
      '<span class="file-trigger"><span aria-hidden="true">Choose file</span></span><span class="file-name"></span>';
    input.before(picker);
    const name = picker.lastElementChild;
    name.id = input.id + "-name";
    input.setAttribute("aria-describedby", name.id);
    input.title = "Choose file";
    picker.firstElementChild.append(input);
    input.addEventListener("change", () => syncFileName(input));
    syncFileName(input);
  }
}
main.addEventListener(
  "invalid",
  (event) => {
    if (event.target.validity.valueMissing)
      event.target.setCustomValidity("Please fill out this field.");
  },
  true,
);
main.addEventListener("input", (event) => {
  if (event.target.validity?.customError) event.target.setCustomValidity("");
});
function wire(route, id, expected) {
  prepareFilePickers();
  if (route === "verify") {
    let fileCheck = 0;
    $("#verify-file").onchange = async (e) => {
      const result = $("#file-result");
      const current = ++fileCheck;
      result.textContent = "Checking file…";
      let verdict;
      try {
        verdict = await verifyFile(
          e.target.files[0],
          $("#verify-select").value,
        );
      } catch (err) {
        verdict = err.message;
      }
      if (current === fileCheck) result.textContent = verdict;
    };
    $("#verify-select").onchange = () => {
      fileCheck++;
      $("#verify-file").value = "";
      syncFileName($("#verify-file"));
      $("#file-result").textContent = "";
    };
    $("#verify-model").onclick = handle(async () => {
      const result = await run({
        kind: "verify",
        source: $("#verify-source").value,
      });
      message(
        "Verified " +
          result.parameters.toLocaleString("en-US") +
          " parameters and a " +
          result.context +
          "-token context.",
      );
    });
  }
  if ($("[data-cancel]")) $("[data-cancel]").onclick = () => stopJob?.();
  if (route === "studio") {
    const editor = $("#pairs"),
      source = $("#source"),
      panel = $("#training-report");
    let previewRevision = 0;
    const invalidate = () => {
      previewRevision++;
      if (panel.firstChild)
        message("Training set check cleared. Run it again after editing.");
      panel.replaceChildren();
    };
    editor.addEventListener("input", invalidate);
    source.addEventListener("change", invalidate);
    $("#check-training").onclick = handle(async () => {
      const request = ++previewRevision;
      panel.replaceChildren();
      parsePairs(editor.value);
      message("Checking training examples...");
      const report = await run({
        kind: "preview",
        text: editor.value,
        source: source.value,
      });
      if (!panel.isConnected) return;
      if (request !== previewRevision) {
        message("Examples or source changed. Run the check again.");
        return;
      }
      panel.innerHTML = trainingReport(report);
      message(
        report.errors.length
          ? "Training limits exceeded."
          : "Training set is within token limits.",
      );
    });
    $("#train").onsubmit = handle(async () => {
      const rev = revision;
      $("#completed").replaceChildren();
      const parent = versions.get($("#parent").value);
      const trainingText = $("#pairs").value;
      const pairs = parsePairs(trainingText);
      message("Loading verified model…");
      const b = await run({
        kind: "train",
        numeric: $("#numeric").checked,
        name: $("#branch-name").value,
        text: trainingText,
        parent,
        source: $("#source").value,
      });
      if (rev !== revision) return;
      add(b);
      chosen = leaf(b);
      let msg = "Branch saved to your library.";
      try {
        await remember(b);
      } catch {
        msg =
          "Browser storage unavailable. Download this package before closing the page.";
      }
      if (rev !== revision) return;
      message(msg);
      $("#completed").innerHTML =
        '<div class="actions">' +
        btn("Compare with parent", "compare/" + leaf(b), true) +
        '<button type="button" id="download-new">Download package</button><button type="button" id="download-examples">Download training text</button></div>' +
        '<p class="note">To check these examples later, open the <a href="#/model/' +
        leaf(b) +
        '/examples">training record</a>.</p>';
      $("#download-examples").onclick = () =>
        blobDownload(
          "ordbranch-examples-" + leaf(b).slice(0, 12) + ".txt",
          new Blob([pairs.map((pair) => pair.join(" => ")).join("\n") + "\n"], {
            type: "text/plain;charset=utf-8",
          }),
        );
      $("#download-new").onclick = () => blobDownload(filename(b), b);
    });
  }
  if (route === "compare" && $("#compare")) {
    wireTestSets();
    $("#compare").onsubmit = handle(() => compareRun([$("#prompt").value]));
    $("#run-test-set").onclick = handle(() => {
      const pairs = parseTestSet($("#test-pairs").value);
      return compareRun(
        pairs.map(([prompt]) => prompt),
        undefined,
        pairs.map(([, answer]) => answer),
      );
    });
    $("#benchmark").onclick = handle(() => compareRun(holdout));
    $("#replay").onchange = handle(async (e) => {
      const r = await boundedJson(e.target.files[0], 850000);
      check(
        r.runner === RUNNER &&
          Array.isArray(r.versions) &&
          r.versions.length === 2,
        "Unsupported replay receipt.",
      );
      await compareRun(r.prompts, r);
    });
  }
  if (route === "diff" && $("#diff-result")) {
    const refresh = () => {
      const a = $("#diff-left").value,
        b = $("#diff-right").value;
      $("#diff-result").innerHTML = diffResult(
        versions.get(a),
        versions.get(b),
      );
      history.replaceState(null, "", "#/diff/" + a + "/" + b);
    };
    $("#diff-left").onchange = $("#diff-right").onchange = refresh;
  }
  if (route === "library") {
    $("#library-query").oninput = (e) => {
      const found = libraryMatches(e.target.value);
      $("#library-results").innerHTML = found.length
        ? found.map(card).join("")
        : "<p>No versions match this search.</p>";
      $("#library-count").textContent = libraryCount(found.length);
    };
    $("#restore").onsubmit = handle(() =>
      restore($("#inscription").value.trim().toLowerCase()),
    );
    $("#import").onchange = handle(async (e) => {
      const b = await boundedJson(e.target.files[0], 380000);
      await remember(b);
      location.hash = "/model/" + leaf(b);
    });
  }
  if (route === "restore") handle(() => restore(id, expected))();
  if (route === "model" && $("#corpus-check")) {
    wireCorpusPanel(versions.get(id));
    if (expected === "examples") $("#corpus-layer").focus();
  }
  if (route === "model" && $("#export"))
    $("#export").onclick = () =>
      blobDownload(filename(versions.get(id)), versions.get(id));
  if (route === "model" && locations.has(id)) {
    const url = new URL(location.href);
    url.hash = "/restore/" + locations.get(id) + "/" + id;
    const p = document.createElement("p"),
      a = document.createElement("a");
    a.href = url.href;
    a.textContent = "Shareable inscription link";
    p.append(a);
    main.append(p);
  }
  if (route === "publish") {
    pubInfo();
    $("#pub").onchange = () => {
      message("");
      pubInfo();
    };
    $("#export").onclick = () => {
      const b = versions.get($("#pub").value);
      blobDownload(filename(b), publication(b, locations));
    };
    $("#publish").onclick = handle(async () => {
      const b = versions.get($("#pub").value),
        key = leaf(b),
        button = $("#publish"),
        sel = $("#pub"),
        rev = revision;
      await validate(b);
      button.disabled = true;
      sel.disabled = true;
      try {
        const submit = async () => {
          check(
            !(await readAll("publishes")).some((s) => s.id === key),
            "A wallet submission already exists. Check the receipt first.",
          );
          message(
            "Review the inscription and fee in your wallet. Wallet approval broadcasts on mainnet.",
          );
          const { publish } = await import("./wallet.js");
          const tx = await publish(JSON.stringify(publication(b, locations)));
          const item = { id: key, tx };
          submissions.set(key, item);
          try {
            await put("publishes", item);
          } catch {
            throw Error(
              "Wallet submitted " +
                tx +
                ". Save the transaction ID; browser storage failed.",
            );
          }
          if (revision === rev)
            message(
              "Wallet submitted the transaction. Confirmation and inscription indexing can take time.",
            );
        };
        if (navigator.locks)
          await navigator.locks.request("ordbranch-publish-" + key, submit);
        else await submit();
      } finally {
        if (rev === revision) {
          sel.disabled = false;
          pubInfo();
        }
      }
    });
  }
}
function render() {
  const hadFocus = main.contains(document.activeElement);
  revision++;
  stopJob?.();
  const [route = "", id = "", expected = ""] = location.hash
    .replace(/^#\/?/, "")
    .split("/");
  const pages = {
    "": home,
    library,
    diff: diffPage,
    studio,
    compare,
    publish: publishPage,
    guide,
    model: modelPage,
    restore: () =>
      label(
        "Bitcoin mainnet",
        "Restore inscription.",
        "Checking the public transaction and package contents.",
      ) +
      state +
      btn("Open library", "library"),
  };
  const page = Object.hasOwn(pages, route)
    ? pages[route]
    : () => researchPage(route, id, versions, demo) ?? missing();
  document.title = route
    ? "OrdBranch · " +
      (route === "model" && versions.has(id)
        ? branchName(versions.get(id))
        : route === "diff"
          ? "Branch differences"
          : route.charAt(0).toUpperCase() + route.slice(1))
    : "OrdBranch";
  main.innerHTML = page(id, expected);
  showOfficialMint();
  main.className = route ? "main" : "front-main";
  $("#doc-side").innerHTML = sidebar(route, versions);
  document.querySelector(".body").scrollTop = 0;
  if (storageWarning)
    main.insertAdjacentHTML(
      "beforeend",
      '<p class="note">' + esc(storageWarning) + "</p>",
    );
  document.querySelectorAll("nav a").forEach((a) => {
    if (a.hash === "#/" + route) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (hadFocus) main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
  wire(route, id, expected);
}
async function start() {
  watchOfficialMint((mint) => {
    officialMint = mint;
    showOfficialMint();
  });
  document.getElementById("jump-index").onclick = () => {
    const first = document.querySelector("#doc-side a");
    if (first) {
      first.focus({ preventScroll: true });
      first.scrollIntoView({ block: "start" });
    }
  };
  await loadResearch();
  const r = await fetch("./script-branch.json");
  check(r.ok, "Bundled branch unavailable.");
  const example = await validate(await r.json());
  demo = leaf(example);
  add(example);
  try {
    for (const row of await readAll("versions")) {
      try {
        add(
          await validate(row.bundle),
          inscription.test(row.location) ? row.location : "",
        );
      } catch {
        /* Ignore corrupt local records. */
      }
    }
    for (const row of await readAll("publishes"))
      if (/^[0-9a-f]{64}$/.test(row.tx)) submissions.set(row.id, row);
  } catch {
    storageWarning =
      "Local storage is unavailable. Download newly trained branches to keep them.";
  }
  render();
  window.addEventListener("hashchange", render);
}
start().catch((e) => {
  main.innerHTML =
    label("Startup", "Workspace unavailable.", esc(e.message)) +
    '<button onclick="location.reload()">Retry</button>';
});
