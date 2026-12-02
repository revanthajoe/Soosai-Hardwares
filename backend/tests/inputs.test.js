// Checklist items 3 and 4: input limits, analytics limiter, ad URL scheme checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./support/harness');

let h;
test.before(async () => {
  h = await createHarness();
});
test.after(async () => {
  await h.close();
  setImmediate(() => process.exit(0));
});

let ipCounter = 0;
const goodReview = { authorName: 'Ravi', rating: 5, comment: 'Good shop' };

test('review validation applies to both shop and product review POSTs', async () => {
  h.state.products.push({ id: 1, name: 'P', slug: 'p', is_active: true });
  for (const url of ['/api/reviews/shop', '/api/reviews/1']) {
    // reviewLimiter allows 10/hour per IP, so give every request its own client IP.
    const post = (body) => h.json('POST', url, body, { 'X-Forwarded-For': `192.0.2.${++ipCounter}` });
    assert.equal((await post(goodReview)).status, 201, `${url} valid`);
    assert.equal((await post({ ...goodReview, authorName: 'x'.repeat(61) })).status, 400, `${url} long name`);
    assert.equal((await post({ ...goodReview, authorName: '   ' })).status, 400, `${url} blank name`);
    assert.equal((await post({ ...goodReview, authorName: 'x'.repeat(60) })).status, 201, `${url} 60 chars ok`);
    assert.equal((await post({ ...goodReview, comment: 'c'.repeat(1001) })).status, 400, `${url} long comment`);
    assert.equal((await post({ ...goodReview, comment: 'c'.repeat(1000) })).status, 201, `${url} 1000 chars ok`);
    for (const rating of [0, 6, 2.5, 'abc', -1]) {
      assert.equal((await post({ ...goodReview, rating })).status, 400, `${url} rating ${rating}`);
    }
  }
});

test('JSON/urlencoded bodies over 100kb are 413, under are accepted; malformed JSON is 400', async () => {
  const big = await h.json('POST', '/api/auth/login', { username: 'a', password: 'x'.repeat(150 * 1024) });
  assert.equal(big.status, 413);
  const bigForm = await fetch(`${h.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `username=a&password=${'x'.repeat(150 * 1024)}`,
  });
  assert.equal(bigForm.status, 413);
  const small = await h.json('POST', '/api/auth/login', { username: 'a', password: 'x'.repeat(50 * 1024) });
  assert.equal(small.status, 401);
  const bad = await fetch(`${h.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(bad.status, 400);
});

test('multipart uploads are not subject to the 100kb body cap', async () => {
  const res = await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: h.form({ name: 'Big image', categoryId: 1 }, { field: 'image', buffer: Buffer.alloc(300 * 1024, 1), type: 'image/png', name: 'a.png' }),
  });
  assert.equal(res.status, 201);
});

test('ad linkUrl/mediaUrl reject javascript:, data:, vbscript: and accept http(s) and empty', async () => {
  const create = (fields) =>
    fetch(`${h.base}/api/promotions`, { method: 'POST', headers: h.auth, body: h.form({ mediaUrl: 'https://cdn.example.com/a.jpg', ...fields }) });

  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:msgbox(1)', 'ftp://example.com/x', '//example.com', 'example.com']) {
    assert.equal((await create({ linkUrl: bad })).status, 400, `linkUrl ${bad}`);
  }
  assert.equal((await create({ mediaUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await create({ mediaUrl: 'data:image/png;base64,AAAA' })).status, 400);

  assert.equal((await create({ linkUrl: 'https://example.com/offer' })).status, 201);
  assert.equal((await create({ linkUrl: 'http://example.com/offer' })).status, 201);
  assert.equal((await create({ linkUrl: '' })).status, 201);
  assert.equal((await create({})).status, 201);

  // PUT path too
  const id = h.state.ads[0].id;
  const put = (fields) =>
    fetch(`${h.base}/api/promotions/${id}`, { method: 'PUT', headers: h.auth, body: h.form(fields) });
  assert.equal((await put({ linkUrl: 'javascript:alert(1)' })).status, 400);
  assert.equal((await put({ mediaUrl: 'vbscript:x' })).status, 400);
  assert.equal((await put({ linkUrl: 'https://example.com/ok' })).status, 200);
  assert.equal((await put({ linkUrl: '' })).status, 200);
  assert.equal(h.state.ads.find((a) => a.id === id).link_url, null);
});

test('controller re-check rejects non-http URLs even if the validator were bypassed', async () => {
  const { createAd } = require('../controllers/adController');
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  await createAd({ body: { linkUrl: 'javascript:alert(1)', mediaUrl: 'https://x.com/a.jpg' }, params: {} }, res, (e) => { throw e; });
  assert.equal(res.statusCode, 400);
});

test('analyticsLimiter: 30 events per IP per window across visit and order, then 429', async () => {
  const ip = { 'X-Forwarded-For': '198.51.100.20' };
  for (let i = 0; i < 30; i++) {
    const r = await h.json('POST', i % 2 ? '/api/analytics/order' : '/api/analytics/visit', undefined, ip);
    assert.equal(r.status, 200, `request ${i + 1}`);
  }
  assert.equal((await h.json('POST', '/api/analytics/visit', undefined, ip)).status, 429);
  assert.equal((await h.json('POST', '/api/analytics/order', undefined, ip)).status, 429);
  // A different client is unaffected.
  assert.equal((await h.json('POST', '/api/analytics/visit', undefined, { 'X-Forwarded-For': '198.51.100.21' })).status, 200);
});

test('API docs are mounted outside production', async () => {
  const res = await fetch(`${h.base}/api/docs.json`);
  assert.equal(res.status, 200);
  assert.ok((await res.json()).openapi);
});
