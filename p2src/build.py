#!/usr/bin/env python3
"""Build Part 2 from JSON metadata, inline CSS and article HTML."""
import json

from article import HERE, main, render

SLUGS = ("coding", "computer-use", "eval-safety", "frameworks", "mcp", "memory", "plugins", "skill")


def build(slug):
    source = (HERE / f"{slug}.html").read_text(encoding="utf-8")
    metadata, rest = source.split("\n", 1)
    style, article = rest.split("</style>", 1)
    return render(slug, json.loads(metadata), article.strip(), style + "</style>\n")


if __name__ == "__main__":
    main(SLUGS, build)
