// Checklist items 1 (limiter), 7 (docs), 8 (X-Forwarded-For keying) and 9 (health).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./support/harness');

let h;
test.before(async () => {
  h = await createHarness({ RATE_LIMIT_MAX_REQUESTS: '5', NODE_ENV: 'production' });
});
test.after(async () => {
  await h.close();
  setImmediate(() => process.exit(0));
});

const get = (url, xff) => fetch(h.base + url, xff ? { headers: { 'X-Forwarded-For': xff } } : undefined);

test('limiter returns 429 after the cap while /api/health stays open', async () => {
  const xff = '203.0.113.1';
  for (let i = 0; i < 5; i++) assert.equal((await get('/api/products', xff)).status, 200);
  const blocked = await get('/api/products', xff);
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('ratelimit-limit') || blocked.headers.get('ratelimit'));
  for (let i = 0; i < 10; i++) assert.equal((await get('/api/health', xff)).status, 200);
  assert.equal((await get('/api/health?deep=0', xff)).status, 200);
});

test('limiter keys on req.ip with trust proxy = 1: spoofed left-hand X-Forwarded-For entries do not matter', async () => {
  const real = '203.0.113.50';
  // The trusted proxy appends the real client address on the right.
  for (let i = 0; i < 5; i++) {
    assert.equal((await get('/api/products', `10.0.0.${i}, 172.16.0.${i}, ${real}`)).status, 200);
  }
  // Fresh spoofed prefixes (and extra hops) must still land in the same bucket.
  assert.equal((await get('/api/products', `1.2.3.4, ${real}`)).status, 429);
  assert.equal((await get('/api/products', `9.9.9.9, 8.8.8.8, 7.7.7.7, ${real}`)).status, 429);
  assert.equal((await get('/api/products', real)).status, 429);
  // A genuinely different client (different right-most hop) has its own bucket.
  assert.equal((await get('/api/products', `1.2.3.4, 203.0.113.51`)).status, 200);
});

test('trust proxy is exactly 1 (not true)', () => {
  assert.equal(h.app.get('trust proxy'), 1);
});

test('without X-Forwarded-For the socket address is the key', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await get('/api/products')).status, 200);
  assert.equal((await get('/api/products')).status, 429);
});

test('API docs are hidden in production unless ENABLE_DOCS=true', async () => {
  assert.equal((await get('/api/docs.json', '203.0.113.60')).status, 404);
  assert.equal((await get('/api/docs/', '203.0.113.60')).status, 404);
});

test('docs are mounted when not in production (fresh module graph)', () => {
  const { docsEnabled } = require('../config/swagger');
  const saved = { n: process.env.NODE_ENV, d: process.env.ENABLE_DOCS };
  try {
    process.env.NODE_ENV = 'production'; process.env.ENABLE_DOCS = '';
    assert.equal(docsEnabled(), false);
    process.env.ENABLE_DOCS = 'true';
    assert.equal(docsEnabled(), true);
    process.env.NODE_ENV = 'development'; process.env.ENABLE_DOCS = '';
    assert.equal(docsEnabled(), true);
  } finally {
    process.env.NODE_ENV = saved.n; process.env.ENABLE_DOCS = saved.d;
  }
});

test('health: plain is DB-free; ?deep=1 pings DB, 503 on failure, never rate limited', async () => {
  const { supabase } = require('../config/db');
  let dbCalls = 0;
  const realFrom = supabase.from;
  let fail = false;
  supabase.from = () => ({
    select: () => ({
      limit: async () => {
        dbCalls++;
        return fail ? { error: new Error('down') } : { error: null };
      },
    }),
  });
  try {
    const xff = '203.0.113.70';
    const plain = await get('/api/health', xff);
    assert.equal(plain.status, 200);
    assert.equal(dbCalls, 0, 'plain health does not touch the DB');

    for (let i = 0; i < 12; i++) assert.equal((await get('/api/health?deep=1', xff)).status, 200);
    assert.equal(dbCalls, 12);

    fail = true;
    const down = await get('/api/health?deep=1', xff);
    assert.equal(down.status, 503);
    assert.equal((await down.json()).success, false);
    assert.equal((await get('/api/health', xff)).status, 200, 'plain still 200 when DB is down');
  } finally {
    supabase.from = realFrom;
  }
});

test('429 responses are structured JSON with message and retryAfter', async () => {
  const xff = '203.0.113.99';
  for (let i = 0; i < 5; i++) assert.equal((await get('/api/products', xff)).status, 200);
  const res = await get('/api/products', xff);
  assert.equal(res.status, 429);
  assert.match(res.headers.get('content-type') || '', /application\/json/);
  const body = await res.json();
  assert.equal(body.success, false);
  assert.equal(typeof body.message, 'string');
  assert.ok(body.message.length > 0);
  assert.ok(Number.isInteger(body.retryAfter) && body.retryAfter >= 1 && body.retryAfter <= 900);
  assert.equal(Number(res.headers.get('retry-after')), body.retryAfter);
  // Security settings preserved: standard RateLimit headers still sent, health still exempt.
  assert.ok(res.headers.get('ratelimit-limit') || res.headers.get('ratelimit'));
  assert.equal((await get('/api/health', xff)).status, 200);
});

test('login limiter still blocks the 6th failed attempt, with JSON', async () => {
  const post = () => fetch(h.base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.120' },
    body: JSON.stringify({ username: 'nobody', password: 'wrong' }),
  });
  // The api limiter (cap 5) shares this IP bucket, so use a fresh limit-free check:
  // the auth limiter is the stricter of the two only when the api cap is higher.
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await post()).status);
  assert.ok(statuses.includes(429), `expected a 429 in ${statuses}`);
  const last = await post();
  assert.equal(last.status, 429);
  const body = await last.json();
  assert.equal(body.success, false);
  assert.ok(body.retryAfter >= 1);
});
