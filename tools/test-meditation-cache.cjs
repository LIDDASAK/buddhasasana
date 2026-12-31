const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('meditation navigation does not replace the offline app shell', async () => {
  const handlers = {};
  const entries = new Map();
  const base = 'https://example.test/app/';
  const key = request => new URL(typeof request === 'string' ? request : request.url, base).href;
  const response = body => ({ ok: true, body, clone() { return response(body); } });
  const cache = {
    addAll: async files => { for (const file of files) entries.set(key(file), response(file)); },
    put: async (request, value) => entries.set(key(request), value),
    match: async request => entries.get(key(request))
  };
  let online = true;
  const caches = {
    open: async () => cache,
    match: async request => cache.match(request)
  };
  const self = {
    addEventListener: (name, handler) => { handlers[name] = handler; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} }
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  vm.runInNewContext(source, {
    self, caches, URL, location: new URL(base),
    fetch: async request => {
      if (!online) throw new Error('offline');
      return response(new URL(request.url).pathname);
    }
  });
  let install;
  handlers.install({ waitUntil: promise => { install = promise; } });
  await install;
  for (const file of ['samadhi.html', 'samadhi.json', 'backend.js', 'stats.html']) {
    assert.ok(await cache.match(file), `${file} is in the offline shell`);
  }
  const navigate = async pathname => {
    let result;
    handlers.fetch({
      request: { method: 'GET', mode: 'navigate', url: new URL(pathname, base).href },
      respondWith: promise => { result = promise; }
    });
    const value = await result;
    await new Promise(resolve => setImmediate(resolve));
    return value.body;
  };
  assert.equal(await navigate('samadhi.html'), '/app/samadhi.html');
  online = false;
  assert.equal(await navigate('./'), './');
  assert.equal(await navigate('samadhi.html'), '/app/samadhi.html');
});
