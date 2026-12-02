import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// The sitemap controller lives in the CommonJS backend; it is exercised here
// against a stubbed Supabase client (no network, dummy credentials).
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'backend');
process.env.SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_SERVICE_KEY = 'dummy-key';
process.env.LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-logs-'));
delete process.env.SITE_URL;
process.env.CLIENT_URL = 'http://localhost:5173';

const require = createRequire(path.join(backend, 'controllers', 'sitemapController.js'));
const { supabase } = require(path.join(backend, 'config', 'db.js'));
const { getSitemap, invalidateSitemapCache } = require(path.join(backend, 'controllers', 'sitemapController.js'));

let result;
supabase.from = () => {
  const q = { select: () => q, eq: () => q, order: () => q, then: (ok, bad) => Promise.resolve(result()).then(ok, bad) };
  return q;
};

const call = async () => {
  const res = {
    code: 200,
    headers: {},
    body: '',
    set(k, v) {
      this.headers[k.toLowerCase()] = v;
      return this;
    },
    status(c) {
      this.code = c;
      return this;
    },
    send(b) {
      this.body = b;
      return this;
    },
  };
  await getSitemap({}, res);
  return res;
};

// Minimal well-formedness check: balanced tags, only the five XML entities.
const assertWellFormed = (xml) => {
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset /);
  assert.doesNotMatch(xml.replace(/&(amp|lt|gt|quot|apos);/g, ''), /&/);
  const stack = [];
  for (const m of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) assert.equal(stack.pop(), m[2]);
    else stack.push(m[2]);
  }
  assert.deepEqual(stack, []);
};

const products = [
  { id: 2, name: 'Nail <big> & "tall"', image: 'https://img.example/a.png?x=1&y=2', updated_at: '2026-01-02T03:04:05Z' },
  { id: 1, name: 'Local image', image: '/uploads/b.png', updated_at: '2026-03-01T00:00:00Z' },
  { id: 3, name: 'No date', image: null, updated_at: null },
];

beforeEach(() => invalidateSitemapCache());

test('valid, unique, filter-free sitemap', async () => {
  result = () => ({ data: products, error: null });
  const res = await call();
  assert.equal(res.code, 200);
  assert.match(res.headers['content-type'], /application\/xml/);
  assertWellFormed(res.body);
  assert.match(res.body, /xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
  assert.match(res.body, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
  const locs = [...res.body.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length);
  assert.deepEqual(locs.slice(0, 2), ['https://soosai-hardwares.vercel.app/', 'https://soosai-hardwares.vercel.app/products']);
  assert.equal(locs.length, 5);
  assert.ok(locs.every((l) => l.startsWith('https://soosai-hardwares.vercel.app/') && !l.includes('?')));
  assert.ok(locs.length < 50000);
  for (const m of res.body.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)) {
    assert.ok(!Number.isNaN(Date.parse(m[1])) && m[1] === new Date(m[1]).toISOString());
  }
  // only absolute image URLs; escaped
  const images = [...res.body.matchAll(/<image:loc>([^<]*)<\/image:loc>/g)].map((m) => m[1]);
  assert.deepEqual(images, ['https://img.example/a.png?x=1&amp;y=2']);
  assert.match(res.body, /<image:title>Nail &lt;big&gt; &amp; &quot;tall&quot;<\/image:title>/);
  // static pages use the newest product date, not "now"
  assert.match(res.body, /<loc>https:\/\/soosai-hardwares\.vercel\.app\/<\/loc>\n\s*<lastmod>2026-03-01T00:00:00\.000Z/);
});

test('cache hit, then invalidation regenerates', async () => {
  result = () => ({ data: products, error: null });
  assert.equal((await call()).headers['x-sitemap-cache'], 'MISS');
  result = () => {
    throw new Error('must be served from cache');
  };
  assert.equal((await call()).headers['x-sitemap-cache'], 'HIT');
  invalidateSitemapCache();
  result = () => ({ data: [products[0]], error: null });
  const res = await call();
  assert.equal(res.headers['x-sitemap-cache'], 'MISS');
  assert.equal([...res.body.matchAll(/<loc>/g)].length, 3);
});

test('503 + Retry-After when generation fails with an empty cache', async () => {
  result = () => ({ data: null, error: new Error('db down') });
  const res = await call();
  assert.equal(res.code, 503);
  assert.ok(Number(res.headers['retry-after']) > 0);
  assert.doesNotMatch(res.body, /<urlset/);
});

test('stale copy is served when a later generation fails', async () => {
  result = () => ({ data: products, error: null });
  await call();
  // expire the cache without clearing it
  const realNow = Date.now;
  Date.now = () => realNow() + 10 * 60 * 1000;
  try {
    result = () => ({ data: null, error: new Error('db down') });
    const res = await call();
    assert.equal(res.code, 200);
    assert.equal(res.headers['x-sitemap-cache'], 'STALE');
    assertWellFormed(res.body);
    assert.equal([...res.body.matchAll(/<loc>/g)].length, 5);
  } finally {
    Date.now = realNow;
  }
});
