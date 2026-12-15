import {
  ROOT,
  MANIFEST,
  MANIFEST_HASH,
  digest,
  check,
  leaf,
  size,
  scriptPairs,
  holdout,
  scriptAnswer,
} from "./branch.mjs";

const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const route = (path, label) =>
  '<a href="#/' + esc(path) + '">' + esc(label) + "</a>";
const url = (href, label) =>
  '<a href="' + esc(href) + '">' + esc(label) + "</a>";
const num = (v) => v.toLocaleString("en-US");
const code = (v) => "<code>" + esc(v) + "</code>";
const title = (t) => '<h1 class="t-page">' + esc(t) + "</h1>";
const h = (t) => '<h2 class="sec-head">' + esc(t) + "</h2>";
const p = (s) => '<p class="para">' + s + "</p>";
const kv = (k, v) =>
  '<div class="kv"><span>' +
  esc(k) +
  '</span><span class="t-mono v">' +
  esc(v) +
  "</span></div>";
const rows = (heads, data) =>
  '<div class="scroll-table"><table class="tb"><thead><tr>' +
  heads.map((v) => '<th scope="col">' + esc(v) + "</th>").join("") +
  "</tr></thead><tbody>" +
  data
    .map((r) => "<tr>" + r.map((v) => "<td>" + v + "</td>").join("") + "</tr>")
    .join("") +
  "</tbody></table></div>";
const sec = (s, body) => h(s) + body;
const reader = (f) =>
  url(
    "./release-files/" + f.name.split("/").map(encodeURIComponent).join("/"),
    f.name,
  );
const inspect = (id) =>
  url("./inscription/" + id + "/", id.slice(0, 10) + "…" + id.slice(-7));
const git = "https://github.com/cianmanrun/BORK/blob/main/";
export const contents = [
  ["", "Abstract"],
  ["paper", "Working paper"],
  ["state", "Foundation state"],
  ["inscriptions", "Inscription register"],
  ["adapter", "Adapter format"],
  ["lineage", "Version lineage"],
  ["corpus", "Training canon"],
  ["library", "Model library"],
  ["studio", "Branch studio"],
  ["compare", "Compare & replay"],
  ["publish", "Publish on Bitcoin"],
  ["files", "Release files"],
  ["source", "Source listing"],
  ["verify", "Verification"],
  ["notes", "Development notes"],
  ["guide", "User guide"],
];
let m, index, canon;
export async function loadResearch() {
  const get = async (path) => {
    const r = await fetch(path);
    check(r.ok, "Release record unavailable. Reload to retry.");
    return r;
  };
  const [raw, idx, docs] = await Promise.all([
    get("./content/" + MANIFEST).then((r) => r.arrayBuffer()),
    get("./pieces.json").then((r) => r.json()),
    get("./canon-index.json").then((r) => r.json()),
  ]);
  check(
    (await digest(raw)) === MANIFEST_HASH,
    "Release manifest checksum mismatch.",
  );
  m = JSON.parse(new TextDecoder().decode(raw));
  index = idx;
  canon = docs;
}
function blocks() {
  const a = new Map();
  for (const v of index.pieces) {
    if (!v.block) continue;
    const b = a.get(v.block.h) || { height: v.block.h, bytes: 0, n: 0 };
    b.bytes += v.bytes;
    b.n++;
    a.set(b.height, b);
  }
  return [...a.values()].sort((a, b) => a.height - b.height);
}
function chart() {
  const b = blocks(),
    sum = b.reduce((s, v) => s + v.bytes, 0);
  if (!b.length) return p("No confirmed blocks in the release record.");
  let total = 0,
    pts = b.map((v) => {
      total += v.bytes;
      return [
        42 +
          ((v.height - b[0].height) * 300) /
            Math.max(1, b.at(-1).height - b[0].height),
        105 - (total * 85) / sum,
      ];
    });
  const line = "M42,105 " + pts.map(([x, y]) => "H" + x + "V" + y).join(" ");
  return (
    '<figure><figcaption class="caption">Foundation bytes confirmed, by Bitcoin block</figcaption><svg viewBox="0 0 360 132" role="img" aria-label="Cumulative confirmed release bytes"><path d="M42 20H344M42 62H344M42 105H344" stroke="#dedbd3" fill="none"/><path d="' +
    line +
    ' V105H42Z" fill="#fff0c0"/><path d="' +
    line +
    '" fill="none" stroke="#bd870f" stroke-width="2"/><text x="0" y="23">' +
    (sum / 1e6).toFixed(1) +
    ' MB</text><text x="12" y="107">0</text><text x="42" y="124">' +
    b[0].height +
    '</text><text text-anchor="end" x="344" y="124">' +
    b.at(-1).height +
    "</text></svg></figure>"
  );
}
const abstract =
  "OrdBranch studies how a language model stored in Bitcoin inscriptions can acquire independently reproducible branches. A reader reconstructs the original Brok weights and tokenizer, supplies a set of prompt–answer pairs, and fits new output weights locally. A branch records its parent, its training-set fingerprint and the weight changes needed to reconstruct it. An experiment can then be exported with both model versions and their generated token sequences. Another reader can repeat the run in a fresh browser and check the result.";
