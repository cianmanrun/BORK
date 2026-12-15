import fs from "node:fs/promises";
import engine from "../release/engine.js";
import {
  foundation,
  train,
  infer,
  holdout,
  scriptAnswer,
  scriptPairs,
  validate,
} from "./branch.mjs";
const m = new engine.Model(await fs.readFile("release/model.ordw")),
  t = new engine.Tokenizer(await fs.readFile("release/tokenizer.ordt"));
const base = foundation(),
  branch = await train(
    m,
    t,
    base,
    "Script arithmetic",
    scriptPairs,
    undefined,
    true,
  );
await validate(branch);
const results = holdout.map((p) => [
  p,
  scriptAnswer(p),
  infer(m, t, base, p).text,
  infer(m, t, branch, p).text,
]);
await fs.writeFile("ordbranch/script-branch.json", JSON.stringify(branch));
console.log(results);
