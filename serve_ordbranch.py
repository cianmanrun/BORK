"""Serve the same static site as Pages without a Node dependency."""
import argparse
import tempfile
import threading
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from build_pages import build

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=18765)
    p.add_argument("--open", action="store_true")
    args = p.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    with tempfile.TemporaryDirectory() as folder:
        build(Path(folder), url)
        class Handler(SimpleHTTPRequestHandler):
            extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".mjs": "text/javascript", ".js": "text/javascript"}
        with ThreadingHTTPServer(("127.0.0.1", args.port), partial(Handler, directory=folder)) as server:
            print("OrdBranch is running at", url, flush=True)
            if args.open:
                threading.Timer(.2, webbrowser.open, args=(url,)).start()
            server.serve_forever()
