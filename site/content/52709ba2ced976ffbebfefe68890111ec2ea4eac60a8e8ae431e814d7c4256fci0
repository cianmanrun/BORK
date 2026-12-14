"""Inscribe Ordinance with ord, in order: every chunk, then the manifest, then the page.

usage:
  python deploy.py DIST --chain regtest --fee-rate 1 \
      --ord "/path/to/ord --regtest --bitcoin-data-dir ... --data-dir ..." \
      --server-url http://127.0.0.1:8090 --cli "/path/to/bitcoin-cli -datadir=..." --mine
  Mainnet: --chain mainnet, your own ord flags, no --mine. --dry-run prices it all and
  broadcasts nothing.

Away from regtest nobody mines a block between two inscriptions. A node relays at most
101,000 vB of unconfirmed transactions in one chain and a full chunk takes 99,612, so each
inscription needs a confirmed output of its own:
  python deploy.py DIST --chain mainnet --fee-rate 1 --plan    what each inscription needs
  python fund.py DIST --chain mainnet ...                       one transaction pays them all
  python deploy.py DIST --chain mainnet --fee-rate 1 --funding ...    each spends its own

DIST/deploy.<chain>.json records each inscription under the SHA-256 of its bytes, the
moment ord returns. A rerun skips what the log holds, so it resumes where it stopped and
never pays twice for the same bytes. Before each call to ord the log names the file about
to go out; if a run dies inside that call, the next run stops and says which file to look
for in the wallet, because ord may have broadcast it.
"""
import argparse
import hashlib
import json
import shlex
import subprocess
import time
import urllib.request
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument("dist")
p.add_argument("--chain", required=True, choices=["regtest", "signet", "testnet", "mainnet"])
p.add_argument("--fee-rate", required=True, type=float, help="sat per vB")
p.add_argument("--ord", default="", help="the ord command with its chain and directory flags")
p.add_argument("--server-url", default="", help="URL of the ord server the wallet talks to")
p.add_argument("--wallet", default="ord", help="name of the ord wallet")
p.add_argument("--cli", default="", help="bitcoin-cli command; needed for --mine, and gives exact sizes")
p.add_argument("--postage", default="330sat", help="sats that stay with each inscription, written like 330sat")
p.add_argument("--mine", action="store_true", help="regtest: mine a block after each inscription")
p.add_argument("--wait", action="store_true", help="wait until ord indexes each inscription")
p.add_argument("--dry-run", action="store_true")
p.add_argument("--plan", action="store_true",
               help="write DIST/funding.<chain>.plan.json: the sats each inscription needs; calls nothing")
p.add_argument("--change", default=600, type=int,
               help="--plan: sats each output holds beyond its cost, so its commit transaction can pay change")
p.add_argument("--funding", action="store_true",
               help="spend the outputs in DIST/funding.<chain>.json, one per inscription (fund.py writes it)")
p.add_argument("--forget-pending", action="store_true",
               help="drop the note about a file whose inscription an earlier run did not record")
a = p.parse_args()
if not a.plan and not (a.ord and a.server_url):
    p.error("--ord and --server-url are required, except with --plan")
if not a.postage.removesuffix("sat").isdigit():
    p.error("--postage is a whole number of sats, written like 330sat")

# The two transactions ord makes for one inscription (SPEC.txt section 2 lays out the script).
PUSH_MAX = 520                          # data bytes in one script push
PUSH_OPCODES = ((75, 1), (255, 2), (PUSH_MAX, 3))  # a push of up to n bytes costs this many more
REVEAL_BASE = 94                        # reveal transaction without its witness: one input, one output
WITNESS_FIXED = 2 + 1 + 65 + 34         # marker and flag, item count, signature, control block
SCRIPT_FIXED = 33 + 1 + 2 + 4 + 2 + 1 + 1   # key, OP_CHECKSIG, OP_FALSE OP_IF, "ord", tag 1, OP_0, OP_ENDIF
SCRIPT_LENGTH_BYTES = ((252, 1), (65535, 3), (2 ** 32 - 1, 5))
CONTENT_TYPE_MAX = 32                   # ord names the type after the file's extension; none it uses here is longer
COMMIT_VSIZE = 154                      # one taproot input, the commit output, a change output
DUST = 330                              # the smallest taproot output a node relays
POSTAGE = int(a.postage.removesuffix("sat"))
WITNESS_SCALE = 4
SATS_PER_BTC = 100_000_000
NO_ID = "0" * 64 + "i0"                 # --plan: stands in for an inscription id, which has this length

