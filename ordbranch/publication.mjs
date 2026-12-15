import { ROOT, leaf, validate, check } from "./branch.mjs";
import { onchain, inscription } from "./chain.mjs";

const type = "ordbranch/linked-layer-v1";
export function publication(bundle, locations) {
  const layer = bundle.layers.at(-1);
  const parent = locations.get(layer?.parent);
  return parent
    ? { format: type, base: ROOT, parentInscription: parent, layer }
    : bundle;
}
export async function resolvePublication(id, read = onchain, seen = new Set()) {
  check(
    inscription.test(id) && !seen.has(id) && seen.size < 12,
    "Invalid or circular inscription lineage.",
  );
  seen.add(id);
  const bytes = await read(id);
  check(bytes.length <= 380000, "Inscription exceeds the package limit.");
  const value = JSON.parse(new TextDecoder().decode(bytes));
  if (value?.format !== type) {
    const bundle = await validate(value);
    check(
      bundle.layers.length > 0,
      "The inscription must contain a trained branch.",
    );
    return [{ bundle, id }];
  }
  check(
    Object.keys(value).length === 4 && value.base === ROOT && value.layer,
    "Invalid linked layer.",
  );
  const parents = await resolvePublication(value.parentInscription, read, seen);
  const previous = parents.at(-1).bundle;
  check(
    leaf(previous) === value.layer.parent,
    "Parent inscription fingerprint mismatch.",
  );
  const bundle = await validate({
    ...previous,
    layers: [...previous.layers, value.layer],
  });
  return [...parents, { bundle, id }];
}
