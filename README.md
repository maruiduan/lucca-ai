# lucca-ai — ai.lucca.top

「AI 是怎么回事」系列站点。Live: https://ai.lucca.top/

## Article sources

`site/` is the checked-in, unstamped input to deployment. Edit the home page,
`llm`, `loop`, `tools`, `context-eng`, JavaScript, CSS and other assets there.
For the 15 generated HTML pages, edit the sources below and include the rebuilt
`site/<slug>/index.html` in the same change.

- Part 1 uses `src/*.html` and `build.py`. Comment fields hold metadata.
  Headings supply the TOC and `<!--PN-->` marks the previous/next links.
- Part 2 uses `p2src/*.html` and `p2src/build.py`. The first line is JSON
  metadata, followed by inline CSS and article HTML including navigation.
- Both builders use `p2src/article.py`, `head.tpl` and `reader.tpl` for SEO,
  analytics, reader controls, responsive TOC behavior and shared asset versions.
  Each article supplies its own description and script version.

Run from the repository root with Python 3.12.

```bash
python3 build.py                         # all seven generated Part 1 pages
python3 p2src/build.py                   # all eight generated Part 2 pages
python3 build.py pretrain rag            # or select specific slugs
python3 p2src/build.py --out /tmp/ai-preview mcp
python3 scripts/check_sources.py
```

Both builders accept `--out DIR` instead of the default `site/`. The drift check
builds both parts in a temporary directory and fails on missing pages or any
byte difference. PR and deployment workflows run it before stamping.

## Tests and deployment

```bash
npm ci --ignore-scripts                  # Node.js 24+
npm test                                 # jsdom tests
npm run test:e2e                         # stamps site into dist, then runs Chrome
python3 scripts/upload_oss.py --check    # no credentials needed
```

The E2E suite uses Chrome DevTools Protocol over a pipe. Install Google Chrome
on PATH as `google-chrome` or set `CHROME_PATH` to its executable. It serves
`dist/` on loopback with the upload script's HTML CSP and stubs Baidu analytics
in Chrome. It checks all pages at 320, 375 and 1280 px, navigation, keyboard
focus, interactive examples, graphics and browser errors. The home page
creates its article links with JavaScript, so the suite requires it enabled.

The master workflow stamps static assets and uploads to OSS in Hong Kong.
For manual deployment in a Python 3.12 virtual environment, use

```bash
python3 -m pip install -r requirements.txt
python3 scripts/check_sources.py
python3 scripts/stamp_static.py site dist
OSS_ACCESS_KEY_ID=… OSS_ACCESS_KEY_SECRET=… python3 scripts/upload_oss.py dist lucca-ai
```

## Secrets
Repo secrets `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` must **write** `lucca-ai`. Until RAM grants write, deploy fails with AccessDenied — expected.

## Security headers
HTML, `robots.txt` and `sitemap.xml` on the bucket already carry OSS persistent response headers. A normal PutObject drops them. `scripts/upload_oss.py` sends the same set on every one of those puts (`x-oss-persistent-headers`). CSS/JS stay without them. CSP is HTML-only. `python3 scripts/upload_oss.py --check` round-trips the values without credentials.

## 百度统计
Every public HTML page loads Baidu Tongji for `ai.lucca.top`. The `hm.js` hash is `2ecc4596fa3468da1fb9070fe3d84634` (not 古文, www, or en). Canonical snippet: `scripts/baidu_tongji.html`. `build.py` and `p2src/build.py` insert it into `<head>`; pages under `site/` already contain the same block. Copy that block into `<head>` when adding a hand-written page. HTML CSP allows `https://hm.baidu.com` on `script-src` and `connect-src`.

## 不蒜子
Not added. The counter needs a long-running backend; this bucket cannot host it. Do not load `busuanzi.ibruce.info`.

## 逻辑回归测试

使用 Node.js 24+：`npm ci --ignore-scripts && npm test`。测试使用 jsdom 加载真实文章 HTML/JS，覆盖受限/损坏的字号存储、目录快速开关与焦点恢复、生成演示的旧定时器取消，并检查全部文章脚本初始化。CI 在资源指纹构建与 OSS 上传前运行测试；jsdom 不替代真实浏览器的布局/视觉验收。
