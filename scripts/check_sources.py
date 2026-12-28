#!/usr/bin/env python3
"""Check generated HTML without writing to site/."""
import difflib
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def check(out):
    expected = set()
    for source, builder in (("src", "build.py"), ("p2src", "p2src/build.py")):
        expected.update(Path(f.stem, "index.html") for f in (ROOT / source).glob("*.html"))
        subprocess.run([sys.executable, "-B", ROOT / builder, "--out", out], check=True)

    failed = False
    for page in sorted(expected):
        published, built = ROOT / "site" / page, out / page
        if not published.is_file() or not built.is_file():
            print("Missing page:", published if not published.is_file() else built)
            failed = True
            continue
        old, new = published.read_bytes(), built.read_bytes()
        if old != new:
            failed = True
            print(f"Drift in {page} ({len(old)} vs {len(new)} bytes)")
            print("".join(difflib.unified_diff(
                old.decode().splitlines(True), new.decode().splitlines(True),
                f"site/{page}", f"built/{page}")))
    return int(failed)


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        sys.exit(check(Path(temp)))
