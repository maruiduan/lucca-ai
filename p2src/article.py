"""Shared article shell and output handling for both parts."""
import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
HEAD = (HERE / "head.tpl").read_text(encoding="utf-8")
READER = (HERE / "reader.tpl").read_text(encoding="utf-8")
TONGJI = (ROOT / "scripts/baidu_tongji.html").read_text(encoding="utf-8").strip()
TOC_SCRIPT = """<script>if(innerWidth>=560||location.hash==='#toc')document.currentScript.parentElement.open=true</script>"""


def render(slug, meta, article, style=""):
    head = HEAD.format(slug=slug, **meta)
    article = article.replace("<!--TOC_SCRIPT-->", TOC_SCRIPT)
    return head + style + TONGJI + "\n" + READER.format(article=article, **meta)


def main(slugs, build):
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=ROOT / "site")
    parser.add_argument("slugs", nargs="*", help="default: all articles in this part")
    args = parser.parse_args()
    for slug in args.slugs or slugs:
        if slug not in slugs:
            parser.error(f"Unknown article: {slug}")
        data = build(slug).encode("utf-8")
        directory = args.out / slug
        if directory.is_symlink():
            parser.error(f"Refusing symlink: {directory}")
        directory.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=directory, delete=False) as tmp:
            tmp.write(data)
        path = Path(tmp.name)
        path.chmod(0o644)
        path.replace(directory / "index.html")
        print("built", slug, len(data), "bytes")
