import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { jsonResponse, mockRes, writeBuiltShell } from './helpers.js';

process.env.SHELL_PATH = writeBuiltShell();
const { default: product } = await import('../product.js');
const { default: notfound } = await import('../notfound.js');
const { applyHead, escapeHtml, resetShellCache } = await import('../_seo.js');

const realFetch = globalThis.fetch;
let calls = [];
const stubFetch = (impl) => {
  calls = [];
  globalThis.fetch = async (url, opts) => {
    calls.push(String(url));
    return impl(url, opts);
  };
};
beforeEach(() => resetShellCache());
afterEach(() => {
  globalThis.fetch = realFetch;
});

const run = async (handler, query = {}) => {
  const res = mockRes();
  await handler({ query }, res);
  return res;
};
const item = (over = {}) => ({
  data: { id: 7, name: 'Hammer 500g', description: 'Steel head', image: '/uploads/a.png', brand: 'Taparia', category: { name: 'Tools' }, ...over },
});
const ssrLd = (html) => [...html.matchAll(/ld\+json" data-ssr="true">([^]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('200 product: head, JSON-LD and body are product specific', async () => {
  stubFetch(() => jsonResponse(200, item()));
  const res = await run(product, { id: '7' });
  assert.equal(res.statusCode, 200);
  const h = res.body;
  assert.match(h, /<title>Hammer 500g \| Soosai Hardwares<\/title>/);
  assert.match(h, /<link rel="canonical" href="https:\/\/soosai-hardwares\.vercel\.app\/products\/7" \/>/);
  assert.equal((h.match(/rel="canonical"/g) || []).length, 1);
  assert.match(h, /property="og:title" content="Hammer 500g \| Soosai Hardwares"/);
  assert.match(h, /property="og:url" content="[^"]*\/products\/7"/);
  assert.match(h, /name="twitter:title" content="Hammer 500g/);
  assert.match(h, /name="description" content="Hammer 500g — Steel head/);
  assert.match(h, /property="og:image" content="https:\/\/soosai-hardwares\.onrender\.com\/uploads\/a\.png"/);
  assert.doesNotMatch(h, /Hardware Made Easy<\/title>/);
  assert.match(h, /<div id="root"><nav aria-label="Breadcrumb">/);
  assert.match(h, /<h1>Hammer 500g<\/h1>/);
  assert.doesNotMatch(h, /<meta name="robots"/);
  const [data] = ssrLd(h);
  assert.equal(data['@type'], 'Product');
  assert.deepEqual(data.image, ['https://soosai-hardwares.onrender.com/uploads/a.png']);
  assert.equal(data.sku, '7');
  assert.equal(data.brand.name, 'Taparia');
  assert.ok(!('offers' in data));
  assert.match(res.headers['cache-control'], /s-maxage=300/);
});

test('JSON-LD omits brand/image/description when absent', async () => {
  stubFetch(() => jsonResponse(200, item({ brand: null, image: null, description: '' })));
  const [data] = ssrLd((await run(product, { id: '7' })).body);
  assert.ok(!('brand' in data) && !('image' in data) && !('description' in data));
});

test('hostile product text is escaped everywhere', async () => {
  const name = '</script><script>alert(1)</script> "q" \'a\' $& $1 $` தமிழ் ஆணி';
  stubFetch(() => jsonResponse(200, item({ name, description: name })));
  const res = await run(product, { id: '7' });
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /<script>alert/);
  assert.equal((res.body.match(/<script/g) || []).length, 3); // module + store ld+json + product ld+json
  assert.equal(ssrLd(res.body)[0].name, name);
  assert.ok(res.body.includes('தமிழ்'));
  assert.ok(res.body.includes('$&amp; $1'), 'dollar sequences stay literal');
  const title = /<title>([^]*?)<\/title>/.exec(res.body)[1];
  assert.doesNotMatch(title, /[<>"]/);
  assert.match(res.body, /content="[^"]*&quot;q&quot;/);
  assert.ok(res.body.includes(`<h1>${escapeHtml(name)}</h1>`));
});

test('missing product -> 404 noindex', async () => {
  stubFetch(() => jsonResponse(404, {}));
  const res = await run(product, { id: '9999' });
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
});

test('invalid ids -> 404 without calling the API', async () => {
  stubFetch(() => assert.fail('API must not be called'));
  for (const id of ['abc', '0', '007', '12345678901', '1;drop', '', '1.5', '-1']) {
    const res = await run(product, { id });
    assert.equal(res.statusCode, 404, id);
    assert.match(res.body, /noindex/);
  }
  assert.equal(calls.length, 0);
});

test('backend failures -> 503 + Retry-After + no-store', async () => {
  const cases = {
    'network error': () => {
      throw new TypeError('fetch failed');
    },
    timeout: () => {
      throw new DOMException('timed out', 'TimeoutError');
    },
    500: () => jsonResponse(500, {}),
    502: () => jsonResponse(502, {}),
    429: () => jsonResponse(429, {}),
    'bad json': () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('x');
      },
    }),
    'empty payload': () => jsonResponse(200, {}),
  };
  for (const [name, impl] of Object.entries(cases)) {
    stubFetch(impl);
    const res = await run(product, { id: '7' });
    assert.equal(res.statusCode, 503, name);
    assert.ok(Number(res.headers['retry-after']) > 0, name);
    assert.equal(res.headers['cache-control'], 'no-store', name);
    assert.match(res.headers['content-type'], /^text\/html/, name);
    assert.match(res.body, /<script type="module"[^>]*src=/, name);
    assert.match(res.body, /<a href="\/products">Browse products<\/a>/, name);
  }
});