export function researchHome(versions, demo, officialMint, pumpHref) {
  const b = versions.get(demo);
  const groups = index.groups.map((g) => {
    const items = index.pieces.filter((p) => p.group === g.id);
    return [
      route("inscriptions/" + g.id, g.title),
      num(items.length),
      num(items.reduce((s, i) => s + i.bytes, 0)),
    ];
  });
  return (
    '<p class="submitted t-small italic ink2">[Foundation release: ' +
    esc(m.deployed.slice(0, 10)) +
    ' UTC]</p><div class="titleblock"><div class="square"><img src="./icon.png" alt="OrdBranch arch mark"></div><div><h1 class="t-title mb4">OrdBranch: Reproducible Model Branches on Bitcoin</h1><p>' +
    route("model/" + ROOT, "Brok v0.1 (foundation)") +
    " · " +
    route("model/" + demo, "Script arithmetic (worked example)") +
    " · " +
    route("verify", "Verification methods") +
    "</p></div></div>" +
    p("<b>Abstract:</b> " + abstract) +
    '<div class="fields">' +
    [
      [
        "Subjects",
        "Machine Learning (cs.LG); Cryptography and Security (cs.CR)",
      ],
      [
        "Foundation authors",
        esc(m.author.handle) +
          ", " +
          esc(m.author.with.join(", ")) +
          " / " +
          esc(m.author.crew),
      ],
      [
        "Model",
        num(m.model.params) +
          " parameters; " +
          m.model.config.seq_len +
          "-token context",
      ],
      ["Foundation weights", code(ROOT)],
      ["Release manifest", inspect(MANIFEST)],
      [
        "Code and data",
        route("source", "Reference code") +
          " · " +
          route("files", "Downloadable files") +
          " · " +
          route("corpus", "Source texts"),
      ],
      [
        "Worked example",
        b.layers.at(-1).examples +
          " labeled training pairs; " +
          num(size(b)) +
          " portable bytes",
      ],
      [
        "Run the experiment",
        route("studio", "Train a branch") +
          " · " +
          route("compare", "Compare answers") +
          " · " +
          route("publish", "Publish an adapter"),
      ],
      [
        "CA",
        officialMint
          ? `<a href="${esc(pumpHref)}" target="_blank" rel="noopener noreferrer">${code(officialMint)}</a>`
          : code("TBA"),
      ],
    ]
      .map(
        ([k, v]) =>
          '<div class="r"><b>' + k + ":</b> <span>" + v + "</span></div>",
      )
      .join("") +
    "</div>" +
    sec(
      "Release history",
      p(
        "The foundation release was inscribed in " +
          blocks().length +
          " Bitcoin blocks. Its manifest identifies " +
          m.files.length +
          " named files. OrdBranch adds local adapter fitting, parent-linked publication and replay receipts. " +
          route("notes", "Read the development record") +
          ".",
      ),
    ) +
    '<div class="front-band"><div>' +
    h("How to read this experiment") +
    p(
      "Start with the foundation state to see the model geometry and where its weights live. The inscription register links each piece to its transaction. In the studio, a new training set creates a different version without overwriting its parent.",
    ) +
    p(
      "In the comparison lab, use a held-out prompt or enter your own. Receipts carry the two versions and output tokens so a second reader can repeat the result.",
    ) +
    "</div><div>" +
    chart() +
    "</div><div>" +
    h("Archive composition") +
    rows(["Group", "Pieces", "Bytes"], groups) +
    "</div></div>" +
    sec(
      "Versions in this release",
      rows(
        ["Version", "Record", "Run"],
        [
          [
            route("model/" + ROOT, "Brok v0.1"),
            "Bitcoin foundation",
            route("model/" + ROOT, "Inspect version"),
          ],
          [
            route("model/" + demo, "Script arithmetic"),
            "Bundled example file",
            route("model/" + demo, "Inspect version"),
          ],
        ],
      ),
    ) +
    sec(
      "Latest confirmed foundation inscriptions",
      p(
        "The ten entries below are sorted by confirmation height. Pieces confirmed together follow the order in the archived release register. " +
          route("inscriptions", "Inspect the complete register") +
          ".",
      ) +
        rows(
          ["Block", "Piece", "Part", "Bytes", "Inscription"],
          index.pieces
            .filter((piece) => piece.block)
            .sort((a, b) => b.block.h - a.block.h)
            .slice(0, 10)
            .map((piece) => [
              piece.block.h,
              esc(piece.label),
              piece.part + "/" + piece.parts,
              num(piece.bytes),
              inspect(piece.id),
            ]),
        ),
    )
  );
}
export function sidebar(routeKey, versions) {
  const i = contents.findIndex((x) => x[0] === routeKey),
    near = i < 0 ? 7 : i;
  const sect = (k, body) =>
    '<div class="side-sec"><div class="t-head">' +
    k +
    "</div>" +
    body +
    "</div>";
  return (
    sect(
      "Contents",
      contents
        .map(
          ([k, v]) =>
            '<a href="#/' +
            k +
            '" ' +
            (k === routeKey ? 'aria-current="page"' : "") +
            ">" +
            v +
            "</a>",
        )
        .join(""),
    ) +
    sect(
      "Current browse context",
      '<div>cs.LG / Bitcoin inscriptions</div><div class="inline">' +
        route(
          contents[(near + contents.length - 1) % contents.length][0],
          "‹ previous",
        ) +
        " | " +
        route(contents[(near + 1) % contents.length][0], "next ›") +
        "</div>",
    ) +
    sect(
      "References &amp; verification",
      route("paper", "Working paper") +
        route("files", "Release manifest and downloads") +
        route("verify", "Verify a file or reconstruct weights"),
    ) +
    sect(
      "Foundation state",
      kv("parameters", num(m.model.params)) +
        kv("context", m.model.config.seq_len + " tokens") +
        kv("vocabulary", num(m.model.config.vocab_size)) +
        kv("weight bytes", num(m.model.bytes)) +
        kv("release pieces", index.pieces.length) +
        kv("source texts", canon.length),
    ) +
    sect(
      "Browser workspace",
      kv("known versions", versions.size) +
        kv("network", "Bitcoin mainnet") +
        kv("execution", "local browser") +
        route("library", "Import a branch"),
    ) +
    sect(
      "Source",
      url("https://github.com/cianmanrun/BORK", "OrdBranch repository") +
        url("./archive/", "Original foundation tracker"),
    )
  );
}
export function researchPage(key, id, versions, demo) {
  const cfg = m.model.config,
    files = m.files,
    b = versions.get(demo);
  switch (key) {
    case "paper":
      return (
        title("OrdBranch: Reproducible Model Branches on Bitcoin") +
        p("<i>Working paper · system design and evaluation</i>") +
        sec("Abstract", p(abstract)) +
        sec(
          "1. A recoverable foundation",
          p(
            "A model name cannot identify a particular sequence of bytes. The foundation manifest lists an ordered set of inscriptions for each file and records both chunk and file hashes. The loader checks these before constructing the transformer. A mirror and the transaction-witness reader share the same expected fingerprint. " +
              route("state", "Inspect the foundation") +
              ".",
          ),
        ) +
        sec(
          "2. A branch as a small weight update",
          p(
            "A branch fits output-projection rows to training examples while freezing the foundation. A parent fingerprint binds a layer to the version on which it was trained. The portable form includes ordered ancestors. The linked form can refer to an already inscribed parent. " +
              route("adapter", "Read the format") +
              ".",
          ),
        ) +
        sec(
          "3. An independently checkable comparison",
          p(
            "Compare runs the same prompt against two selected versions. For a small Script arithmetic experiment a separate evaluator computes the expected integer. A receipt captures token IDs for both outputs so decoding and scoring can be checked separately. " +
              route("compare", "Run the comparison") +
              ".",
          ),
        ) +
        sec(
          "4. Interpretation and limits",
          p(
            "The example includes a learned numeric head for matching Script pairs. It demonstrates a narrow capability, not general Bitcoin Script execution. A matching replay establishes agreement for one input, model lineage and runner revision. The corpus hash commits to the examples but does not disclose them or authenticate an author.",
          ),
        ) +
        sec(
          "5. Reproduce the worked example",
          p(
            "Open the studio, select the foundation as parent and load the Script example pairs. Train the branch and download the resulting JSON. In Compare, select the foundation and your trained version, then run the four held-out prompts. The expected answers below come from the separate arithmetic evaluator.",
          ) +
            rows(
              ["Held-out input", "Expected integer"],
              holdout.map((input) => [code(input), scriptAnswer(input)]),
            ),
        ) +
        sec(
          "6. Inspect what was preserved",
          p(
            "Export the comparison receipt, then open a fresh browser context and import it in Compare. The replay uses the recorded prompts and both ordered model versions. Inspect each output token sequence before interpreting an evaluation score. " +
              route("compare", "Open the replay controls") +
              ".",
          ),
        ) +
        sec(
          "7. From a local branch to a Bitcoin record",
          p(
            "The portable adapter can be evaluated directly from its file. Publication adds a Bitcoin inscription to the record. Select the version in Publish, inspect its size and parent, and review the wallet request. Once its transaction is confirmed, resolve the inscription and verify the recovered adapter against its version fingerprint. " +
              route("publish", "Inspect the publication workflow") +
              ".",
          ),
        ) +
        sec(
          "Materials",
          p(
            route("source", "Implementation") +
              " · " +
              route("corpus", "Foundation canon") +
              " · " +
              route("notes", "Development notes"),
          ),
        )
      );
    case "state":
      return (
        title("Foundation state") +
        p(
          "Geometry and release metadata read from the SHA-256-checked foundation manifest. The archived state describes this release, independent of the current Bitcoin tip.",
        ) +
        rows(
          ["Field", "Release value"],
          Object.entries({
            Model: m.model.name,
            Version: m.version,
            Network: m.chain,
            Parameters: num(m.model.params),
            "Stored weight bytes": num(m.model.bytes),
            "Bits per weight": m.model.bits_per_weight,
            Width: cfg.dim,
            Layers: cfg.n_layers,
            Heads: cfg.n_heads,
            "Feed-forward width": cfg.hidden_dim,
            Vocabulary: cfg.vocab_size,
            "Context window": cfg.seq_len,
            "SHA-256": code(ROOT),
          }),
        ) +
        sec(
          "Release blocks",
          rows(
            ["Block", "Pieces", "Bytes in block"],
            blocks().map((v) => [
              url(
                "https://mempool.space/block-height/" + v.height,
                String(v.height),
              ),
              v.n,
              num(v.bytes),
            ]),
          ),
        )
      );
    case "inscriptions": {
      const active = index.groups.some((g) => g.id === id) ? id : "",
        pieces = index.pieces.filter((v) => !active || v.group === active);
      return (
        title("Inscription register") +
        p(
          "Each line links one archived piece to its inscription record. The grouping and ordering come from the foundation tracker.",
        ) +
        p(
          [
            route("inscriptions", "All pieces"),
            ...index.groups.map((g) => route("inscriptions/" + g.id, g.title)),
          ].join(" · "),
        ) +
        rows(
          ["Piece", "Part", "Bytes", "Block", "Record"],
          pieces.map((v) => [
            esc(v.label),
            v.part + "/" + v.parts,
            num(v.bytes),
            v.block?.h ?? "Unconfirmed",
            inspect(v.id),
          ]),
        )
      );
    }
    case "adapter":
      return (
        title("Output adapter format") +
        p(
          "An OrdBranch file stores changed output rows alongside their parent and training-set fingerprints. The foundation stays reconstructible under its original hash.",
        ) +
        rows(
          ["Field", "Encoding or role"],
          [
            ["format", "ordbranch/output-adapter-v1"],
            ["base", "SHA-256 of the foundation weights"],
            ["parent", "Fingerprint of the preceding version"],
            ["corpus", "SHA-256 of the ordered training pairs"],
            [
              "rows",
              "Token ID, positive scale and 384 signed int8 values encoded in base64",
            ],
            ["numeric", "Optional learned coefficients per opcode"],
            ["id", "SHA-256 of the canonical layer payload"],
          ],
        ) +
        sec(
          "Worked adapter",
          rows(
            ["Field", "Observed value"],
            [
              ["Example file", route("model/" + demo, "Script arithmetic")],
              ["Weight rows", b.layers.at(-1).rows.length],
              ["Portable bytes", size(b)],
              [
                "Numeric rules",
                b.layers
                  .at(-1)
                  .numeric.map((r) => esc(r.join("  ")))
                  .join("<br>"),
              ],
            ],
          ),
        ) +
        sec(
          "Create and restore",
          p(
            "Export the portable JSON to carry the complete lineage. When a verified parent inscription is known, Publish can inscribe just the new layer and its parent reference. " +
              route("studio", "Open the studio") +
              " · " +
              route("publish", "Review a package") +
              ".",
          ),
        )
      );
    case "lineage":
      return (
        title("Version lineage") +
        p(
          "Every version available in this browser is listed with its immediate parent. Importing a portable file also restores its intermediate adapters.",
        ) +
        rows(
          ["Version", "Parent", "Depth", "Fingerprint"],
          Array.from(versions, ([k, v]) => {
            const parent = v.layers.at(-1)?.parent;
            return [
              route(
                "model/" + k,
                v.layers.at(-1)?.name || m.model.name + " v" + m.version,
              ),
              parent
                ? route(
                    "model/" + parent,
                    versions.get(parent)?.layers.at(-1)?.name || "Brok v0.1",
                  )
                : "Foundation",
              v.layers.length,
              code(k),
            ];
          }),
        ) +
        p(
          route("library", "Restore another lineage") +
            " · " +
            route("studio", "Train a child version"),
        )
      );
    case "corpus":
      return (
        title("Training canon") +
        p(
          "The foundation release includes these " +
            canon.length +
            " source texts. Dates and bylines below are transcribed from the headers of the archived editions. OrdBranch training pairs are supplied separately by each branch creator.",
        ) +
        rows(
          ["Archived text", "Author", "Document date", "Bytes"],
          canon.map((d) => [
            url("./release-files/" + d.name, d.title),
            esc(d.author),
            esc(d.date),
            num(d.bytes),
          ]),
        ) +
        sec(
          "Branch training examples",
          p(
            route("studio", "Open or edit the eight worked example pairs") +
              " · " +
              route("adapter", "See what the adapter file records"),
          ),
        )
      );
    case "files":
      return (
        title("Release files") +
        p(
          "Download the named bytes or inspect the constituent inscriptions. SHA-256 is calculated over each complete file. " +
            route("verify", "Check a downloaded file") +
            ".",
        ) +
        p(
          url("./content/" + MANIFEST, "Download original manifest JSON") +
            " · " +
            url("./script-branch.json", "Download the trained example package"),
        ) +
        rows(
          ["File", "Role", "Bytes", "Chunks"],
          files.map((f) => [
            reader(f),
            esc(f.role),
            num(f.bytes),
            f.chunks.length,
          ]),
        )
      );
    case "source":
      return (
        title("Source listing") +
        p(
          "Read the archived foundation implementation alongside the versioned OrdBranch training and publication code.",
        ) +
        sec(
          "OrdBranch implementation",
          rows(
            ["Source", "Purpose"],
            [
              [
                "branch.mjs",
                "Training, quantization, inference and fingerprints",
              ],
              ["worker.js", "Manifest, chunk and assembled-weight checks"],
              [
                "chain.mjs",
                "Read inscription envelopes from Bitcoin witnesses",
              ],
              [
                "publication.mjs",
                "Resolve linked layers and validate their ancestry",
              ],
              ["wallet.mjs", "Pass a reviewed inscription to Xverse"],
              ["store.mjs", "Browser-local branch and publication records"],
            ].map(([f, s]) => [url(git + "ordbranch/" + f, f), s]),
          ),
        ) +
        sec(
          "Foundation reference sources",
          rows(
            ["File", "Role", "Bytes"],
            files
              .filter((f) =>
                [
                  "reference-runner",
                  "browser-engine",
                  "training-code",
                  "spec",
                ].includes(f.role),
              )
              .map((f) => [reader(f), esc(f.role), num(f.bytes)]),
          ),
        )
      );
    case "verify":
      return (
        title("Verification") +
        p(
          "Check an archived file by its bytes, or run an independent reconstruction of the model. All comparisons are performed on this device.",
        ) +
        rows(
          ["Claim", "Evidence", "Check"],
          [
            ["Foundation identity", inspect(MANIFEST), code(MANIFEST_HASH)],
            [
              "Weight integrity",
              route("inscriptions/model", "Weight and tokenizer inscriptions"),
              "Validate chunks, assemble files, validate complete hashes",
            ],
            [
              "Version ancestry",
              route("lineage", "Parent links"),
              "Recompute each ordered layer fingerprint",
            ],
            [
              "Matching output",
              route("compare", "Replay a receipt"),
              "Compare both generated token sequences",
            ],
          ],
        ) +
        sec(
          "Verify a release file",
          '<label>Expected file<select id="verify-select">' +
            files.map((f) => "<option>" + esc(f.name) + "</option>").join("") +
            '</select></label><label>Local file<input type="file" id="verify-file"></label><p id="file-result" role="status"></p>',
        ) +
        sec(
          "Reconstruct the foundation",
          '<label>Read from<select id="verify-source"><option value="mirror">Verified release mirror</option><option value="bitcoin">Bitcoin transaction witnesses</option></select></label><button id="verify-model">Verify model and tokenizer</button> <button data-cancel hidden>Cancel</button><p id="message" role="status" class="status"></p>',
        )
      );
    case "notes":
      return (
        title("Development notes") +
        p(
          "Implementation decisions for the first OrdBranch release. Each entry points to a way to inspect or repeat the result.",
        ) +
        sec(
          "Foundation recovery",
          p(
            "The loader reads a pinned manifest before allocating the model. It checks lengths and hashes during assembly, then checks the complete weights and tokenizer. " +
              route("verify", "Run the integrity check") +
              ".",
          ),
        ) +
        sec(
          "Training and holdouts",
          p(
            "The Script example was fitted to " +
              scriptPairs.split("\n").length +
              " examples. Its optional numeric head learns an affine rule for each opcode from independent examples. The following four prompts are withheld from that training set. Use Compare to obtain a fresh output and score for each version.",
          ),
        ) +
        rows(
          ["Held-out input", "Independent expected integer"],
          holdout.map((t) => [code(t), scriptAnswer(t)]),
        ) +
        sec(
          "Receipt portability",
          p(
            "A receipt includes the prompt list, both versions, token sequences and runner revision. Import it in a separate browser to rerun it. " +
              route("compare", "Open replay") +
              ".",
          ),
        ) +
        sec(
          "Publication status",
          p(
            "A local branch exists in this browser. A wallet transaction can still be unconfirmed. A shareable inscription record requires confirmed Bitcoin transaction data and an adapter whose fingerprint matches. " +
              route("publish", "Review publication") +
              ".",
          ),
        )
      );
    default:
      return null;
  }
}
export async function verifyFile(file, name) {
  const f = m.files.find((v) => v.name === name);
  check(file && f, "Choose a release file first.");
  check(
    file.size === f.bytes,
    "Size mismatch. Expected " +
      num(f.bytes) +
      " bytes; selected " +
      num(file.size) +
      ".",
  );
  const hash = await digest(await file.arrayBuffer());
  check(hash === f.sha256, "SHA-256 mismatch: " + hash);
  return "Verified " + f.name + " · " + num(f.bytes) + " bytes · " + hash;
}
