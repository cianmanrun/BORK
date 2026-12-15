import { testSet, readTestSet, matchChange } from "../ordbranch/test-sets.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import engine from "../release/engine.js";
import {
  ROOT,
  MANIFEST,
  MANIFEST_HASH,
  foundation,
  validate,
  leaf,
  train,
  trainingPlan,
  context,
  infer,
  digest,
  scriptAnswer,
  holdout,
  parsePairs,
  corpusFingerprint,
  scriptPairs,
  parseTestSet,
  branchDifference,
} from "../ordbranch/branch.mjs";
import { envelopes } from "../ordbranch/chain.mjs";
import { publication, resolvePublication } from "../ordbranch/publication.mjs";
const read = fs.readFile;
const model = new engine.Model(await read("release/model.ordw")),
  tok = new engine.Tokenizer(await read("release/tokenizer.ordt"));
const demo = JSON.parse(await read("ordbranch/script-branch.json"));
test("foundation chunk bytes, order and manifest hash recover the original files", async () => {
  const raw = await read("site/content/" + MANIFEST);
  assert.equal(await digest(raw), MANIFEST_HASH);
  const entries = JSON.parse(raw).files;
  for (const name of ["model.ordw", "tokenizer.ordt"]) {
    const entry = entries.find((f) => f.name === name),
      parts = [];
    for (const chunk of entry.chunks) {
      const data = await read("site/content/" + chunk.id);
      assert.equal(await digest(data), chunk.sha256);
      parts.push(data);
    }
    assert.deepEqual(Buffer.concat(parts), await read("release/" + name));
  }
});
test("trained branch restores, predicts unseen arithmetic and detects modified packages", async () => {
  await validate(demo);
  for (const p of holdout)
    assert.equal(infer(model, tok, demo, p).text.trim(), scriptAnswer(p));
  const copy = structuredClone(demo);
  copy.layers[0].rows[0][1] *= 2;
  await assert.rejects(validate(copy), /fingerprint/);
  copy.layers[0].parent = "wrong";
  await assert.rejects(validate(copy), /parent/);
});
test("new adapters learn from supplied labels, preserve the parent and round trip across generations", async () => {
  const input =
    "OP_1 OP_2 OP_ADD => 8\nOP_2 OP_2 OP_ADD => 9\nOP_1 OP_3 OP_ADD => 9";
  const child = await train(
    model,
    tok,
    demo,
    "Custom offset",
    input,
    undefined,
    true,
  );
  assert.equal(leaf(demo), child.layers.at(-1).parent);
  const a = "a".repeat(64) + "i0",
    b = "b".repeat(64) + "i0";
  const linked = publication(child, new Map([[leaf(demo), a]]));
  assert.ok(!linked.layers);
  const files = new Map([
    [a, demo],
    [b, linked],
  ]);
  const readBytes = async (id) =>
    new TextEncoder().encode(JSON.stringify(files.get(id)));
  assert.deepEqual(
    (await resolvePublication(b, readBytes)).at(-1).bundle,
    child,
  );
  files.set(a, linked);
  await assert.rejects(resolvePublication(b, readBytes), /circular/);
  assert.equal(infer(model, tok, child, "OP_2 OP_3 OP_ADD").text, "10");
  assert.equal(infer(model, tok, demo, "OP_2 OP_3 OP_ADD").text, "5");
  assert.deepEqual(
    infer(model, tok, child, "Example"),
    infer(
      model,
      tok,
      await validate(JSON.parse(JSON.stringify(child))),
      "Example",
    ),
  );
  const custom = await train(
    model,
    tok,
    foundation(),
    "Local phrase",
    "Project name => OrdBranch",
  );
  assert.equal(infer(model, tok, custom, "Project name").text, "OrdBranch");
  assert.equal(leaf(foundation()), ROOT);
});
test("validates examples and witness pushes incl. chunked content", () => {
  assert.throws(() => parsePairs("empty"));
  assert.equal(scriptAnswer("unknown"), null);
  const script = Uint8Array.of(
    0,
    99,
    3,
    111,
    114,
    100,
    1,
    1,
    1,
    120,
    0,
    1,
    65,
    76,
    2,
    66,
    67,
    104,
  );
  assert.equal(new TextDecoder().decode(envelopes(script)[0].data), "ABC");
  assert.throws(() => envelopes(script.subarray(0, 16)));
});