test('API call is bounded by an abort signal', async () => {
  let signal;
  stubFetch((_, opts) => {
    signal = opts.signal;
    return jsonResponse(200, item());
  });
  await run(product, { id: '7' });
  assert.ok(signal instanceof AbortSignal);
});

test('shell is read from disk without a network call', async () => {
  stubFetch(() => jsonResponse(200, item()));
  await run(product, { id: '7' });
  assert.deepEqual(calls.filter((c) => c.endsWith('app.html')), []);
});

test('shell falls back to the network; both failing -> 503', async (t) => {
  if (existsSync(new URL('../../dist/app.html', import.meta.url))) return t.skip('a built dist/app.html exists');
  const saved = process.env.SHELL_PATH;
  process.env.SHELL_PATH = '/definitely/missing.html';
  try {
    stubFetch((url) =>
      String(url).endsWith('app.html')
        ? { ok: true, status: 200, text: async () => '<html><head><title>x</title></head><body></body></html>' }
        : jsonResponse(200, item())
    );
    assert.equal((await run(product, { id: '7' })).statusCode, 200);
    resetShellCache();
    stubFetch((url) => {
      if (String(url).endsWith('app.html')) throw new Error('down');
      return jsonResponse(200, item());
    });
    assert.equal((await run(product, { id: '7' })).statusCode, 503);
  } finally {
    process.env.SHELL_PATH = saved;
  }
});

test('notfound: real 404, noindex, no homepage title', async () => {
  const res = await run(notfound);
  assert.equal(res.statusCode, 404);
  assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
  assert.match(res.body, /<title>Page not found/);
});

test('applyHead handles a vite-built shell and "$" in text', () => {
  const html = '<html><head><title>a</title><meta name="description" content="x" /></head><body><div id="root"><noscript></noscript></div></body></html>';
  const out = applyHead(html, { title: '$& $1', description: '$`', canonical: 'https://x/', bodyHtml: '<h1>$&</h1>' });
  assert.match(out, /<title>\$&amp; \$1<\/title>/);
  assert.match(out, /<div id="root"><h1>\$&<\/h1><\/div>/);
});
