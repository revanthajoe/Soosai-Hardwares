import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mockRes, writeBuiltShell } from './helpers.js';

process.env.SHELL_PATH = writeBuiltShell();
const { default: page } = await import('../page.js');
const { default: product } = await import('../product.js');
const { default: notfound } = await import('../notfound.js');
const { resetShellCache, resetCatalogCache } = await import('../_seo.js');
const copy = await import('../../src/seo/copy.js');

const SITE = 'https://soosai-hardwares.vercel.app';

const categories = [
  { id: 1, name: 'Paints', slug: 'paints' },
  { id: 2, name: 'Cement', slug: 'cement' },
  { id: 3, name: 'Putty', slug: 'putty' },
];
const mk = (id, categoryId, name, brand = '') => ({ id, categoryId, name, brand, isFeatured: id % 2 === 0, category: categories.find((c) => c.id === categoryId) });
const products = [
  mk(1, 1, 'Royale Emulsion', 'Asian Paints'),
  mk(2, 1, 'Opus Primer', 'Birla Opus'),
  mk(3, 1, 'Tractor Distemper', 'Asian Paints'),
  mk(4, 2, 'White Cement', 'Birla White'),
  mk(5, 3, 'Wall Putty </script><b>', 'Birla Opus'),
];

const realFetch = globalThis.fetch;
let calls = [];
let mode = 'ok';
const api = (url) => {
  calls.push(String(url));
  if (mode === 'down') throw new TypeError('fetch failed');
  if (mode === '503') return jsonResponse(503, {});
  const u = new URL(url);
  if (u.pathname.endsWith('/categories')) return jsonResponse(200, { success: true, data: categories });
  if (u.pathname.endsWith('/products')) {
    const list = mode === 'empty' ? [] : products;
    return jsonResponse(200, { success: true, data: list, pagination: { total: list.length, page: 1, limit: 200, pages: 1 } });
  }
  return jsonResponse(404, {});
};

