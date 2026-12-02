// Checklist item 1 (+ cache clearing from item 8): regression tests for the
// earlier fixes. Stubbed DB + mocked Cloudinary, real HTTP via app.listen(0).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./support/harness');

let h;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const imageForm = (fields, name = 'a.png') =>
  h.form(fields, { field: 'image', buffer: PNG, type: 'image/png', name });

test.before(async () => {
  h = await createHarness();
});
test.after(async () => {
  await h.close();
  setImmediate(() => process.exit(0));
});

test('anonymous GET /api/products?activeOnly=false is 401; admin sees inactive, public does not', async () => {
  await h.json('POST', '/api/products', { name: 'Hidden', categoryId: 1, isActive: false }, h.auth);
  await h.json('POST', '/api/products', { name: 'Shown', categoryId: 1 }, h.auth);

  assert.equal((await fetch(`${h.base}/api/products?activeOnly=false`)).status, 401);

  const admin = await (await fetch(`${h.base}/api/products?activeOnly=false`, { headers: h.auth })).json();
  assert.ok(admin.data.some((p) => p.name === 'Hidden'));

  const pub = await (await fetch(`${h.base}/api/products`)).json();
  assert.ok(!pub.data.some((p) => p.name === 'Hidden'));
  assert.ok(pub.data.some((p) => p.name === 'Shown'));
});

test('JSON isActive:false stays inactive (not coerced to true)', async () => {
  const res = await h.json('POST', '/api/products', { name: 'Draft item', categoryId: 1, isActive: false }, h.auth);
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.isActive, false);
});

test('GET /api/auth/verify: 401 without token, 200 with admin token', async () => {
  assert.equal((await fetch(`${h.base}/api/auth/verify`)).status, 401);
  const res = await fetch(`${h.base}/api/auth/verify`, { headers: h.auth });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.role, 'admin');
});

test('login works with a password containing <>& and rejects a wrong one', async () => {
  const ok = await h.json('POST', '/api/auth/login', { username: 'admin', password: process.env.ADMIN_PASSWORD });
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.ok(body.data.token);
  const v = await fetch(`${h.base}/api/auth/verify`, { headers: { Authorization: `Bearer ${body.data.token}` } });
  assert.equal(v.status, 200);
  const bad = await h.json('POST', '/api/auth/login', { username: 'admin', password: 'wrong<>&' });
  assert.equal(bad.status, 401);
});

test('duplicate names get -1 suffix; Tamil names fall back to product / product-N', async () => {
  const a = await (await h.json('POST', '/api/products', { name: 'Claw Hammer', categoryId: 1 }, h.auth)).json();
  const b = await (await h.json('POST', '/api/products', { name: 'Claw Hammer', categoryId: 1 }, h.auth)).json();
  assert.equal(a.data.slug, 'claw-hammer');
  assert.equal(b.data.slug, 'claw-hammer-1');

  const t1 = await (await h.json('POST', '/api/products', { name: 'சுத்தியல்', categoryId: 1 }, h.auth)).json();
  const t2 = await (await h.json('POST', '/api/products', { name: 'ஆணி', categoryId: 1 }, h.auth)).json();
  assert.match(t1.data.slug, /^product(-\d+)?$/);
  assert.match(t2.data.slug, /^product-\d+$/);
  assert.notEqual(t1.data.slug, t2.data.slug);
});

test('upload validation: wrong type is 400, >5MB image is 413', async () => {
  const wrong = await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: h.form({ name: 'X', categoryId: 1 }, { field: 'image', buffer: Buffer.from('hello'), type: 'text/plain', name: 'a.txt' }),
  });
  assert.equal(wrong.status, 400);

  const big = await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: h.form({ name: 'X', categoryId: 1 }, { field: 'image', buffer: Buffer.alloc(6 * 1024 * 1024, 1), type: 'image/png', name: 'a.png' }),
  });
  assert.equal(big.status, 413);
});

