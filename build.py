#!/usr/bin/env python3
"""把 src/<slug>.html 片段套进统一模板，写到 site/<slug>/index.html。不碰第 1 篇（llm）。"""
import re

from p2src.article import ROOT, main, render

SERIES = {
    "llm": "什么是 LLM",
    "pretrain": "预训练",
    "posttrain": "后训练",
    "context": "上下文与提示词",
    "hallucination": "幻觉与局限",
    "rag": "RAG：先查资料再回答",
    "reasoning": "推理模型",
    "small": "蒸馏与量化",
}
SLUGS = list(SERIES)
ARTICLE = """<h1>{title}</h1>
<p class="meta-line">{meta}</p>
<div class="lead"><small>一句话结论</small>{lead}</div>
<details class="toc" id="toc"><summary><b>目录</b><span class="toc-n">{tocn} 节 · 点开/收起</span></summary>
<!--TOC_SCRIPT-->
<ol>
{toc}
</ol></details>
{body}"""


def navigation(i):
    previous = SLUGS[i - 1]
    if i + 1 < len(SLUGS):
        following = SLUGS[i + 1]
        next_link = f'<a class="nx" href="../{following}/"><small>下一篇 →</small>{SERIES[following]}</a>'
    else:
        next_link = '<a class="nx" href="../tools/"><small>第二部分开始 →</small>工具调用</a>'
    return f"""<div class="pn">
 <a href="../{previous}/"><small>← 上一篇</small>{SERIES[previous]}</a>
 {next_link}
</div>"""


def build(slug):
    i = SLUGS.index(slug)
    source = (ROOT / "src" / f"{slug}.html").read_text(encoding="utf-8")
    fields = re.compile(r"<!--(\w+):(.*?)-->\n?", re.S)
    meta = {k: v.strip() for k, v in fields.findall(source)}
    body = fields.sub("", source).strip()
    if body.count("<!--PN-->") != 1:
        raise ValueError(f"{slug}: expected one <!--PN--> marker")
    body = body.replace("<!--PN-->", navigation(i))
    heads = re.findall(r'<h2 id="([^"]+)"><span class="k">[^<]*</span>(.*?)</h2>', body)
    links = [
        f'<li><a href="#{anchor}">{re.sub("<[^>]+>", "", title)}</a></li>'
        for anchor, title in heads if anchor != "refs"
    ]
    meta.update(n=i + 1, js=f"{slug}.js")
    article = ARTICLE.format(toc="\n".join(links), tocn=len(links), body=body, **meta)
    return render(slug, meta, article)


if __name__ == "__main__":
    main(SLUGS[1:], build)
