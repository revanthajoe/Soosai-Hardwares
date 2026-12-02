import test from 'node:test';
import assert from 'node:assert/strict';
import { api, retryRuntime, parseRetryAfter, computeBackoff } from '../api.js';

const realFetch = globalThis.fetch;

const res = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[name] ?? headers[name.toLowerCase()] ?? null },
  json: async () => body,
});

// Queue of responses/errors consumed one per fetch call.
const stubFetch = (queue) => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next() : next;
  };
  return calls;
};

const sleeps = [];
test.beforeEach(() => {
  sleeps.length = 0;
  retryRuntime.sleep = async (ms) => { sleeps.push(ms); };
  retryRuntime.random = () => 0.5; // zero jitter
});
test.afterEach(() => {
  globalThis.fetch = realFetch;
});

test('GET: 503, 503, then 200 succeeds on the 3rd attempt with exponential backoff', async () => {
  const calls = stubFetch([res(503, null), res(503, null), res(200, { success: true, data: [1] })]);
  const out = await api.getAdminAds();
  assert.deepEqual(out.data, [1]);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [1000, 2000]);
});

test('GET: 502 and 504 are retried too', async () => {
  const calls = stubFetch([res(502, null), res(504, null), res(200, { ok: 1 })]);
  await api.health();
  assert.equal(calls.length, 3);
});

test('GET: Retry-After is honoured (seconds) and clamped', async () => {
  stubFetch([res(503, null, { 'Retry-After': '2' }), res(200, { ok: 1 })]);
  await api.health();
  assert.deepEqual(sleeps, [2000]);

  sleeps.length = 0;
  stubFetch([res(503, null, { 'Retry-After': '9999' }), res(200, { ok: 1 })]);
  await api.health();
  assert.deepEqual(sleeps, [15000]); // clamped

  assert.equal(parseRetryAfter('3'), 3000);
  assert.equal(parseRetryAfter('abc'), null);
  assert.equal(parseRetryAfter(new Date(Date.now() + 5000).toUTCString()) <= 5000, true);
});

test('GET: always-503 stops after 3 attempts and reports a cold start (no infinite loop)', async () => {
  const calls = stubFetch([res(503, null)]);
  await assert.rejects(api.health(), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.isColdStart, true);
    assert.match(error.message, /waking up/);
    return true;
  });
  assert.equal(calls.length, 3);
});

test('GET: network errors are retried then surfaced as cold start', async () => {
  const calls = stubFetch([new TypeError('fetch failed')]);
  await assert.rejects(api.health(), (error) => error.isColdStart === true);
  assert.equal(calls.length, 3);
});

test('GET: other 4xx/5xx are NOT retried', async () => {
  for (const status of [400, 401, 403, 404, 500]) {
    const calls = stubFetch([res(status, { message: 'nope' })]);
    await assert.rejects(api.getProductById(String(status)), (error) => error.status === status);
    assert.equal(calls.length, 1, `status ${status}`);
  }
});

test('mutations are never retried (503 and network errors)', async () => {
  for (const run of [
    () => api.createCategory({ name: 'x' }),
    () => api.deleteProduct(1),
    () => api.reorderAd(1, 'up'),
    () => api.incrementVisit(),
  ]) {
    const calls = stubFetch([res(503, null)]);
    await assert.rejects(run(), (error) => error.status === 503);
    assert.equal(calls.length, 1);

    const netCalls = stubFetch([new TypeError('fetch failed')]);
    await assert.rejects(run(), (error) => error.isColdStart === true);
    assert.equal(netCalls.length, 1);
  }
  assert.deepEqual(sleeps, []);
});

test('concurrent identical GETs share one request (and one retry sequence)', async () => {
  const calls = stubFetch([res(503, null), res(200, { data: 'x' })]);
  const [a, b, c] = await Promise.all([api.getAdminAds(), api.getAdminAds(), api.getAdminAds()]);
  assert.equal(a, b);
  assert.equal(b, c);
  assert.equal(calls.length, 2); // 1 failed + 1 retry, not 3x
});

test('429 JSON body: message and retryAfter are surfaced; long waits are not slept', async () => {
  const calls = stubFetch([res(429, { success: false, message: 'Too many requests from this IP, please try again later.', retryAfter: 300 }, { 'Retry-After': '300' })]);
  await assert.rejects(api.health(), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.retryAfter, 300);
    assert.match(error.message, /Too many requests/);
    return true;
  });
  assert.equal(calls.length, 1);
  assert.deepEqual(sleeps, []);
});

test('429 with a short Retry-After on GET is retried once', async () => {
  const calls = stubFetch([res(429, { message: 'slow down', retryAfter: 2 }, { 'Retry-After': '2' }), res(200, { ok: 1 })]);
  await api.health();
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [2000]);
});

test('429 on a mutation is surfaced, not retried', async () => {
  const calls = stubFetch([res(429, { message: 'Too many reviews submitted, please try again later.', retryAfter: 60 })]);
  await assert.rejects(api.createReview(1, { rating: 5 }), (error) => error.status === 429 && error.retryAfter === 60);
  assert.equal(calls.length, 1);
});

test('backoff is bounded', () => {
  for (let attempt = 1; attempt <= 10; attempt += 1) {
    for (const r of [0, 0.5, 1]) {
      const d = computeBackoff(attempt, null, () => r);
      assert.ok(d >= 800 && d <= 8000, `attempt ${attempt}: ${d}`);
    }
  }
  assert.equal(computeBackoff(1, 100), 1000); // Retry-After floor
});
