"""Build the Ordinance starter canon: clean UTF-8 texts with provenance.

usage: python -I build_canon.py RAW_DIR OUT_DIR
RAW_DIR holds one folder per source, as fetched (see README). Two sources come
from the Bitcoin chain itself: the whitepaper PDF (block 230,009) and the
genesis coinbase message (block 0).

The whitepaper and Hashcash exist only as PDFs, and a PDF does not give up its
figures and formulas as text. Their canon texts are plain-text editions kept in
editions/: the prose as extracted, the formulas typed in ASCII from the pages,
each figure replaced by a note of its labels. This script still pulls both PDFs,
checks the whitepaper's SHA-256, and refuses an edition whose words stray from
what the PDF yields.
"""
import difflib
import hashlib
import html
import json
import re
import struct
import subprocess
import sys
import zlib
from pathlib import Path

RAW, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)
EDITIONS = Path(__file__).parent / "editions"
EDITION_NOTE = ("Note: plain-text edition of the PDF. Formulas are set in ASCII, figures appear as bracketed notes "
                "of their labels, and each paragraph is one line.")
MIN_EDITION_MATCH = 0.9     # share of an edition's words that must line up with the PDF's own text

WP_TX = "54e48e5f5c656b26c3bca14a8c95aa583d07ebe84dde3b7dd4a78f4e4186e713"
GENESIS_TX = "4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b"
WP_SHA256 = "b1674191a88ec5cdd733e4240a81803105dc412d6c6708d53ab94fc248f4f553"

DOCS = [
    # id, title, author, date, source
    ("genesis", "The genesis block message", "Satoshi Nakamoto", "2009-01-03",
     f"Bitcoin block 0, coinbase of tx {GENESIS_TX}"),
    ("whitepaper", "Bitcoin: A Peer-to-Peer Electronic Cash System", "Satoshi Nakamoto", "2008-10-31",
     f"PDF embedded in Bitcoin block 230,009, tx {WP_TX} (sha256 {WP_SHA256})"),
    ("satoshi-announce", "Bitcoin P2P e-cash paper", "Satoshi Nakamoto", "2008-10-31",
     "https://satoshi.nakamotoinstitute.org/emails/cryptography/1/"),
    ("satoshi-v0.1", "Bitcoin v0.1 released", "Satoshi Nakamoto", "2009-01-08",
     "https://satoshi.nakamotoinstitute.org/emails/cryptography/16/"),
    ("satoshi-p2pf", "Bitcoin open source implementation of P2P currency", "Satoshi Nakamoto", "2009-02-11",
     "https://satoshi.nakamotoinstitute.org/posts/p2pfoundation/1/"),
    ("hughes", "A Cypherpunk's Manifesto", "Eric Hughes", "1993-03-09",
     "https://www.activism.net/cypherpunk/manifesto.html"),
    ("may", "The Crypto Anarchist Manifesto", "Timothy C. May", "1988 (posted 1992-11-22)",
     "https://www.activism.net/cypherpunk/crypto-anarchy.html"),
    ("barlow", "A Declaration of the Independence of Cyberspace", "John Perry Barlow", "1996-02-08",
     "https://www.eff.org/cyberspace-independence"),
    ("zimmermann", "Why I Wrote PGP", "Philip Zimmermann", "1991 (updated 1999)",
     "https://www.philzimmermann.com/EN/essays/WhyIWrotePGP.html"),
    ("b-money", "b-money", "Wei Dai", "1998",
     "http://www.weidai.com/bmoney.txt"),
    ("hashcash", "Hashcash - A Denial of Service Counter-Measure", "Adam Back", "2002-08-01",
     "http://www.hashcash.org/papers/hashcash.pdf"),
    ("bit-gold", "Bit gold", "Nick Szabo", "2005 (blog date 2008-12-27)",
     "https://unenumerated.blogspot.com/2005/12/bit-gold.html"),
    ("finney", "Bitcoin and me", "Hal Finney", "2013-03-19",
     "https://bitcointalk.org/index.php?topic=155054.0"),
    ("cyphernomicon", "The Cyphernomicon", "Timothy C. May", "1994-09-10",
     "https://nakamotoinstitute.org/static/docs/cyphernomicon.txt"),
]


def raw(name, fn, enc="utf-8"):
    return (RAW / name / fn).read_bytes().decode(enc, "replace")


def html_text(t):
    t = re.sub(r"(?is)<(script|style|noscript)[^>]*>.*?</\1>", " ", t)
    t = re.sub(r"(?i)<br\s*/?>", "\n", t)
    t = re.sub(r"(?i)</p>|</div>|</h\d>|</li>|</blockquote>", "\n\n", t)
    t = re.sub(r"(?s)<[^>]+>", "", t)
    return html.unescape(t)


def between(t, start, end=None, keep_end=True):
    i = t.index(start)
    if end is None:
        return t[i:]
    j = t.index(end, i)
    return t[i:j + len(end)] if keep_end else t[i:j]


def tidy(t):
    t = t.replace("\r\n", "\n").replace("\r", "\n").replace("\f", "\n").replace(" ", " ")
    lines = [ln.rstrip() for ln in t.split("\n")]
    t = "\n".join(lines)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip() + "\n"


def pdf_text(pdf_path):
    out = subprocess.run(["pdftotext", "-enc", "UTF-8", str(pdf_path), "-"], capture_output=True, check=True).stdout
    t = out.decode("utf-8", "replace")
    # drop bare page numbers left on their own lines
    t = re.sub(r"(?m)^\s*\d{1,2}\s*$\n?", "", t)
    return t


