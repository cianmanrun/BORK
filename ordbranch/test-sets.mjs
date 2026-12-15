import { check, digest, parseTestSet } from "./branch.mjs";

export const SET_FORMAT = "ordbranch/test-set-v1";
const prefix = "ordbranch:test-set:";

export function testSet(name, text) {
  check(
    typeof name === "string" &&
      name.trim().length > 0 &&
      name.trim().length <= 64 &&
      !/[\u0000-\u001f\u007f]/.test(name),
    "Enter a set name of 1-64 characters.",
  );
  check(
    typeof text === "string" && text.length <= 5000,
    "Invalid test set contents.",
  );
  const pairs = parseTestSet(text);
  return {
    format: SET_FORMAT,
    name: name.trim(),
    text: pairs.map((pair) => pair.join(" => ")).join("\n"),
  };
}

export function readTestSet(value) {
  check(
    value?.format === SET_FORMAT,
    "Choose an OrdBranch test set JSON file.",
  );
  return testSet(value.name, value.text);
}

export async function saveTestSet(set) {
  const id = await digest(JSON.stringify(set));
  localStorage.setItem(prefix + id, JSON.stringify(set));
  return id;
}

export function savedTestSets() {
  const entries = [];
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const set = readTestSet(JSON.parse(localStorage.getItem(key)));
      entries.push({ id: key.slice(prefix.length), set });
    } catch {
      /* Skip unreadable records in this browser. */
    }
  }
  return entries.sort(
    (a, b) => a.set.name.localeCompare(b.set.name) || a.id.localeCompare(b.id),
  );
}

export function removeTestSet(id) {
  localStorage.removeItem(prefix + id);
}

export function matchChange([a, b]) {
  if (a === b) return a ? "Both matched" : "Both missed";
  return b ? "Gained" : "Lost";
}
