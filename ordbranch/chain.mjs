import { check } from "./branch.mjs";
export const inscription = /^([0-9a-f]{64})i(0|[1-9]\d{0,4})$/;
const bytes = (hex) =>
  Uint8Array.from(hex.match(/../g) || [], (pair) => parseInt(pair, 16));
function concat(parts) {
  const data = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    data.set(p, at);
    at += p.length;
  }
  return data;
}
function instructions(script) {
  const ops = [];
  let i = 0;
  while (i < script.length) {
    const op = script[i++];
    let length;
    if (op <= 75) length = op;
    else if (op >= 76 && op <= 78) {
      const count = 2 ** (op - 76);
      check(i + count <= script.length, "Incomplete witness push.");
      length = 0;
      for (let j = 0; j < count; j++) length += script[i++] * 2 ** (8 * j);
    }
    if (length === undefined) {
      ops.push(op);
      continue;
    }
    check(i + length <= script.length, "Incomplete witness data.");
    ops.push(script.subarray(i, i + length));
    i += length;
  }
  return ops;
}
export function envelopes(script) {
  const ops = instructions(script),
    out = [],
    decoder = new TextDecoder();
  for (let i = 0; i < ops.length - 3; i++) {
    if (
      ops[i]?.length !== 0 ||
      ops[i + 1] !== 99 ||
      decoder.decode(
        ops[i + 2] instanceof Uint8Array ? ops[i + 2] : undefined,
      ) !== "ord"
    )
      continue;
    let body = false,
      encoding = "",
      chunks = [],
      j = i + 3;
    for (; j < ops.length && ops[j] !== 104; j++) {
      const v = ops[j];
      check(v instanceof Uint8Array, "Unsupported inscription envelope.");
      if (body) chunks.push(v);
      else if (!v.length) body = true;
      else {
        const value = ops[++j];
        check(value instanceof Uint8Array, "Invalid inscription tag.");
        if (v.length === 1 && v[0] === 9) encoding = decoder.decode(value);
      }
    }
    check(j < ops.length, "Unterminated inscription envelope.");
    out.push({ data: concat(chunks), encoding });
    i = j;
  }
  return out;
}
export async function onchain(id) {
  const match = inscription.exec(id);
  check(
    match,
    "Enter a Bitcoin inscription ID (transaction ID followed by i and its index).",
  );
  let last;
  for (const api of [
    "https://mempool.space/api",
    "https://blockstream.info/api",
  ]) {
    try {
      const res = await fetch(api + "/tx/" + match[1], {
        signal: AbortSignal.timeout(18000),
      });
      check(res.ok, "Transaction unavailable from the Bitcoin explorer.");
      const tx = await res.json();
      check(
        tx.txid === match[1] && tx.status?.confirmed,
        "Transaction is unavailable or awaiting Bitcoin confirmation.",
      );
      const all = [];
      for (const input of tx.vin) {
        const w = [...(input.witness || [])];
        if (w.length >= 2 && w.at(-1)?.startsWith("50")) w.pop();
        if (
          w.length >= 2 &&
          /^(c0|c1)/i.test(w.at(-1)) &&
          (w.at(-1).length - 66) % 64 === 0
        )
          all.push(...envelopes(bytes(w.at(-2))));
      }
      const part = all[Number(match[2])];
      check(part, "No supported inscription at this index.");
      if (part.encoding) {
        const format = { br: "brotli", gzip: "gzip", deflate: "deflate" }[
          part.encoding
        ];
        check(
          format,
          "Unsupported inscription compression. Import the decoded package file instead.",
        );
        let decoder;
        try {
          decoder = new DecompressionStream(format);
        } catch {
          throw Error(
            "This browser cannot decompress this inscription. Import the decoded package file instead.",
          );
        }
        const stream = new Blob([part.data])
          .stream()
          .pipeThrough(decoder)
          .getReader();
        const chunks = [];
        let length = 0;
        try {
          for (;;) {
            const item = await stream.read();
            if (item.done) break;
            length += item.value.length;
            check(
              length <= 2_000_000,
              "Decoded inscription exceeds the supported chunk size.",
            );
            chunks.push(item.value);
          }
        } finally {
          await stream.cancel();
        }
        return concat(chunks);
      }
      return part.data;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