def whitepaper_pdf():
    tx = json.loads(raw("whitepaper", "tx.json"))
    data = b""
    for o in tx["vout"]:
        if o["scriptpubkey_type"] == "multisig":
            for h in re.findall(r"OP_PUSHBYTES_(?:65|33) ([0-9a-f]+)", o["scriptpubkey_asm"]):
                data += bytes.fromhex(h)
    n, crc = struct.unpack("<LL", data[:8])
    pdf = data[8:8 + n]
    assert (zlib.crc32(pdf) & 0xFFFFFFFF) == crc, "whitepaper crc mismatch"
    assert hashlib.sha256(pdf).hexdigest() == WP_SHA256, "whitepaper sha256 mismatch"
    p = OUT.parent / "build" / "bitcoin.pdf"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(pdf)
    return p


def satoshi(name, first):
    t = html_text(raw(name, "page.html"))
    t = between(t, first, "View original", keep_end=False)
    t = t.split("\n-----------------------------------------------------------------")[0]
    return t


def edition(doc_id, pdf_path):
    """The hand-corrected text of a PDF source, checked against the words the PDF yields."""
    text = (EDITIONS / f"{doc_id}.txt").read_text(encoding="utf-8")
    words = lambda t: re.findall(r"[a-z0-9]+", t.lower())  # noqa: E731
    match = difflib.SequenceMatcher(None, words(pdf_text(pdf_path)), words(text), autojunk=False).ratio()
    assert match >= MIN_EDITION_MATCH, f"{doc_id}: edition matches only {match:.3f} of the PDF's words"
    print(f"{doc_id:18s} edition matches the PDF's words at {match:.3f}")
    return text


def extract(doc_id):
    if doc_id == "genesis":
        tx = json.loads(raw("genesis", "tx.json"))
        sig = bytes.fromhex(tx["vin"][0]["scriptsig"])
        return re.search(rb"The Times[ -~]+", sig).group(0).decode()
    if doc_id == "whitepaper":
        return edition("whitepaper", whitepaper_pdf())
    if doc_id == "satoshi-announce":
        return satoshi("satoshi_email1", "I've been working")
    if doc_id == "satoshi-v0.1":
        return satoshi("satoshi_v01", "Announcing the first")
    if doc_id == "satoshi-p2pf":
        return satoshi("satoshi_p2pf", "I've developed")
    if doc_id == "hughes":
        return between(html_text(raw("hughes", "page.html")), "Privacy is necessary", "9 March 1993")
    if doc_id == "may":
        t = html_text(raw("may", "page.html"))
        t = between(t, "From: tcmay@netcom.com")
        return t.split("Back to activism.net")[0]
    if doc_id == "barlow":
        return between(html_text(raw("barlow", "page.html")), "Governments of the Industrial World", "February 8, 1996")
    if doc_id == "zimmermann":
        t = html_text(raw("zimmermann", "page.html"))
        t = between(t, "\"Whatever you do", "June 1991 (updated 1999)")
        return re.sub(r"(?m)^ (?=\S)", "", t)      # the page indents its last two lines by one space
    if doc_id == "b-money":
        return raw("bmoney", "page.txt", "latin-1")
    if doc_id == "hashcash":
        return edition("hashcash", RAW / "hashcash" / "page.pdf")
    if doc_id == "bit-gold":
        h = raw("bitgold", "page.html")
        i = h.index("post-body entry-content")
        j = h.index("post-footer", i)
        body = h[h.index(">", i) + 1:j]
        return re.sub(r"<[^>]*$", "", html_text(body))
    if doc_id == "finney":
        h = raw("finney", "page.html", "latin-1")
        i = h.index('<div class="post"')
        j = h.index("</div>", i)
        return html_text(h[h.index(">", i) + 1:j])
    if doc_id == "cyphernomicon":
        return raw("cyphernomicon", "page.txt", "mac_roman")    # written on a Macintosh: 0x8E is e-acute
    raise KeyError(doc_id)


def unwrap(body):
    """Join hard-wrapped lines inside a paragraph; keep list-like lines."""
    paras = []
    for p in re.split(r"\n\s*\n", body):
        lines = [ln.strip() for ln in p.split("\n") if ln.strip()]
        if not lines:
            continue
        listy = sum(1 for ln in lines if re.match(r"^(\d+(\.\d+)*\.|[-*>]|[a-z]\))\s", ln)) > len(lines) / 3
        paras.append("\n".join(lines) if listy else " ".join(lines))
    return "\n\n".join(paras)


index, train_docs = [], []
for doc_id, title, author, date, source in DOCS:
    body = tidy(extract(doc_id))
    is_edition = (EDITIONS / f"{doc_id}.txt").exists()
    header = f"Title: {title}\nAuthor: {author}\nDate: {date}\nSource: {source}\n"
    header += (EDITION_NOTE + "\n\n") if is_edition else "\n"
    text = header + body
    data = text.encode("utf-8")
    (OUT / f"{doc_id}.txt").write_bytes(data)
    index.append({"id": doc_id, "title": title, "author": author, "date": date, "source": source,
                  "file": f"{doc_id}.txt", "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})
    train_docs.append(f"{title}\n{author}, {date}\n\n" + (body.strip() if is_edition else unwrap(body)))
    print(f"{doc_id:18s} {len(data):9,d} bytes  {title}")

(OUT / "index.json").write_text(json.dumps(index, indent=1, ensure_ascii=False) + "\n")
build = OUT.parent / "build"
build.mkdir(parents=True, exist_ok=True)
(build / "canon_train.json").write_text(json.dumps(train_docs, ensure_ascii=False))
print("total", sum(d["bytes"] for d in index), "bytes in", len(index), "texts")
