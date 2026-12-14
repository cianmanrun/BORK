"""Serve the published Brok frontend and its Bitcoin inscriptions on loopback."""
import argparse
import hashlib
import json
import mimetypes
import sys
import webbrowser
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlsplit
from urllib.request import urlopen

SITE = Path(__file__).resolve().parent / "site"
INDEX = json.loads((SITE / "pieces.json").read_bytes())
PIECES = {p["id"]: p for p in INDEX["pieces"]}
ASSETS = {"/" + f.name: f for f in SITE.iterdir() if f.is_file()}
for name in ("index", "live", "ask", "embed"):
    ASSETS["/" if name == "index" else "/" + name] = SITE / (name + ".html")


def content_type(name):
    suffix = Path(name).suffix.lower()
    if suffix in {".c", ".py", ".txt"}:
        return "text/plain; charset=utf-8"
    if suffix == ".js":
        return "text/javascript; charset=utf-8"
    kind = mimetypes.guess_type(name)[0] or "application/octet-stream"
    return kind + "; charset=utf-8" if kind.startswith("text/") else kind


def detail(p):
    key, ident = escape(p["key"]), p["id"]
    checksum = hashlib.sha256((SITE / "content" / ident).read_bytes()).hexdigest()
    block = p["block"]
    return f"""<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{key} · Ordinance</title><link rel="stylesheet" href="/tracker.css">
<link rel="icon" href="/favicon.svg"><main><section class="panel">
<p><a href="/">Ordinance tracker</a></p><h1>{key}</h1><p>Local inscription details</p>
<p>Part {p['part']} of {p['parts']} · {p['bytes']:,} bytes · Bitcoin block {block['h']:,}</p>
<dl style="overflow-wrap:anywhere"><dt>Inscription ID</dt><dd>{ident}</dd>
<dt>SHA-256</dt><dd>{checksum}</dd></dl>
<p><a href="/content/{ident}">Open local content</a> ·
<a href="https://ordinals.com/inscription/{ident}">View on ordinals.com</a></p>
<p><a href="https://mempool.space/tx/{p['commit']}">Commit transaction</a> ·
<a href="https://mempool.space/tx/{p['reveal']}">Reveal transaction</a> ·
<a href="https://mempool.space/block/{block['hash']}">Block</a></p>
</section></main></html>""".encode("utf-8")


class Handler(BaseHTTPRequestHandler):
    server_version = "BrokLocal/1.0"

    def do_HEAD(self):
        self.serve(send_body=False)

    def do_GET(self):
        self.serve(send_body=True)

    def serve(self, send_body):
        request = urlsplit(self.path)
        path = request.path.rstrip("/") or "/"
        if path in {"/index", "/index.html", "/live.html", "/ask.html", "/embed.html"}:
            canonical = "/" if path.startswith("/index") else path[:-5]
            self.send_response(308)
            self.send_header("Location", canonical + ("?" + request.query if request.query else ""))
            self.end_headers()
            return
        if path == "/brok":
            self.send_response(302)
            self.send_header("Location", "/content/" + INDEX["page"])
            self.end_headers()
            return

        if path in ASSETS:
            file = ASSETS[path]
            data = file.read_bytes()
            kind = content_type(file.name)
            if file.suffix == ".html" or file.name in {"tracker.js", "embed.js"}:
                # Serve local navigation and card URLs. The captured files stay byte-exact on disk.
                origin = f"http://127.0.0.1:{self.server.server_port}".encode()
                data = data.replace(b"https://brok.agenc.ag/", origin + b"/")
                data = data.replace(b"ORD = 'https://ordinals.com'", b"ORD = location.origin")
                data = data.replace(b"Inscription links open ordinals.com.", b"Inscription links open local details with a link to ordinals.com.")
                data = data.replace(b" + ' on ordinals.com'", b" + ' in local inscription details'")
        else:
            route, _, ident = path.lstrip("/").partition("/")
            piece = PIECES.get(ident)
            if not piece or route not in {"content", "inscription"}:
                self.send_error(404)
                return
            if route == "inscription":
                data, kind = detail(piece), "text/html; charset=utf-8"
            else:
                data = (SITE / "content" / ident).read_bytes()
                kind = content_type(piece["key"])

        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if path in ASSETS:
            ancestors = "'none'"
            if ASSETS[path].name == "embed.html":
                ancestors = "'self' https://x.com https://*.x.com https://twitter.com https://*.twitter.com"
            else:
                self.send_header("X-Frame-Options", "DENY")
            self.send_header("Content-Security-Policy",
                             "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; "
                             "connect-src 'self' https://mempool.space https://blockstream.info; "
                             "base-uri 'none'; form-action 'none'; frame-ancestors " + ancestors)
        self.end_headers()
        if send_body:
            try:
                self.wfile.write(data)
            except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
                pass


class Server(ThreadingHTTPServer):
    request_queue_size = 64


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--open", action="store_true", help="open the homepage in a browser")
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    try:
        server = Server(("127.0.0.1", args.port), Handler)
    except OSError as error:
        if args.open:
            try:
                with urlopen(url + "pieces.json", timeout=2) as r:
                    if r.headers.get("Server", "").startswith(Handler.server_version) and r.read() == (SITE / "pieces.json").read_bytes():
                        webbrowser.open(url)
                        return
            except (OSError, URLError):
                pass
        sys.exit(f"Could not start {url} ({error}). Choose another port with --port.")
    with server:
        print(f"Brok is running at {url}  (Ctrl+C to stop)", flush=True)
        if args.open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