D = Path(a.dist)
ORD, CLI = shlex.split(a.ord), shlex.split(a.cli)
QUIET = a.dry_run or a.plan                            # these never touch a real run's files
SFX = a.chain + (".dry-run" if a.dry_run else ".plan" if a.plan else "")
logp = D / f"deploy.{SFX}.json"
log = json.loads(logp.read_text()) if logp.exists() and not QUIET else {}
log.setdefault("chain", a.chain)
log.setdefault("fee_rate", a.fee_rate)
log.setdefault("started", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
done = log.setdefault("inscriptions", {})              # SHA-256 of the bytes -> what ord returned
used = []                                              # the records this version is made of


def save():
    if not QUIET:
        tmp = logp.with_suffix(".tmp")
        tmp.write_text(json.dumps(log, indent=1))
        tmp.replace(logp)


if a.forget_pending:
    log.pop("pending", None)
    save()
if log.get("pending"):
    raise SystemExit(
        f"An earlier run started to inscribe {log['pending']['name']} (sha256 {log['pending']['sha256']}) at "
        f"{log['pending']['at']} and did not record the result.\nLook for it in the wallet (ord wallet inscriptions). "
        f"If it is there, add its record to {logp} under that sha256. Then run again with --forget-pending.")


def sh(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(f"command failed: {' '.join(cmd[:3])} ...\n{r.stderr.strip()}")
    return r.stdout


def ord_height():
    return int(urllib.request.urlopen(a.server_url + "/blockheight", timeout=10).read())


def indexed(iid):
    req = urllib.request.Request(a.server_url + "/inscription/" + iid, headers={"Accept": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=10)
        return True
    except Exception:
        return False


WALLET = ORD + ["wallet", "--name", a.wallet, "--server-url", a.server_url]
_addr = []


def mine_and_sync():
    if not _addr:
        _addr.append(json.loads(sh(WALLET + ["receive"]))["addresses"][0])
    sh(CLI + ["generatetoaddress", "1", _addr[0]])
    target = int(sh(CLI + ["getblockcount"]))
    while ord_height() < target:
        time.sleep(0.2)


def tx_vsize(txid):
    try:
        return json.loads(sh(CLI + ["getrawtransaction", txid, "1"]))["vsize"] if CLI else None
    except SystemExit:
        return None


def cost(table, n):
    """The entry of a (limit, cost) table that covers n."""
    return next(c for limit, c in table if n <= limit)


def reveal_vsize(n):
    """Virtual size of the reveal transaction for n bytes of content."""
    full, rest = divmod(n, PUSH_MAX)
    body = full * (PUSH_MAX + cost(PUSH_OPCODES, PUSH_MAX)) + (rest + cost(PUSH_OPCODES, rest) if rest else 0)
    script = SCRIPT_FIXED + CONTENT_TYPE_MAX + cost(PUSH_OPCODES, CONTENT_TYPE_MAX) + body
    witness = WITNESS_FIXED + cost(SCRIPT_LENGTH_BYTES, script) + script
    return -(-(WITNESS_SCALE * REVEAL_BASE + witness) // WITNESS_SCALE)


def needs(n):
    """Virtual size and fee of the two transactions that inscribe n bytes, a little over what ord will count."""
    vsize = reveal_vsize(n) + COMMIT_VSIZE
    return vsize, -int(-vsize * a.fee_rate // 1)


def planned(path, name):
    """--plan: what this inscription needs in its funding output. Nothing is sent anywhere."""
    n = path.stat().st_size
    vsize, fees = needs(n)
    rec = {"name": name, "id": NO_ID, "bytes": n, "vsize": vsize, "fees": fees, "sats": fees + POSTAGE + a.change}
    used.append(rec)
    return rec


def funding_output(n, name):
    """--funding: the satpoint that pays to inscribe the n bytes of this file, after a look at the node."""
    o = SPEND.get(name)
    if o is None:
        raise SystemExit(f"{FUNDING.name} has no output for {name}: run --plan and fund.py again")
    least = needs(n)[1] + POSTAGE + DUST
    if o["sats"] < least:
        # ord would reach for a second coin, and every other coin in the wallet belongs to another file
        raise SystemExit(f"the funding output for {name} holds {o['sats']:,} sats; at {a.fee_rate} sat/vB "
                         f"these {n:,} bytes need {least:,}")
    if CLI:
        r = sh(CLI + ["gettxout", FUNDING_TX, str(o["vout"])]).strip()
        if not r:
            raise SystemExit(f"the funding output for {name} ({FUNDING_TX}:{o['vout']}) is spent, or the node "
                             f"does not know it")
        if not json.loads(r)["confirmations"]:
            raise SystemExit(f"the funding transaction {FUNDING_TX} has no confirmation yet")
    return f"{FUNDING_TX}:{o['vout']}:0"


def inscribe(path, name):
    if a.plan:
        return planned(path, name)
    data = path.read_bytes()
    key = hashlib.sha256(data).hexdigest()
    if key in done:
        used.append(done[key])
        return done[key]
    cmd = WALLET + ["inscribe", "--fee-rate", str(a.fee_rate), "--postage", a.postage, "--file", str(path)]
    if a.funding:
        cmd += ["--satpoint", funding_output(len(data), name)]
    if a.dry_run:
        cmd.append("--dry-run")
    log["pending"] = {"name": name, "sha256": key, "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    save()
    out = json.loads(sh(cmd))
    rec = {"name": name, "id": out["inscriptions"][0]["id"], "commit": out["commit"], "reveal": out["reveal"],
           "fees": out["total_fees"], "bytes": len(data), "vsize": round(out["total_fees"] / a.fee_rate)}
    done[key] = rec
    used.append(rec)
    del log["pending"]
    save()
    if not a.dry_run:
        if a.mine:
            mine_and_sync()
        if a.wait:
            while not indexed(rec["id"]):
                time.sleep(15)
        cv, rv = tx_vsize(rec["commit"]), tx_vsize(rec["reveal"])
        if cv and rv:
            rec["vsize"] = cv + rv                       # the node's own count replaces the estimate
            save()
    total = sum(r["fees"] for r in used)
    print(f"[{len(used):3d}/{N}] {name:36s} {rec['bytes']:>8,d} B  fee {rec['fees']:>9,d} sat  "
          f"total {total:>11,d} sat  {rec['id']}", flush=True)
    return rec


FUNDING = D / f"funding.{a.chain}.json"
SPEND, FUNDING_TX = {}, ""
if a.funding:
    if not FUNDING.exists():
        raise SystemExit(f"--funding needs {FUNDING}: fund.py writes it")
    funding = json.loads(FUNDING.read_text())
    SPEND, FUNDING_TX = {o["name"]: o for o in funding["outputs"]}, funding["txid"]

man = json.loads((D / "manifest.template.json").read_text())
N = sum(len(f["chunks"]) for f in man["files"]) + 2
for f in man["files"]:
    for c in f["chunks"]:
        c["id"] = inscribe(D / c["path"], c["path"])["id"]
        c.pop("path")
man["chain"] = a.chain
man["deployed"] = log["started"]
mp = D / f"manifest.{SFX}.json"
mp.write_bytes((json.dumps(man, indent=1, ensure_ascii=False) + "\n").encode())
mrec = inscribe(mp, "manifest.json")

engine = [f for f in man["files"] if f["role"] == "browser-engine"]
if len(engine) != 1 or len(engine[0]["chunks"]) != 1:
    raise SystemExit("the page needs the browser engine as one file in one inscription")
html = (D / "index.template.html").read_text()
for mark, value in (("__ORDINANCE_MANIFEST_SHA256__", hashlib.sha256(mp.read_bytes()).hexdigest()),
                    ("__ORDINANCE_MANIFEST__", mrec["id"]), ("__ORDINANCE_ENGINE__", engine[0]["chunks"][0]["id"])):
    if mark not in html:
        raise SystemExit(f"index.template.html has no {mark}")
    html = html.replace(mark, value)
hp = D / f"index.{SFX}.html"
hp.write_text(html)
hrec = inscribe(hp, "index.html")

if a.plan:
    plan = {"chain": a.chain, "fee_rate": a.fee_rate, "postage": a.postage, "change": a.change,
            "total_sats": sum(r["sats"] for r in used),
            "outputs": [{k: r[k] for k in ("name", "bytes", "vsize", "sats")} for r in used]}
    pp = D / f"funding.{a.chain}.plan.json"
    pp.write_text(json.dumps(plan, indent=1))
    print(f"{len(used)} outputs, {plan['total_sats']:,} sats ({plan['total_sats'] / SATS_PER_BTC:.8f} BTC): "
          f"{sum(r['fees'] for r in used):,} fees at {a.fee_rate} sat/vB, "
          f"{len(used) * POSTAGE:,} postage, {len(used) * a.change:,} change\nwrote {pp}")
    raise SystemExit(0)

# this version's inscriptions; the log may also hold files only an earlier version used
log["summary"] = {"inscriptions": len(used), "bytes": sum(r["bytes"] for r in used),
                  "fees_sat": sum(r["fees"] for r in used), "vsize": sum(r["vsize"] for r in used),
                  "fee_rate": a.fee_rate, "manifest": mrec["id"], "page": hrec["id"],
                  "fees_sat_whole_log": sum(r["fees"] for r in done.values())}
save()
print(json.dumps(log["summary"], indent=1))
print("page:", a.server_url + "/content/" + hrec["id"])
