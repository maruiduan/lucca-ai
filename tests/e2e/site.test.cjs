const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { readFile } = require('node:fs/promises');
const { extname, resolve, sep } = require('node:path');
const chrome = require('./chrome.cjs');

async function serve(t) {
  const root = resolve(__dirname, '../../dist');
  const csp = execFileSync('python3', ['-B', '-c', 'from scripts.upload_oss import CSP; print(CSP)'],
    { cwd: resolve(__dirname, '../..'), encoding: 'utf8' }).trim();
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
    '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = resolve(root, '.' + path + (path.endsWith('/') ? 'index.html' : ''));
    const ext = extname(file);
    if (!file.startsWith(root + sep) || !types[ext]) return res.writeHead(404).end();
    try {
      const data = await readFile(file);
      if (ext === '.html') res.setHeader('Content-Security-Policy', csp);
      res.writeHead(200, { 'Content-Type': types[ext] }).end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port;
}

// Control and observable output for each experiment. Range inputs start off-center.
const controls = {
  llm: [['pipe-step', 'pipe-cap'], ['nt-sample', 'nt-ctx']],
  pretrain: [['gd-step', 'gd-n'], ['mini-run', 'mini-n']],
  posttrain: [['rl-bug', 'rl-r']],
  context: [['cd-next', 'cd-chat']],
  hallucination: [['fam-ask', 'fam-ans']],
  rag: [['flow-next', 'flow-cap']],
  reasoning: [['rl-one', 'rl-k0']],
  small: [['q-out', 'q-k2']],
  tools: [['flow-next', 'flow-cap'], ['sim-all', 'sim-log']],
  loop: [['cyc-next', 'cyc-cap'], ['ag-all', 'ag-log']],
  'context-eng': [['bud-trim', 'bud-tot']],
  mcp: [['seq-next', 'seq-n']],
  skill: [['tr-vague', 'tr-r']],
  plugins: [['hk-inj', 'hk-r']],
  memory: [['sp-n', 'sp-nv']],
  'computer-use': [['cl-next', 'cl-log']],
  coding: [['tr-next', 'tr-cap']],
  frameworks: [['gp-run', 'gp-cost'], ['gp-cp', 'gp-cost']],
  'eval-safety': [['pk-p', 'pk-pv']],
};
const graphics = {
  llm: ['pipe', 'emb'], pretrain: ['loss-cv', 'gd-cv', 'mini-cv'],
  hallucination: ['exam-cv'], rag: ['flow'], reasoning: ['tk-fig', 'sc-cv', 'rl-cv'],
  small: ['q-cv', 'mem-fig'], tools: ['flow'], loop: ['cyc', 'cp-svg'],
  'context-eng': ['lim-svg', 'method-write', 'method-select', 'method-compress', 'method-isolate'],
  mcp: ['mx-a', 'mx-b'],
};
const paths = Object.keys(controls).map(slug => '/' + slug + '/');

test('stamped site under production CSP', { timeout: 120000 }, async t => {
  const origin = await serve(t);
  const errors = [], requests = new Map();
  let loaded;
  const send = await chrome(t, (method, p) => {
    if (method === 'Page.loadEventFired') loaded?.();
    if (method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args);
    if (method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(p.entry.text);
    if (method === 'Network.requestWillBeSent' && p.request.url.startsWith(origin + '/'))
      requests.set(p.requestId, p.request.url);
    if (method === 'Network.responseReceived' && requests.has(p.requestId) && p.response.status >= 400)
      errors.push(p.response.status + ' ' + p.response.url);
    if (method === 'Network.loadingFailed' && requests.has(p.requestId))
      errors.push(p.errorText + ' ' + requests.get(p.requestId));
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') requests.delete(p.requestId);
    if (method === 'Fetch.requestPaused') {
      // Keep analytics offline without changing the stamped HTML or relaxing CSP.
      send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }], body: '' })
        .catch(error => errors.push(error.message));
    }
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://hm.baidu.com/*' }] });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: "addEventListener('securitypolicyviolation', e => console.error(e.violatedDirective, e.blockedURI))",
  });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  async function waitFor(condition) {
    assert.ok(await evaluate(`new Promise(resolve => {
      const end = performance.now() + 2000;
      function check() {
        if (${condition}) resolve(true);
        else if (performance.now() > end) resolve(false);
        else requestAnimationFrame(check);
      }
      check();
    })`), condition);
  }
  async function click(selector) {
    const point = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({block: 'center', behavior: 'instant'});
      const r = el.getBoundingClientRect();
      return {x: r.x + r.width / 2, y: r.y + r.height / 2};
    })()`);
    for (const type of ['mousePressed', 'mouseReleased'])
      await send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
  async function key(key, windowsVirtualKeyCode, modifiers = 0) {
    for (const type of ['keyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode, modifiers,
        text: key === 'Enter' && type === 'keyDown' ? '\r' : '' });
  }
  async function navigate(path, selector) {
    let timer;
    const load = new Promise((resolve, reject) => {
      loaded = resolve;
      timer = setTimeout(() => reject(new Error('Load timeout: ' + path)), 6000);
    });
    try {
      if (selector) await click(selector);
      else await send('Page.navigate', { url: origin + path });
      await load;
    } finally {
      loaded = null;
      clearTimeout(timer);
    }
    assert.equal(await evaluate('location.href'), origin + path);
    // Wait for swap and the resulting layout before checking fonts or measuring text.
    await evaluate('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => r(true))))');
    assert.deepEqual(errors.splice(0), []);
  }

  async function drawer() {
    await click('#toc li:nth-child(2) a');
    await waitFor("location.hash === document.querySelector('#toc li:nth-child(2) a').hash && !document.querySelector('#sbar').inert");
    await evaluate("document.querySelector('#sb-toc').focus({preventScroll: true})");
    await key('Enter', 13);
    await waitFor("document.activeElement.id === 'sheet-x' && document.querySelector('.wrap').inert");
    await key('Tab', 9, 8);
    assert.ok(await evaluate("document.activeElement.matches('#sheet-list li:last-child a')"));
    await key('Tab', 9);
    assert.equal(await evaluate('document.activeElement.id'), 'sheet-x');
    await key('Escape', 27);
    await waitFor("document.querySelector('#sheet').hidden && document.activeElement.id === 'sb-toc'");
    await key('Enter', 13);
    await waitFor("document.activeElement.id === 'sheet-x'");
    await click('#sheet-list a');
    await waitFor("location.hash === document.querySelector('#toc a').hash && document.querySelector('#sheet').hidden");
  }

  async function experiment(slug) {
    for (const [control, output] of controls[slug]) {
      const value = `document.getElementById('${output}').textContent`;
      const before = await evaluate(value);
      await click('#' + control);
      await waitFor(`${value} !== ${JSON.stringify(before)}`);
    }
    const charts = "[...document.querySelectorAll('article canvas, article svg')]";
    assert.deepEqual(await evaluate(charts + '.map(el => el.id)'), graphics[slug] || []);
    assert.deepEqual(await evaluate(`${charts}.filter(el => {
      if (!el.clientWidth || !el.clientHeight) return true;
      if (el instanceof SVGElement) return !el.getBBox().width || !el.getBBox().height;
      const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      const colors = new Uint32Array(pixels.buffer);
      return !colors.some(pixel => pixel !== colors[0]);
    }).map(el => el.id)`), []);
  }

  async function checkLabels() {
    for (const chart of ['rl-bars', 'rm-w']) {
      const labels = await evaluate(`[...document.querySelectorAll('#${chart} .w')].map(el => ({
        text: el.textContent.trim(), fits: el.clientWidth > 0 && el.clientHeight > 0 &&
          el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
      }))`);
      assert.equal(labels.length, 5);
      for (const label of labels) assert.ok(label.text && label.fits, chart + ': ' + label.text);
    }
  }

  for (const width of [832, 1440]) {
    await t.test(width + 'px home preview stays inside its link at 100% and 200%', async () => {
      for (const zoom of [1, 2]) {
        await send('Emulation.setDeviceMetricsOverride', {
          width: width / zoom, height: 900 / zoom, deviceScaleFactor: zoom, mobile: false,
        });
        await navigate('/');
        assert.ok(await evaluate(`(() => {
          const rect = selector => document.querySelector(selector).getBoundingClientRect();
          const brand = rect('.brand'), figure = rect('.preview-figure'), link = rect('.preview');
          return (brand.right <= figure.left || brand.bottom <= figure.top) &&
            !document.elementFromPoint(rect('h1').right + 8, brand.top + brand.height / 2).closest('a') &&
            rect('.crumb').bottom <= link.top && link.bottom <= rect('.parts').top &&
            link.top <= figure.top && link.bottom >= figure.bottom &&
            link.left <= figure.left && link.right >= figure.right;
        })()`), 'preview bounds at ' + zoom + 'x');
      }
    });
  }

  for (const [width, height] of [[390, 844], [430, 932]]) {
    await t.test(width + 'px /posttrain/ reward model labels', async () => {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
      await navigate('/posttrain/');
      assert.equal(await evaluate('innerWidth'), width);
      await checkLabels();
      await experiment('posttrain');
      await checkLabels();
      assert.deepEqual(errors.splice(0), []);
    });
  }

  for (const width of [320, 375, 1280]) {
    await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: width < 560 });
    for (const [i, path] of ['/', ...paths].entries()) {
      await t.test(width + 'px ' + path, async () => {
        await navigate(path);
        assert.equal(await evaluate('innerWidth'), width);
        assert.ok(await evaluate("document.querySelector('link[rel=stylesheet]').href.match(/\\.[a-f0-9]{8}\\.css$/) !== null"));
        const fonts = await evaluate("performance.getEntriesByType('resource').filter(r => r.name.endsWith('.woff2')).map(r => r.name)");
        assert.equal(fonts.length, 1);
        const slug = path.split('/')[1] || 'index';
        assert.equal(new URL(fonts[0]).origin, origin);
        assert.match(new URL(fonts[0]).pathname, new RegExp('^/assets/fonts/' + slug + '\\.[a-f0-9]{8}\\.woff2$'));
        assert.ok(await evaluate("[...document.fonts].some(f => f.family.replaceAll('\"', '') === 'Lucca Title' && f.status === 'loaded' && f.display === 'swap')"));
        assert.ok(await evaluate(`[...document.querySelectorAll('.list,.keep,.steps')].every(ol =>
          ol.getAttribute('role') === 'list')`));
        if (!i) {
          assert.deepEqual(await evaluate("[...document.querySelectorAll('.list a')].map(a => a.href)"),
            paths.map(p => origin + p));
          assert.deepEqual(await evaluate("[...document.querySelectorAll('.list')].map(ol => [ol.start, ol.children.length])"), [[1, 8], [9, 11]]);
          assert.ok(await evaluate(`[...document.querySelectorAll('.item p')].every(p =>
            p.textContent.endsWith('？') && p.clientHeight > 0 &&
            p.clientHeight <= parseFloat(getComputedStyle(p).lineHeight) + 1 &&
            p.scrollWidth <= p.clientWidth + 1)`));
        } else {
          assert.ok(await evaluate("document.querySelector('article h1').textContent.trim()"));
          assert.equal(await evaluate("getComputedStyle(document.querySelector('#art')).fontSize"), width < 720 ? '18px' : '19px');
          const scripts = await evaluate("[...document.querySelectorAll('script[src]')].map(s => s.src).filter(url => url.startsWith(location.origin + '/'))");
          assert.ok(scripts.length);
          for (const url of scripts) assert.match(url, /\.[a-f0-9]{8}\.js$/);
          assert.equal(await evaluate("document.querySelector('#toc').open"), width >= 560);
          assert.ok(await evaluate(`[...document.querySelectorAll('#toc a')].length > 1 &&
            [...document.querySelectorAll('#toc a')].every(a => document.getElementById(a.hash.slice(1)))`));
          assert.deepEqual(await evaluate("[...document.querySelector('.pn').children].map(a => a.href)"),
            [origin + (paths[i-2] || '/'), origin + (paths[i] || '/')]);
          assert.ok(await evaluate(`[...document.querySelectorAll('.limit')].every(p =>
            /^(说明|示意模型|注意)：(?!玩具)/.test(p.textContent.trim()))`));
          if (width === 320 && path === '/pretrain/') {
            assert.equal(await evaluate("getComputedStyle(document.querySelector('#mini-text')).fontFamily"),
              await evaluate("getComputedStyle(document.querySelector('#mini-run')).fontFamily"));
            await click('#toc summary');
            await drawer();
          }
          if (path === '/posttrain/') await checkLabels();
          if (width === 1280) {
            await drawer();
            await experiment(path.split('/')[1]);
          }
        }
        const scrollWidth = await evaluate('document.documentElement.scrollWidth');
        assert.ok(scrollWidth <= width, 'scrollWidth ' + scrollWidth);
        assert.deepEqual(errors.splice(0), []);
      });
    }
  }
  await navigate('/');
  await navigate('/llm/#nt-demo', '.preview');
  assert.equal(await evaluate("document.querySelector('#nt-in').value"), '我想吃');
  assert.deepEqual(await evaluate("[...document.querySelectorAll('#nt-cands button')].map(b => b.textContent)"),
    ['火锅50%', '面条25%', '苹果25%']);
  await evaluate("document.querySelector('#nt-t').focus()");
  await key('ArrowLeft', 37);
  assert.equal(await evaluate("document.querySelector('#nt-tv').textContent"), '0.9');
  assert.notEqual(await evaluate("document.querySelector('#nt-cands .p').textContent"), '50%');
  await click('#att-sent .att-tok:nth-child(11)');
  assert.ok(await evaluate("document.querySelector('#att-sent .pct') && document.querySelector('#att-cap').textContent.includes('箱子')"));
  const tokens = await evaluate("document.querySelector('#tok-out').textContent");
  await click('#tok-presets button:nth-child(2)');
  assert.notEqual(await evaluate("document.querySelector('#tok-out').textContent"), tokens);
  await navigate('/');
  await navigate('/llm/', '#p1 a');
  await navigate('/pretrain/', '.pn a.nx');
  await navigate('/llm/', '.pn a:first-child');

  await t.test('pipeline dashes run only on their step and replay on return', async () => {
    const dashes = `document.getElementById('pipe').getAnimations({subtree:true})
      .filter(a => a.animationName === 'dash')`;
    assert.equal(await evaluate(dashes + '.length'), 0, 'reduced motion');
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    try {
      await navigate('/llm/');
      assert.equal(await evaluate(dashes + '.length'), 0, 'hidden steps');
      for (const step of [3, 4, 5, 0, 3, 5]) {
        await click('#pipe-dots button:nth-child(' + (step + 1) + ')');
        const active = await evaluate(`${dashes}.map(a => [
          a.effect.target.parentElement.style.opacity,
          a.effect.target.parentElement.classList.contains('g${step}'),
          a.effect.getTiming().iterations
        ])`);
        const count = step === 3 ? 3 : step === 5 ? 1 : 0;
        assert.deepEqual(active, Array(count).fill(['1', true, 2]), 'step ' + step);
      }
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    }
  });

  await t.test('stacked bars match their legends and contrast with both backgrounds', async () => {
    for (const path of ['/skill/', '/context-eng/']) {
      await navigate(path);
      for (const theme of ['dark', 'light']) {
        await send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: theme },
        ] });
        assert.ok(await evaluate(`(() => {
          function luminance(color) {
            const [r,g,b] = color.match(/\\d+/g).map(n => n / 255)
              .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
            return .2126 * r + .7152 * g + .0722 * b;
          }
          const legend = [...document.querySelectorAll('.lg span')].map(e => getComputedStyle(e, '::before').backgroundColor);
          const stacks = [...document.querySelectorAll('.stack')];
          return stacks.length && legend.length && stacks.every(stack => {
            const backgrounds = [stack, stack.closest('.demo')].map(e => luminance(getComputedStyle(e).backgroundColor));
            const bars = [...stack.querySelectorAll('i')];
            return bars.length === legend.length && bars.every((bar, i) => {
              const color = getComputedStyle(bar).backgroundColor, fg = luminance(color);
              return color === legend[i] && backgrounds.every(bg =>
                (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) >= 3);
            });
          });
        })()`), path + ' ' + theme);
      }
    }
  });

  await t.test('320px experiments with a 32px default font', async () => {
    await send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Page.setFontSizes', { fontSizes: { standard: 32 } });
    await navigate('/llm/');
    assert.ok(await evaluate(`(() => {
      const rows = [...document.querySelectorAll('#nt-cands .cand')];
      return document.documentElement.scrollWidth <= 320 && rows.length && rows.every(row => {
        const bar = row.querySelector('.bar').getBoundingClientRect();
        const size = s => parseFloat(getComputedStyle(row.querySelector(s)).fontSize);
        return bar.width >= 100 && bar.left >= 0 && bar.right <= 320 &&
          row.scrollWidth <= row.clientWidth + 1 && size('.w') > size('.p');
      });
    })()`), 'next-token bars and labels fit the viewport');
    await click('#att-sent .att-tok:nth-child(11)');
    const gaps = await evaluate(`[...document.querySelectorAll('.att-tok .pct')].map(p =>
      p.parentElement.getBoundingClientRect().top - p.getBoundingClientRect().bottom)`);
    assert.ok(gaps.length && gaps.every(gap => gap > 0), 'percentages clear the tokens');
    async function checkType(primary, secondary) {
      assert.ok(await evaluate(`(() => {
        const size = s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize);
        return size('${primary}') >= 32 && size('${primary}') >= size('${secondary}') &&
          size('${secondary}') >= 28 && document.documentElement.scrollWidth <= 320;
      })()`), primary + ' scales with ' + secondary);
    }
    await checkType('.ev .h', '.ev .x');
    await checkType('.stat b', '.stat');
    await checkType('#refs', '#refs .k');
    await navigate('/pretrain/');
    await checkType('.doc', '.doc .tags span');
    await navigate('/rag/');
    await checkType('.chunk', '.chunk .sc');
    await navigate('/coding/');
    await click('#tr-all');
    await checkType('.tc', '.tc code');
    await checkType('.tc', '.tc .h');
    await navigate('/skill/');
    await checkType('.ski', '.ski code');
    await checkType('.ski', '.ski small');
    await navigate('/tools/');
    await click('#par-go');
    await waitFor("document.querySelector('#par').classList.contains('go')");
    assert.ok(await evaluate(`(() => {
      const [beijing, shanghai] = document.querySelectorAll('#par .parallel .t');
      const a = beijing.getBoundingClientRect(), b = shanghai.getBoundingClientRect();
      return a.left === b.left && a.bottom <= b.top && b.right <= shanghai.nextElementSibling.getBoundingClientRect().left &&
        [...document.querySelectorAll('#par .tr span')].every(s => parseFloat(getComputedStyle(s).fontSize) >= 28 &&
          s.scrollWidth <= s.clientWidth + 1 && s.scrollHeight <= s.clientHeight + 1);
    })()`), 'parallel tool labels fit in separate rows before the answer');
    for (const [path, demo] of [['/mcp/', '#seq-demo'], ['/plugins/', '#hk-demo']]) {
      await navigate(path);
      if (path === '/mcp/') {
        // Reveal all the messages, including the long list_issues call.
        await evaluate("document.querySelectorAll('#seq .sq.off').forEach(() => document.querySelector('#seq-next').click())");
        assert.ok(await evaluate("document.querySelector('#seq-next').disabled"));
      } else {
        await click('#hk-m button:nth-child(2)');
      }
      const fits = await evaluate(`(() => {
        const el = document.querySelector('${demo}');
        return el.scrollWidth <= el.clientWidth + 1 && document.documentElement.scrollWidth <= 320;
      })()`);
      assert.ok(fits, path + ' experiment fits the viewport');
    }
  });
  assert.deepEqual(errors, []);
});