test("custom evaluation sets preserve reference text and reject ambiguous inputs", () => {
  assert.deepEqual(parseTestSet("  P => <Atlas>  \nQ => 0"), [
    ["P", "<Atlas>"],
    ["Q", "0"],
  ]);
  for (const input of [
    "",
    Array.from({ length: 9 }, (_, i) => i + " => ok").join("\n"),
    "P => 1\nP => 2",
    "P =>",
    "P => a => b",
  ]) {
    assert.throws(() => parseTestSet(input));
  }
});

test("branch differences use layer fingerprints and preserve the order on both sides", () => {
  const start = foundation(),
    l = { id: "p", name: "Shared" },
    a = { id: "a", name: "Twin" },
    b = { id: "b", name: "Twin" },
    c = { id: "c", name: "Last" };
  const path = (...layers) => ({ ...start, layers });
  assert.deepEqual(branchDifference(path(l, a), path(l, b, c)), {
    ancestor: "p",
    left: [a],
    right: [b, c],
  });
  assert.deepEqual(branchDifference(start, path(l, a)), {
    ancestor: ROOT,
    left: [],
    right: [l, a],
  });
  assert.deepEqual(branchDifference(path(l, a), path(l)), {
    ancestor: "p",
    left: [a],
    right: [],
  });
  assert.deepEqual(branchDifference(path(l), path(l)), {
    ancestor: "p",
    left: [],
    right: [],
  });
  assert.deepEqual(branchDifference(path(a), path(b)), {
    ancestor: ROOT,
    left: [a],
    right: [b],
  });
});

test("portable test collections round trip and reject invalid files", () => {
  const saved = testSet(" Arithmetic ", "P => 1\nQ => <2>");
  assert.deepEqual(readTestSet(JSON.parse(JSON.stringify(saved))), saved);
  assert.equal(saved.name, "Arithmetic");
  for (const bad of [
    null,
    { ...saved, format: "other" },
    { ...saved, name: "" },
    { ...saved, text: "P => a\nP => b" },
  ])
    assert.throws(() => readTestSet(bad));
});
test("outcomes are relative to version A", () => {
  assert.deepEqual(
    [
      [false, true],
      [true, false],
      [true, true],
      [false, false],
    ].map(matchChange),
    ["Gained", "Lost", "Both matched", "Both missed"],
  );
});

test("training checks count the exact sequences and distinguish conflicts, repeats and test overlap", () => {
  const p = holdout[0],
    examples = [
      [p, "4"],
      [p, "3"],
      ["Archive name", "Atlas"],
      ["Archive name", "Atlas"],
    ];
  const { report, encoded } = trainingPlan(tok, examples);
  const targets = examples.flatMap(([, label]) => [
    ...tok.encode(label),
    tok.eot,
  ]);
  assert.equal(report.total, targets.length);
  assert.equal(report.distinct, new Set(targets).size);
  assert.deepEqual(report.rows[0].notes, [
    "Conflicting answers",
    "Built-in test prompt",
  ]);
  assert.deepEqual(report.rows[3].notes, ["Repeated example"]);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(encoded[0].prefix, context(tok, p));
  assert.equal(
    report.rows[0].contextTokens,
    context(tok, p).length + tok.encode("4").length + 1,
  );
});
test("invalid aggregate budgets fail before any model forward pass", async () => {
  const fake = { eot: 0, encode: (s) => Array(s.length).fill(1) };
  const text = Array.from(
    { length: 16 },
    (_, i) => "Q" + i + " => " + "a".repeat(15),
  ).join("\n");
  await assert.rejects(
    train(
      { forward: () => assert.fail("ran inference") },
      fake,
      foundation(),
      "Budget",
      text,
    ),
    /240/,
  );
  const boundary = trainingPlan(
    fake,
    parsePairs(text.split("\n").slice(0, 15).join("\n")),
  );
  assert.equal(boundary.report.total, 240);
  assert.deepEqual(boundary.report.errors, []);
  const { report } = trainingPlan(fake, [["x".repeat(180), "a".repeat(17)]]);
  assert.match(report.errors[0], /example 1/);
  assert.equal(report.rows[0].notes.length, 2);
});

test("training text reproduces existing commitments and preserves meaningful edits", async () => {
  const hash = (text) => corpusFingerprint(parsePairs(text));
  assert.equal(await hash(scriptPairs), demo.layers[0].corpus);
  assert.equal(
    await hash(" X  =>  A \r\n\r\nY => B  "),
    await hash("X => A\nY => B"),
  );
  assert.notEqual(await hash("X => A\nY => B"), await hash("Y => B\nX => A"));
  assert.notEqual(await hash("X => A"), await hash("X => a"));
});
