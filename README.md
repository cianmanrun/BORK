# OrdBranch

A browser-based studio for a Bitcoin-inscribed language model. Open the [live workspace](https://cianmanrun.github.io/BORK/) to run the foundation, train a branch, compare token sequences and publish a portable branch package. Model execution and training take place on the visitor's device.

## Use the workspace

The homepage mint and the pump.fun link read the same public configuration from the
`token-config` branch. A maintainer with repository write access can run
`python scripts/update_official_mint.py MINT` or pass `TBA` to clear it. The
writer uses the authenticated GitHub CLI and a file-version check. Updating this
branch does not trigger the Pages workflow. The read-only API in `token-feed`
looks up the current Git ref and reads the JSON by immutable commit ID. It needs
no GitHub credential. Visible tabs apply newer revisions without reloading and
catch up when reopened.

The home page includes a 16-section reading index. The working paper explains the experiment, the inscription register links all 65 foundation pieces, and the release catalog provides all 44 named files. The verification page compares a local file against its published SHA-256 and can reconstruct the original model and tokenizer. The 14 archived source texts retain the titles, dates and authors listed in their original headers.

- **Library** lists the original Brok v0.1 foundation, the bundled Script arithmetic example and locally saved branches. Restore a confirmed inscription by ID or import an exported JSON file.
- **Studio** fits quantized output-projection changes from user-supplied prompt/answer pairs. An optional numeric head learns per-opcode affine coefficients from independent examples. A saved branch can be the parent of another.
- **Compare** runs greedy inference and includes an independent arithmetic checker, four held-out prompts and downloadable replay receipts containing both branches.
- **Publish** sends the exact reviewed JSON to the user's Xverse inscription approval window. The wallet controls fees and broadcasts on approval. The same package can be inscribed with ord. A transaction receipt is distinct from a confirmed inscription. Confirmed versions can be shared by URL.
- **Guide** describes model attribution, training, verification and limitations.

The model is the original 15,735,168-parameter Ordinance / Brok release by Tetsuo, Boob Lazar and AgenC. Its archived artifacts stay byte-for-byte intact under site/content and release. The [original runner](https://cianmanrun.github.io/BORK/brok/) and [release tracker](https://cianmanrun.github.io/BORK/archive/) remain accessible.

## Run and verify

Double-click start.cmd on Windows or run python serve_ordbranch.py --open. The Python server builds the same static assets used on Pages in a temporary directory and listens on loopback. The published wallet bundle is included in the repo. Development requires Node 22+ for the following commands:

    npm ci
    npm test
    npm run wallet
    node ordbranch/example.mjs
    python build_pages.py --output _site --url http://127.0.0.1:8080
    python -m http.server 8080 --bind 127.0.0.1 --directory _site

The example generator trains from the original files. All imports validate their base, ordered parent fingerprints, adapter dimensions and quantized data. Portable files carry all intermediate adapters, never another copy of the foundation. A recorded corpus hash identifies the training inputs; it does not establish authorship or the truth of a model's answers. The default loader verifies mirrored inscription chunks; the independent witness option uses Bitcoin explorer services, not a full node on the visitor's device.
