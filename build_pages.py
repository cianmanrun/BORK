"""Build a GitHub Pages project site from the unmodified local archive."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path
from urllib.parse import urlsplit

from server import INDEX, PIECES, SITE, detail


def build(out, url):
    base = url.rstrip("/")
    prefix = urlsplit(base).path
    out.mkdir(parents=True, exist_ok=True)

    def write(name, body):
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(body, encoding="utf-8")

    def html(text):
        text = re.sub(r'((?:src|href)=")/(?!/)', lambda m: m[1] + prefix + "/", text)
        return text.replace("https://brok.agenc.ag/", base + "/").replace(
            "Inscription links open ordinals.com.", "Inscription links open the archived details.")

    for source in SITE.iterdir():
        if source.is_dir():
            shutil.copytree(source, out / source.name, dirs_exist_ok=True)
        elif source.suffix == ".html":
            path = "index.html" if source.stem == "index" else source.stem + "/index.html"
            write(path, html(source.read_text("utf-8")))
        elif source.name in {"tracker.js", "embed.js", "embed-root.js"}:
            js = source.read_text("utf-8")
            js = js.replace("ORD = 'https://ordinals.com'", "ORD = '" + prefix + "'")
            js = js.replace("https://brok.agenc.ag/", base + "/")
            js = js.replace("ORD + '/content/' + inscription(page)", "ORD + '/brok/'")
            js = js.replace("ORD + '/content/' + ROOT.page", "ORD + '/brok/'")
            for path in ("pieces.json", "engine.js", "content/"):
                js = js.replace("'/" + path + "'", "'" + prefix + "/" + path + "'")
            write(source.name, js.replace(" on ordinals.com'", " in inscription details'"))
        else:
            shutil.copyfile(source, out / source.name)

    # The original engine and all raw inscription chunks retain their checksums.
    page = (SITE / "content" / INDEX["page"]).read_text("utf-8")
    engine = next(p for p in PIECES.values() if p["key"] == "chunks/engine.js")
    assert (out / "engine.js").read_bytes() == (SITE / "content" / engine["id"]).read_bytes()
    page = page.replace("'/content/' + ENGINE_ID", "'" + prefix + "/engine.js'")
    page = page.replace("fetch('/content/'", "fetch('" + prefix + "/content/'")
    write("brok/index.html", html(page))
    for ident, piece in PIECES.items():
        body = detail(piece).decode("utf-8")
        key = piece["key"]
        if ident == INDEX["page"]:
            body = body.replace('href="/content/' + ident + '"', 'href="/brok/"')
        elif not key.endswith(".bin"):
            typed = "files/" + key
            target = out / typed
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(SITE / "content" / ident, target)
            body = body.replace('href="/content/' + ident + '"', 'href="/' + typed + '"')
        write("inscription/" + ident + "/index.html", html(body))
    # Preserve the original release viewer and public inscription permalinks.
    write("archive/index.html", (out / "index.html").read_text("utf-8"))
    studio = Path(__file__).resolve().parent / "ordbranch"
    for name in ("index.html", "app.mjs", "branch.mjs", "chain.mjs", "store.mjs", "publication.mjs",
                 "worker.js", "wallet.js", "wallet.js.LEGAL.txt", "script-branch.json", "ordbranch.css",
                 "mark.jpg", "icon.png", "research.mjs", "token-config.mjs", "test-sets.mjs", "document.css"):
        shutil.copyfile(studio / name, out / name)
    if (studio / "type").is_dir():
        shutil.copytree(studio / "type", out / "type", dirs_exist_ok=True)
    release = studio.parent / "release"
    corpus = []
    for entry in json.loads((release / "manifest.json").read_bytes())["files"]:
        name = entry["name"]
        data = (release / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError(f"Unexpected bytes in release file {name}")
        target = out / "release-files" / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        if entry["role"] == "canon":
            lines = data.decode("utf-8").splitlines()
            header = dict(line.split(": ", 1) for line in lines[:4] if ": " in line)
            corpus.append({"name": name, "bytes": len(data), "title": header["Title"],
                           "author": header["Author"], "date": header["Date"]})
    write("canon-index.json", json.dumps(corpus, ensure_ascii=False))
    shutil.copyfile(studio.parent / "preview.png", out / "preview.png")
    write("index.html", (out / "index.html").read_text("utf-8").replace(
        'content="./preview.png"', 'content="' + base + '/preview.png"'))
    (out / ".nojekyll").touch()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--url", required=True)
    args = parser.parse_args()
    build(args.output, args.url)
