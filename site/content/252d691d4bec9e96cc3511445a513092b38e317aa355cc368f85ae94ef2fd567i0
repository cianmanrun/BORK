"""Rebuild every Ordinance file from Bitcoin, given the manifest's inscription ID.

usage:
  python fetch.py MANIFEST_ID OUT --cli "bitcoin-cli -datadir=..."     from a node's raw transactions
  python fetch.py MANIFEST_ID OUT --server http://127.0.0.1:8090       from an ord server

With --cli this needs nothing but a Bitcoin node that can look up a transaction by ID
(txindex=1): it reads each inscription out of the witness, as SPEC.txt section 1 lays out.
Every chunk and every file is checked against the SHA-256 the manifest gives. Pass
--sha256 to check the manifest itself against a hash you trust.
"""
import argparse
import hashlib
import json
import shlex
import subprocess
import urllib.request
from pathlib import Path

OP_FALSE, OP_IF, OP_ENDIF = 0x00, 0x63, 0x68
OP_PUSHDATA1, OP_PUSHDATA2, OP_PUSHDATA4 = 0x4C, 0x4D, 0x4E
MAX_DIRECT_PUSH = 0x4B


def script_items(script):
    """Split a script into its items: bytes for a push, an int for any other opcode."""
    i = 0
    while i < len(script):
        op = script[i]
        i += 1
        if op > OP_PUSHDATA4:
            yield op
            continue
        if op <= MAX_DIRECT_PUSH:
            n = op
        else:
            width = {OP_PUSHDATA1: 1, OP_PUSHDATA2: 2, OP_PUSHDATA4: 4}[op]
            n = int.from_bytes(script[i:i + width], "little")
            i += width
        if i + n > len(script):
            raise ValueError("a push runs past the end of the script")
        yield script[i:i + n]
        i += n


def envelope_content(script):
    """The content of the first inscription envelope in a script."""
    items = list(script_items(script))
    for at in range(len(items) - 2):
        if items[at:at + 3] == [b"", OP_IF, b"ord"]:
            break
    else:
        raise ValueError("no inscription envelope in the script")
    at += 3
    while items[at] != b"":          # tag and value pairs, up to the empty push that opens the body
        at += 2
    end = items.index(OP_ENDIF, at)
    body = items[at + 1:end]
    if not all(isinstance(x, bytes) for x in body):
        raise ValueError("an opcode sits inside the inscription body")
    return b"".join(body)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("manifest_id")
    ap.add_argument("out")
    ap.add_argument("--cli", help="bitcoin-cli command for a node with txindex=1")
    ap.add_argument("--server", help="URL of an ord server")
    ap.add_argument("--sha256", help="the manifest's SHA-256, if you know it")
    a = ap.parse_args()
    if bool(a.cli) == bool(a.server):
        ap.error("give --cli or --server")

    def content(iid):
        txid, _, index = iid.partition("i")
        if index != "0":
            raise ValueError(f"{iid}: every Ordinance part is inscription 0 of its transaction")
        if a.server:
            return urllib.request.urlopen(f"{a.server}/content/{iid}", timeout=120).read()
        raw = subprocess.run(shlex.split(a.cli) + ["getrawtransaction", txid, "1"], capture_output=True, text=True, check=True)
        witness = json.loads(raw.stdout)["vin"][0]["txinwitness"]
        if len(witness) != 3:
            raise ValueError(f"{iid}: expected a signature, a script and a control block in the witness")
        return envelope_content(bytes.fromhex(witness[1]))

    def checked(iid, sha256, what):
        data = content(iid)
        if hashlib.sha256(data).hexdigest() != sha256:
            raise SystemExit(f"{what}: inscription {iid} does not match its SHA-256")
        return data

    raw = content(a.manifest_id)
    if a.sha256 and hashlib.sha256(raw).hexdigest() != a.sha256:
        raise SystemExit("the manifest does not match --sha256")
    manifest = json.loads(raw)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / "manifest.json").write_bytes(raw)
    total = 0
    for f in manifest["files"]:
        data = b"".join(checked(c["id"], c["sha256"], f["name"]) for c in f["chunks"])
        if len(data) != f["bytes"] or hashlib.sha256(data).hexdigest() != f["sha256"]:
            raise SystemExit(f"{f['name']}: the joined chunks do not match the file's SHA-256")
        path = out / f["name"]
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        total += len(data)
        print(f"{f['name']:32s} {len(data):>10,d} bytes  {len(f['chunks'])} inscription(s)  sha256 ok")
    # the canon's list, as the tests read it
    index = [dict(f["meta"], file=Path(f["name"]).name) for f in manifest["files"] if f["role"] == "canon"]
    (out / "canon" / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False) + "\n")
    print(f"{len(manifest['files'])} files, {total:,} bytes, all hashes match; manifest sha256 {hashlib.sha256(raw).hexdigest()}")


if __name__ == "__main__":
    main()
