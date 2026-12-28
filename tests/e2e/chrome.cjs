const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Chrome's debugging pipe carries NUL-delimited CDP messages on fds 3 and 4.
module.exports = async function chrome(t, onEvent) {
  const profile = mkdtempSync(join(tmpdir(), 'lucca-chrome-'));
  const binary = process.env.CHROME_PATH || 'google-chrome';
  const proc = spawn(binary, [
    '--headless', '--remote-debugging-pipe', '--no-first-run', '--disable-background-networking',
    '--disable-dev-shm-usage', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const input = proc.stdio[3], output = proc.stdio[4];
  const pending = new Map();
  let id = 0, stderr = '', failure;
  proc.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  function fail(reason) {
    failure = new Error(`Chrome (${binary}) failed: ${reason}. Check CHROME_PATH.\n${stderr}`);
    for (const request of pending.values()) request.reject(failure);
    pending.clear();
  }
  proc.on('error', fail);
  proc.on('exit', code => fail('exit ' + code));
  input.on('error', fail);
  output.on('error', fail);
  t.after(async () => {
    if (proc.pid && proc.exitCode === null && !proc.signalCode) {
      const exited = once(proc, 'exit');
      proc.kill();
      await exited;
    }
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  });

  let buffer = '';
  output.setEncoding('utf8').on('data', chunk => {
    const messages = (buffer + chunk).split('\0');
    buffer = messages.pop();
    for (const message of messages) {
      const { id, method, params, error, result } = JSON.parse(message);
      if (method) onEvent(method, params);
      const request = pending.get(id);
      if (!request) continue;
      pending.delete(id);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  });

  let sessionId;
  function send(method, params = {}) {
    if (failure) throw failure;
    let timer;
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => fail(method + ' timed out'), 10000);
      pending.set(++id, { resolve, reject });
      input.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    }).finally(() => clearTimeout(timer));
  }
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  for (const domain of ['Page', 'Network', 'Log', 'Runtime']) await send(domain + '.enable');
  return send;
};
