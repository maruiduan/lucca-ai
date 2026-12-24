#!/usr/bin/env python3
"""stamp_static.py SRC DIST [--base URLPREFIX]

Builds a cache-busted copy of a static site.
  SRC  stays UNSTAMPED (edit / regenerate there as usual).
  DIST is replaced after a successful build: assets become name.<hash8>.ext,
       every local reference in HTML/CSS/JS is rewritten, HTML names unchanged,
       old '?v=N' query strings removed. Writes DIST/stamp-manifest.json.
Idempotent: always re-hashes from SRC, never stamps a stamped file.
Audio/video (mp3 etc.) are copied unchanged (large, rarely change).
External URLs (http:, https:, //, data:) are never touched.
favicon.ico, favicon.svg and og.png keep their filenames: browsers request
/favicon.ico, and og:image is the absolute URL https://ai.lucca.top/og.png.
"""
import hashlib, json, os, re, shutil, sys, posixpath
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp

STAMP = {'.js', '.css', '.woff', '.woff2', '.ttf', '.otf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico'}
UNHASHED = {'favicon.ico', 'favicon.svg', 'og.png'}
TEXT = {'.html', '.js', '.css'}
EXCLUDE_RE = re.compile(r'(^|/)(\.|site-backup|stamp-manifest)|\.(diff|bak|tgz|md)$|\.pre-[^/]*\.html$|\.live[^/]*\.(html|png)$|-(390|1280)\.png$|(^|/)(tap-test|mq)\.js$')
ALREADY = re.compile(r'\.[0-9a-f]{8}\.[A-Za-z0-9]+$')
REF = re.compile(r'''(?P<q>["'(])(?P<p>(?:\.{1,2}/|/)?[A-Za-z0-9_\-./]+\.(?:js|css|woff2?|ttf|otf|png|jpe?g|gif|webp|svg|ico|mp3))(?P<v>\?v=[0-9A-Za-z]+)?(?P<e>["')])''')

def files(src):
    def fail(error):
        # Never replace a complete build with a partially readable source tree.
        raise error
    out = []
    for root, dirs, fs in os.walk(src, onerror=fail):
        dirs[:] = [d for d in dirs if not d.startswith('.')]
        for f in fs:
            rel = os.path.relpath(os.path.join(root, f), src).replace(os.sep, '/')
            if not EXCLUDE_RE.search(rel):
                out.append(rel)
    return sorted(out)

def build_paths(source, target):
    src, dist = Path(source).resolve(), Path(target).resolve()
    if not source.strip() or not src.is_dir():
        raise SystemExit(f'Invalid source directory: {src}')
    if not target.strip() or Path(target).is_symlink() or (dist.exists() and not dist.is_dir()):
        raise SystemExit(f'Invalid output directory: {target}')
    if src == dist or src in dist.parents or dist in src.parents:
        raise SystemExit(f'Source and output must be separate: {src}, {dist}')
    repo = Path(__file__).resolve().parents[1]
    protected = ('site', 'src', 'p2src', 'scripts', 'tests', '.git', '.github', '.codex', '.agents', '.aws')
    for root in (repo, Path.cwd().resolve()):
        if dist == root or dist in root.parents:
            raise SystemExit(f'Unsafe output directory: {dist}')
    for name in protected:
        path = (repo / name).resolve()
        if dist == path or path in dist.parents:
            raise SystemExit(f'Protected output directory: {dist}')
    return src, dist

def replace_output(stage, dist):
    if not dist.exists():
        stage.rename(dist)
        return
    # Keep the backup outside automatic cleanup in case even rollback fails.
    backup = Path(mkdtemp(dir=dist.parent, prefix='.stamp-backup-'))
    previous = backup / 'previous'
    try:
        dist.rename(previous)
        stage.rename(dist)
    except OSError:
        if previous.exists():
            previous.rename(dist)
        backup.rmdir()
        raise
    shutil.rmtree(backup)

def main():
    if len(sys.argv) < 3:
        raise SystemExit('usage: stamp_static.py SRC DIST')
    src, dist = build_paths(*sys.argv[1:3])
    allf = files(src)
    if not allf:
        raise SystemExit(f'No publishable files in {src}')
    fileset = set(allf)
    content = {f: open(os.path.join(src, f), 'rb').read() for f in allf}
    stampable = [f for f in allf if os.path.splitext(f)[1].lower() in STAMP and not ALREADY.search(f) and f not in UNHASHED]
    newname = {f: f for f in allf}

    def resolve(owner, p):
        # relative refs resolve against the owner's dir (also true for JS here:
        # page-relative and script-relative coincide in these sites)
        if p.startswith('/'):
            t = p.lstrip('/')
        else:
            t = posixpath.normpath(posixpath.join(posixpath.dirname(owner), p))
        return t if t in fileset else None

    def rewrite(owner, data):
        txt = data.decode('utf-8')
        def sub(m):
            t = resolve(owner, m.group('p'))
            if not t:
                return m.group(0)
            p, new = m.group('p'), newname[t]
            np = p[:len(p) - len(posixpath.basename(p))] + posixpath.basename(new)
            return m.group('q') + np + m.group('e')
        return REF.sub(sub, txt).encode('utf-8')

    # iterate until names are stable (assets may reference other assets)
    for _ in range(10):
        changed = False
        for f in stampable:
            data = rewrite(f, content[f]) if os.path.splitext(f)[1] in TEXT else content[f]
            h = hashlib.sha256(data).hexdigest()[:8]
            base, ext = os.path.splitext(f)
            n = f'{base}.{h}{ext}'
            if newname[f] != n:
                newname[f] = n; changed = True
        if not changed:
            break
    man = {'source': str(src),
           'assets': {f: newname[f] for f in stampable},
           'html': [f for f in allf if f.endswith('.html')],
           'other': [f for f in allf if f not in stampable and not f.endswith('.html')]}
    dist.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=dist.parent, prefix='.stamp-') as tmp:
        stage = Path(tmp) / 'output'
        for f in allf:
            data = rewrite(f, content[f]) if os.path.splitext(f)[1].lower() in TEXT else content[f]
            out = stage / newname[f]
            out.parent.mkdir(parents=True, exist_ok=True)
            if data == content[f] and not os.path.splitext(f)[1] in TEXT:
                shutil.copy2(src / f, out)
            else:
                out.write_bytes(data)
        (stage / 'stamp-manifest.json').write_text(json.dumps(man, indent=1, ensure_ascii=False), encoding='utf-8')
        replace_output(stage, dist)
    print(f'{src} -> {dist}: {len(stampable)} stamped, {len(man["html"])} html, {len(man["other"])} other')

if __name__ == '__main__':
    main()
