"""Pay for an Ordinance deploy: one transaction that gives every inscription its own coin.

usage:
  python deploy.py DIST --chain mainnet --fee-rate 1 --plan
  python fund.py DIST --chain mainnet --fee-rate 1 --from-wallet NAME \
      --ord "ord --bitcoin-data-dir ... --data-dir ..." --server-url http://127.0.0.1:<port> \
      --cli "bitcoin-cli -datadir=..."
  python fund.py DIST --chain mainnet --cli "bitcoin-cli -datadir=..." --send

The first fund.py call reads DIST/funding.<chain>.plan.json, asks the ord wallet for one
address per inscription, and has the Bitcoin Core wallet NAME build and sign a transaction
that pays each address its amount. The rest goes back to NAME, or to --change. It prints the
transaction, keeps it in DIST/funding.<chain>.signed.json and broadcasts nothing.

The second call, with --send, broadcasts that same transaction and writes
DIST/funding.<chain>.json. Wait for one confirmation, then run deploy.py with --funding.
"""
import argparse
import json
import shlex
import subprocess
from pathlib import Path

SATS_PER_BTC = 100_000_000

p = argparse.ArgumentParser()
p.add_argument("dist")
p.add_argument("--chain", required=True, choices=["regtest", "signet", "testnet", "mainnet"])
p.add_argument("--cli", required=True, help="bitcoin-cli command for the node that holds both wallets")
p.add_argument("--from-wallet", default="", help="the Bitcoin Core wallet that pays")
p.add_argument("--fee-rate", type=float, help="sat per vB for this one transaction")
p.add_argument("--change", default="", help="address for what is left; default: a new address of --from-wallet")
p.add_argument("--ord", default="", help="the ord command with its chain and directory flags")
p.add_argument("--server-url", default="", help="URL of the ord server the wallet talks to")
p.add_argument("--wallet", default="ord", help="name of the ord wallet that will inscribe")
p.add_argument("--send", action="store_true", help="broadcast the transaction the last run signed")
a = p.parse_args()

D = Path(a.dist)
CLI = shlex.split(a.cli)
PLAN, SIGNED, FUNDING = (D / f"funding.{a.chain}.{kind}json" for kind in ("plan.", "signed.", ""))


def sh(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(f"command failed: {' '.join(cmd[:3])} ...\n{r.stderr.strip()}")
    return r.stdout.strip()


def rpc(*args, wallet=""):
    out = sh(CLI + ([f"-rpcwallet={wallet}"] if wallet else []) + list(args))
    return json.loads(out) if out.startswith(("[", "{")) else out


def btc(sats):
    return f"{sats / SATS_PER_BTC:.8f}"


def sats(amount):
    return round(amount * SATS_PER_BTC)


def addresses(n):
    cmd = shlex.split(a.ord) + ["wallet", "--name", a.wallet, "--server-url", a.server_url, "receive", "-n", str(n)]
    got = json.loads(sh(cmd))["addresses"]
    if len(got) != n or len(set(got)) != n:
        raise SystemExit(f"asked the ord wallet for {n} addresses, got {len(set(got))} different ones")
    return got


def build(outputs):
    """Have --from-wallet fund and sign a transaction that pays the outputs in order, change last."""
    options = {"fee_rate": a.fee_rate, "changePosition": len(outputs)}
    if a.change:
        options["changeAddress"] = a.change
    pay = [{o["address"]: btc(o["sats"])} for o in outputs]
    funded = rpc("walletcreatefundedpsbt", "[]", json.dumps(pay), "0", json.dumps(options), wallet=a.from_wallet)
    signed = rpc("walletprocesspsbt", funded["psbt"], wallet=a.from_wallet)
    final = rpc("finalizepsbt", signed["psbt"])
    if not final.get("complete"):
        raise SystemExit(f"the wallet {a.from_wallet} could not sign every input")
    return final["hex"], sats(funded["fee"])


def check(tx, outputs):
    """The decoded transaction must pay output i of the plan at position i, and nothing else but change."""
    vout = tx["vout"]
    if len(vout) not in (len(outputs), len(outputs) + 1):
        raise SystemExit(f"the transaction has {len(vout)} outputs, the plan has {len(outputs)}")
    for i, o in enumerate(outputs):
        if vout[i]["scriptPubKey"].get("address") != o["address"] or sats(vout[i]["value"]) != o["sats"]:
            raise SystemExit(f"output {i} of the transaction does not pay {o['sats']} sats to {o['address']}")
    return vout[len(outputs)] if len(vout) > len(outputs) else None


def show(tx, outputs, fee, change, payer, payee):
    paid = sum(o["sats"] for o in outputs)
    print(f"transaction {tx['txid']}\n  {len(tx['vin'])} input(s) from the wallet {payer}\n"
          f"  {len(outputs)} outputs to the ord wallet {payee}: {paid:,} sats ({btc(paid)} BTC)\n"
          f"  fee {fee:,} sats for {tx['vsize']:,} vB ({fee / tx['vsize']:.2f} sat/vB)")
    if change:
        print(f"  change {sats(change['value']):,} sats to {change['scriptPubKey'].get('address')}")


def prepare():
    if not (a.from_wallet and a.fee_rate and a.ord and a.server_url):
        raise SystemExit("to build the transaction give --from-wallet, --fee-rate, --ord and --server-url")
    if not PLAN.exists():
        raise SystemExit(f"{PLAN} is missing: run deploy.py with --plan first")
    plan = json.loads(PLAN.read_text())
    outputs = [dict(o, address=addr) for o, addr in zip(plan["outputs"], addresses(len(plan["outputs"])))]
    raw, fee = build(outputs)
    tx = rpc("decoderawtransaction", raw)
    change = check(tx, outputs)
    SIGNED.write_text(json.dumps({"chain": a.chain, "txid": tx["txid"], "hex": raw, "fee": fee,
                                  "from_wallet": a.from_wallet, "wallet": a.wallet,
                                  "plan": {k: plan[k] for k in ("fee_rate", "postage", "change", "total_sats")},
                                  "outputs": [dict(o, vout=i) for i, o in enumerate(outputs)]}, indent=1))
    show(tx, outputs, fee, change, a.from_wallet, a.wallet)
    print(f"signed and kept in {SIGNED}; nothing is broadcast. Run again with --send to broadcast it.")


def send():
    if not SIGNED.exists():
        raise SystemExit(f"{SIGNED} is missing: run without --send first")
    kept = json.loads(SIGNED.read_text())
    tx = rpc("decoderawtransaction", kept["hex"])
    change = check(tx, kept["outputs"])
    if tx["txid"] != kept["txid"] or kept["chain"] != a.chain:
        raise SystemExit(f"{SIGNED} does not hold the transaction it names")
    plan = json.loads(PLAN.read_text())["outputs"] if PLAN.exists() else []
    if [(o["name"], o["sats"]) for o in plan] != [(o["name"], o["sats"]) for o in kept["outputs"]]:
        raise SystemExit(f"{PLAN} no longer matches the signed transaction: build it again without --send")
    show(tx, kept["outputs"], kept["fee"], change, kept["from_wallet"], kept["wallet"])
    txid = rpc("sendrawtransaction", kept["hex"])
    record = {k: kept[k] for k in ("chain", "txid", "fee", "from_wallet", "wallet", "plan", "outputs")}
    FUNDING.write_text(json.dumps(record, indent=1))
    print(f"broadcast {txid}\nwrote {FUNDING}. After one confirmation: deploy.py ... --funding")


if a.send:
    send()
else:
    prepare()
