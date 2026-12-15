"""Publish an official Solana mint (or TBA) without rebuilding Pages."""
import argparse
import base64
import json
import subprocess

BRANCH = "token-config"
API = "repos/cianmanrun/BORK/contents/official.json"


def parse_mint(value):
    if value == "TBA":
        return ""
    alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    if 32 <= len(value) <= 44 and all(ch in alphabet for ch in value):
        number = 0
        for ch in value:
            number = number * 58 + alphabet.index(ch)
        size = len(value) - len(value.lstrip("1")) + (number.bit_length() + 7) // 8
        if size == 32:
            return value
    raise argparse.ArgumentTypeError("Supply a 32-byte base58 Solana mint or TBA.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mint", type=parse_mint)
    mint = parser.parse_args().mint
    file = json.loads(subprocess.check_output(["gh", "api", API + "?ref=" + BRANCH]))
    previous = json.loads(base64.b64decode(file["content"]))
    revision = previous["revision"] + 1
    data = (json.dumps({"revision": revision, "mint": mint}, indent=2) + "\n").encode()
    request = {
        "branch": BRANCH, "sha": file["sha"], "message": f"Publish token configuration {revision}",
        "content": base64.b64encode(data).decode(),
    }
    result = subprocess.run(["gh", "api", "-X", "PUT", API, "--input", "-"],
                            input=json.dumps(request).encode(), stdout=subprocess.PIPE, check=True)
    print(f"Published revision {revision}: {mint or 'TBA'} ({json.loads(result.stdout)['commit']['sha'][:12]})")


if __name__ == "__main__":
    main()
