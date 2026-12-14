"""Mechanical style gates for ordinance.c and the C test harnesses.

usage: python style.py FILE.c [FILE.o]
 1. clang-format finds nothing to change. The rules are the Linux kernel's, in
    .clang-format beside the C file or one directory up, or in the file
    clang-format beside this script.
 2. no line is wider than 80 columns with 8-column tabs
 3. no function body is longer than 24 lines, one screen
 4. outside #define, #if and #error lines the only number literals are 0 and 1
 5. with the object file: it holds no variables, so the program has no globals
"""
import re
import subprocess
import sys
from pathlib import Path

MAX_COLS, MAX_BODY, TAB = 80, 24, 8
path = sys.argv[1]
src = open(path).read()
lines = src.split("\n")
ok = True


def report(name, good, detail=""):
    global ok
    ok &= good
    print(f"{'PASS' if good else 'FAIL'}  {name}  {detail}")


here, there = Path(__file__).resolve().parent, Path(path).resolve().parent
found = [f for f in (there / ".clang-format", there.parent / ".clang-format", here / "clang-format") if f.exists()]
rules = found[0] if found else there / ".clang-format"
r = subprocess.run(["clang-format", f"--style=file:{rules}", "--dry-run", "-Werror", path], capture_output=True, text=True)
report("clang-format finds nothing to change", r.returncode == 0, r.stderr.strip()[:300])

wide = [(i + 1, len(s.expandtabs(TAB))) for i, s in enumerate(lines) if len(s.expandtabs(TAB)) > MAX_COLS]
report(f"lines within {MAX_COLS} columns", not wide, f"widest {max(len(s.expandtabs(TAB)) for s in lines)}" + (f", over: {wide[:5]}" if wide else ""))

# function bodies: a name at column 0 followed by "(", then "{" ... "}" at column 0
bodies, name, start = [], None, None
for i, s in enumerate(lines):
    m = re.match(r"([a-z_0-9]+)\(", s)
    if m:
        name = m.group(1)
    elif s == "{":
        start = i
    elif s == "}" and start is not None:
        bodies.append((i - start - 1, name))
        start = None
bodies.sort(reverse=True)
long = [b for b in bodies if b[0] > MAX_BODY]
mean = sum(b[0] for b in bodies) / len(bodies)
report(f"function bodies within {MAX_BODY} lines", not long,
       f"{len(bodies)} functions, mean {mean:.1f} lines, longest {bodies[0][0]} ({bodies[0][1]})" + (f", over: {long}" if long else ""))

# number literals outside preprocessor lines, comments, strings and character constants
code = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), src, flags=re.S)
code = re.sub(r'"(\\.|[^"\\])*"', '""', code)
code = re.sub(r"'(\\.|[^'\\])'", "' '", code)
magic, cont = [], False
for i, s in enumerate(code.split("\n")):
    pre = cont or s.lstrip().startswith("#")
    cont = pre and s.endswith("\\")
    if pre:
        continue
    for m in re.finditer(r"(?<![A-Za-z_0-9.])(0[xX][0-9a-fA-F]+|\d+\.?\d*(?:[eE][-+]?\d+)?)[uUlLfF]*", s):
        if float.fromhex(m.group(1)) if m.group(1)[:2] in ("0x", "0X") else float(m.group(1)) not in (0.0, 1.0):
            magic.append((i + 1, m.group(0)))
report("no number literals but 0 and 1 outside #define lines", not magic, f"found: {magic[:8]}" if magic else "")

if len(sys.argv) > 2:
    nm = subprocess.run(["nm", sys.argv[2]], capture_output=True, text=True, check=True).stdout
    data = [ln for ln in nm.splitlines() if re.search(r" [bBdDcCgGsS] ", ln)]
    report("no global or static variables in the object file", not data, "; ".join(data[:5]))
sys.exit(0 if ok else 1)