test('failed update keeps the old image: DB write precedes any delete; only the new upload is discarded', async () => {
  const created = await (await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: imageForm({ name: 'Pliers', categoryId: 1 }),
  })).json();
  const oldImage = created.data.image;
  assert.match(oldImage, /asset\d+\.jpg$/);

  // Success path ordering: upload -> db update -> destroy old
  h.state.events.length = 0;
  const ok = await fetch(`${h.base}/api/products/${created.data.id}`, {
    method: 'PUT',
    headers: h.auth,
    body: imageForm({ name: 'Pliers' }, 'b.png'),
  });
  assert.equal(ok.status, 200);
  const evs = [...h.state.events];
  assert.deepEqual(evs.map((e) => e.split('(')[0]), ['cloud.upload', 'db.product.update', 'cloud.destroy']);
  const newImage = (await ok.json()).data.image;
  assert.notEqual(newImage, oldImage);
  const oldId = oldImage.match(/(soosai-hardwares\/products\/asset\d+)\.jpg/)[1];
  assert.ok(evs[2].includes(oldId), 'old asset destroyed after the DB write');

  // Failing update: the current asset must survive, the fresh upload is discarded
  h.state.failProductUpdate = true;
  h.state.events.length = 0;
  const cur = newImage.match(/(soosai-hardwares\/products\/asset\d+)\.jpg/)[1];
  const bad = await fetch(`${h.base}/api/products/${created.data.id}`, {
    method: 'PUT',
    headers: h.auth,
    body: imageForm({ name: 'Pliers' }, 'c.png'),
  });
  h.state.failProductUpdate = false;
  assert.equal(bad.status, 500);
  assert.ok(!h.state.events.some((e) => e.includes(cur)), 'previous image was not destroyed');
  assert.equal(h.state.events.filter((e) => e.startsWith('cloud.destroy')).length, 1, 'only the fresh upload is discarded');
  assert.equal(h.state.products.find((p) => p.id === created.data.id).image, newImage);
});

test('failed create deletes the freshly uploaded asset', async () => {
  h.state.failProductCreate = true;
  h.state.events.length = 0;
  const res = await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: imageForm({ name: 'Saw', categoryId: 1 }),
  });
  h.state.failProductCreate = false;
  assert.equal(res.status, 500);
  assert.deepEqual(h.state.events.map((e) => e.split('(')[0]), ['cloud.upload', 'db.product.create', 'cloud.destroy']);
});

test('unknown category after upload also discards the asset', async () => {
  h.state.events.length = 0;
  const res = await fetch(`${h.base}/api/products`, {
    method: 'POST',
    headers: h.auth,
    body: imageForm({ name: 'Saw', categoryId: 99 }),
  });
  assert.equal(res.status, 400);
  assert.ok(h.state.events.some((e) => e.startsWith('cloud.destroy')));
});

test('product list cache stays bounded (<=200 entries) under a random-q flood', async () => {
  const N = 450;
  for (let i = 0; i < N; i++) {
    const r = await fetch(`${h.base}/api/products?q=flood${i}`);
    assert.equal(r.status, 200);
  }
  // Newest entry is cached (no DB hit); the oldest was evicted (DB hit again).
  let before = h.state.findAllCalls;
  await fetch(`${h.base}/api/products?q=flood${N - 1}`);
  assert.equal(h.state.findAllCalls, before, 'newest still cached');
  // Walk backwards from newest: hits must stop within 200 entries.
  let cachedRun = 0;
  for (let i = N - 1; i >= 0; i--) {
    before = h.state.findAllCalls;
    await fetch(`${h.base}/api/products?q=flood${i}`);
    if (h.state.findAllCalls !== before) break;
    cachedRun++;
  }
  assert.ok(cachedRun <= 200, `cached run was ${cachedRun}`);
  assert.ok(cachedRun >= 150, `cache unexpectedly small: ${cachedRun}`);
});

test('category create clears the product cache', async () => {
  await fetch(`${h.base}/api/products?q=catcache`);
  let before = h.state.findAllCalls;
  await fetch(`${h.base}/api/products?q=catcache`);
  assert.equal(h.state.findAllCalls, before, 'second call served from cache');
  const c = await h.json('POST', '/api/categories', { name: 'Paint' }, h.auth);
  assert.equal(c.status, 201);
  before = h.state.findAllCalls;
  await fetch(`${h.base}/api/products?q=catcache`);
  assert.equal(h.state.findAllCalls, before + 1, 'cache cleared by category change');
});

test('product write clears product cache', async () => {
  await fetch(`${h.base}/api/products?q=prodcache`);
  let before = h.state.findAllCalls;
  await fetch(`${h.base}/api/products?q=prodcache`);
  assert.equal(h.state.findAllCalls, before);
  await h.json('POST', '/api/products', { name: 'Cache buster', categoryId: 1 }, h.auth);
  before = h.state.findAllCalls;
  await fetch(`${h.base}/api/products?q=prodcache`);
  assert.equal(h.state.findAllCalls, before + 1);
});