beforeEach(() => {
  mode = 'ok';
  calls = [];
  resetShellCache();
  resetCatalogCache();
  globalThis.fetch = async (url) => api(url);
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const run = async (handler, query = {}) => {
  const res = mockRes();
  await handler({ query }, res);
  return res;
};
const canonicals = (html) => [...html.matchAll(/<link rel="canonical" href="([^"]*)"/g)].map((m) => m[1]);
const h1s = (html) => [...html.matchAll(/<h1[ >]/g)].length;
const jsonLd = (html) => [...html.matchAll(/ld\+json" data-ssr="true">([^]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));

test('home: 200, own canonical, one H1, categories and product links in the raw HTML', async () => {
  const res = await run(page, { type: 'home' });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /text\/html/);
  assert.deepEqual(canonicals(res.body), [`${SITE}/`]);
  assert.equal(h1s(res.body), 1);
  assert.ok(res.body.includes(`<h1>${copy.HOME_H1.replace(/&/g, '&amp;')}</h1>`));
  assert.match(res.body, /<title>Soosai Hardwares – Hardware &amp; Building Materials in Tirunelveli<\/title>/);
  assert.match(res.body, /href="\/category\/paints"/);
  assert.match(res.body, /href="\/products\/2"/);
  assert.match(res.body, /627003/);
  assert.doesNotMatch(res.body, /627001/);
  assert.doesNotMatch(res.body, /name="robots"/);
});

test('home JSON-LD: store + website, real PIN, nothing fabricated', async () => {
  const blocks = jsonLd((await run(page, { type: 'home' })).body);
  const store = blocks.find((b) => b['@type'] === 'HardwareStore');
  assert.equal(store.address.postalCode, '627003');
  assert.equal(store.telephone, '+91-98421-23380');
  for (const forbidden of ['geo', 'aggregateRating', 'review', 'openingHours', 'openingHoursSpecification', 'priceRange', 'sameAs']) {
    assert.ok(!(forbidden in store), `${forbidden} must not be invented`);
  }
  assert.ok(blocks.some((b) => b['@type'] === 'WebSite'));
  assert.equal(blocks.filter((b) => b['@type'] === 'HardwareStore').length, 1);
});

test('/products: self canonical (never the homepage), every product linked in the initial HTML', async () => {
  const res = await run(page, { type: 'products' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(canonicals(res.body), [`${SITE}/products`]);
  assert.equal(h1s(res.body), 1);
  assert.match(res.body, /<h1>Hardware Products<\/h1>/);
  assert.doesNotMatch(res.body, /name="robots"/);
  for (const p of products) assert.match(res.body, new RegExp(`href="/products/${p.id}"`));
  assert.match(res.body, /Royale Emulsion – Asian Paints/);
  // hostile product name is escaped
  assert.doesNotMatch(res.body, /<b>/);
  assert.match(res.body, /&lt;\/script&gt;/);
  const crumbs = jsonLd(res.body).find((b) => b['@type'] === 'BreadcrumbList');
  assert.deepEqual(crumbs.itemListElement.map((i) => i.name), ['Home', 'Products']);
});

test('/products title/description match the shared React copy', async () => {
  const html = (await run(page, { type: 'products' })).body;
  const desc = copy.productsDescription(categories, products).replace(/&/g, '&amp;');
  assert.ok(html.includes(`content="${desc}"`));
  // the client derives the description from category names only; same text
  const clientDesc = copy.productsDescription(categories, categories.map((c) => ({ categoryId: c.id })));
  assert.equal(clientDesc, copy.productsDescription(categories, products));
});

test('category with enough products: indexable, self canonical, product links', async () => {
  const res = await run(page, { type: 'category', slug: 'paints' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(canonicals(res.body), [`${SITE}/category/paints`]);
  assert.doesNotMatch(res.body, /name="robots"/);
  assert.equal(h1s(res.body), 1);
  assert.match(res.body, /<h1>Paints at Soosai Hardwares<\/h1>/);
  for (const id of [1, 2, 3]) assert.match(res.body, new RegExp(`href="/products/${id}"`));
  assert.doesNotMatch(res.body, /href="\/products\/4"/);
});

test('thin category (fewer than 3 products): noindex, still self-canonical, still a 200', async () => {
  const res = await run(page, { type: 'category', slug: 'cement' });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
  assert.deepEqual(canonicals(res.body), [`${SITE}/category/cement`]);
  assert.equal(copy.isCategoryIndexable(1), false);
  assert.equal(copy.isCategoryIndexable(3), true);
});

test('unknown category: real 404, noindex, NO canonical', async () => {
  for (const slug of ['nope', '../x', 'A'.repeat(200), '']) {
    const res = await run(page, { type: 'category', slug });
    assert.equal(res.statusCode, 404, slug);
    assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
    assert.deepEqual(canonicals(res.body), []);
    assert.doesNotMatch(res.body, /og:url|twitter:url/);
    assert.match(res.body, /<h1>Category not found<\/h1>/);
    assert.doesNotMatch(res.body, /Paints &amp; Building|Hardware, Paints/);
  }
});

test('unknown route (notfound function): 404, no canonical, its own H1, not the homepage', async () => {
  const res = await run(notfound);
  assert.equal(res.statusCode, 404);
  assert.deepEqual(canonicals(res.body), []);
  assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
  assert.match(res.body, /<h1>Page not found<\/h1>/);
  assert.equal(h1s(res.body), 1);
});

test('missing product: 404 without a canonical to the homepage or the listing', async () => {
  globalThis.fetch = async () => jsonResponse(404, {});
  const res = await run(product, { id: '999' });
  assert.equal(res.statusCode, 404);
  assert.deepEqual(canonicals(res.body), []);
  assert.match(res.body, /noindex/);
  assert.match(res.body, /<h1>Product not found<\/h1>/);
});

test('backend unavailable on cold start: store details stay indexable while catalogue retries', async () => {
  for (const m of ['down', '503']) {
    resetCatalogCache();
    mode = m;
    const home = await run(page, { type: 'home' });
    assert.equal(home.statusCode, 200, m);
    assert.equal(home.headers['cache-control'], 'public, s-maxage=60');
    assert.deepEqual(canonicals(home.body), [`${SITE}/`]);
    assert.match(home.body, /<h1>Soosai Hardwares/);
    assert.match(home.body, /href="\/products"/);
    assert.match(home.body, /<address>.*Tirunelveli/);

    for (const type of ['products', 'category']) {
      const res = await run(page, { type, slug: 'paints' });
      assert.equal(res.statusCode, 503, `${type}/${m}`);
      assert.ok(Number(res.headers['retry-after']) > 0);
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.match(res.body, /<script type="module"[^>]*src=/);
      assert.deepEqual(canonicals(res.body), []);
    }
  }
});

test('backend failure after a good response serves the last good catalogue (real content, short cache)', async () => {
  const first = await run(page, { type: 'products' });
  assert.equal(first.statusCode, 200);
  assert.match(first.headers['cache-control'], /s-maxage=300/);
  mode = 'down';
  const second = await run(page, { type: 'products' });
  assert.equal(second.statusCode, 200);
  assert.match(second.body, /href="\/products\/1"/);
  assert.equal(second.headers['cache-control'], 'public, s-maxage=60');
});

test('genuinely empty catalogue: honest page, noindex, not a fake product list', async () => {
  mode = 'empty';
  const res = await run(page, { type: 'products' });
  assert.equal(res.statusCode, 200);
  assert.match(res.body, /No products are listed right now/);
  assert.match(res.body, /<meta name="robots" content="noindex, follow" \/>/);
});

test('catalogue larger than one API page is read completely', async () => {
  const big = Array.from({ length: 250 }, (_, i) => mk(i + 1, 1, `Item ${i + 1}`));
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/categories')) return jsonResponse(200, { data: categories });
    const pageNo = Number(u.searchParams.get('page') || 1);
    return jsonResponse(200, { data: big.slice((pageNo - 1) * 200, pageNo * 200), pagination: { total: 250, page: pageNo, pages: 2 } });
  };
  const res = await run(page, { type: 'products' });
  assert.equal([...res.body.matchAll(/href="\/products\/\d+"/g)].length, 250);
});

test('product page: breadcrumb to its category, related links, no offers/ratings', async () => {
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/products/2')) return jsonResponse(200, { data: { ...products[1], description: 'Primer', image: '/uploads/p.png' } });
    return jsonResponse(200, { data: products.filter((p) => p.categoryId === 1) });
  };
  const res = await run(product, { id: '2' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(canonicals(res.body), [`${SITE}/products/2`]);
  assert.equal(h1s(res.body), 1);
  assert.match(res.body, /href="\/category\/paints"/);
  assert.match(res.body, /href="\/products\/1"/);
  assert.doesNotMatch(res.body, /href="\/products\/2"/);
  assert.match(res.body, /<img src="[^"]+" alt="Opus Primer – Birla Opus"/);
  const blocks = jsonLd(res.body);
  assert.equal(blocks.filter((b) => b['@type'] === 'Product').length, 1);
  const prod = blocks.find((b) => b['@type'] === 'Product');
  for (const forbidden of ['offers', 'aggregateRating', 'review', 'price']) assert.ok(!(forbidden in prod));
  assert.ok(blocks.find((b) => b['@type'] === 'BreadcrumbList').itemListElement.length === 4);
});

test('related products failing never breaks the product page', async () => {
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/products/2')) return jsonResponse(200, { data: { ...products[1] } });
    throw new TypeError('related failed');
  };
  const res = await run(product, { id: '2' });
  assert.equal(res.statusCode, 200);
});

test('central site URL: no hardcoded host inside the server renderers', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['../_pages.js', '../page.js', '../product.js', '../notfound.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /soosai-hardwares\.vercel\.app/, f);
  }
});
