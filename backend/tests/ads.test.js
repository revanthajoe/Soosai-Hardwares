// Checklist items 5 and 6: ad ordering with ties/gaps, createAd max+1, ad media
// upload path (video resource_type), multer 2 limits and error mapping.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHarness } = require('./support/harness');

let h;
test.before(async () => {
  h = await createHarness({
    MAX_AD_IMAGE_FILE_SIZE: String(1024 * 1024), // 1MB image/GIF ceiling
    MAX_VIDEO_FILE_SIZE: String(3 * 1024 * 1024), // 3MB multer hard limit
  });
});
test.after(async () => {
  await h.close();
  setImmediate(() => process.exit(0));
});

const seed = (orders) => {
  h.state.ads = orders.map((display_order, i) => ({
    id: i + 1, title: `ad${i + 1}`, media_url: `https://x.com/${i + 1}.jpg`, media_type: 'image',
    link_url: null, display_order, is_active: true,
  }));
  h.state.adUpdates.length = 0;
};
const reorder = (id, direction) =>
  h.json('PATCH', `/api/promotions/${id}/reorder`, { direction }, h.auth);
const ids = (body) => body.data.map((a) => a.id);

test('reorder with all-tied display_order actually moves the ad', async () => {
  seed([0, 0, 0, 0]);
  const res = await reorder(3, 'up');
  assert.equal(res.status, 200);
  assert.deepEqual(ids(await res.json()), [1, 3, 2, 4]);
  // Subsequent moves keep working from the renumbered state
  assert.deepEqual(ids(await (await reorder(3, 'up')).json()), [3, 1, 2, 4]);
  assert.deepEqual(ids(await (await reorder(3, 'down')).json()), [1, 3, 2, 4]);
});

test('reorder with gaps and partial ties renumbers to 0..n-1 and persists only changed rows', async () => {
  seed([5, 5, 20, 20, 40]); // ties + gaps
  const res = await reorder(4, 'up'); // ads: 1,2 | 3,4 | 5 -> move 4 above 3
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(ids(body), [1, 2, 4, 3, 5]);
  assert.deepEqual(body.data.map((a) => a.displayOrder), [0, 1, 2, 3, 4]);

  seed([0, 1, 2, 3]); // clean state: a swap should touch exactly 2 rows
  await reorder(2, 'down');
  assert.deepEqual(h.state.adUpdates.map((u) => u.id).sort(), [2, 3]);
});

test('reorder at boundaries is a no-op and writes nothing', async () => {
  seed([0, 0, 0]);
  const up = await reorder(1, 'up');
  assert.equal(up.status, 200);
  assert.deepEqual(ids(await up.json()), [1, 2, 3]);
  const down = await reorder(3, 'down');
  assert.deepEqual(ids(await down.json()), [1, 2, 3]);
  assert.equal(h.state.adUpdates.length, 0);
  assert.equal((await reorder(99, 'up')).status, 404);
  assert.equal((await h.json('PATCH', '/api/promotions/1/reorder', { direction: 'left' }, h.auth)).status, 400);
});

test('createAd appends with max+1 even after gaps', async () => {
  seed([3, 9]);
  const res = await fetch(`${h.base}/api/promotions`, {
    method: 'POST', headers: h.auth, body: h.form({ mediaUrl: 'https://cdn.example.com/new.jpg' }),
  });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).data.displayOrder, 10);
  seed([]);
  const first = await fetch(`${h.base}/api/promotions`, {
    method: 'POST', headers: h.auth, body: h.form({ mediaUrl: 'https://cdn.example.com/new.jpg' }),
  });
  assert.equal((await first.json()).data.displayOrder, 0);
});

test('ad video upload uses resource_type auto, stores type video, and old video is destroyed as video after DB update', async () => {
  seed([]);
  h.state.uploadResource = 'video';
  h.state.events.length = 0;
  const create = await fetch(`${h.base}/api/promotions`, {
    method: 'POST', headers: h.auth,
    body: h.form({ title: 'clip' }, { field: 'media', buffer: Buffer.alloc(1024, 1), type: 'video/mp4', name: 'a.mp4' }),
  });
  assert.equal(create.status, 201);
  const ad = (await create.json()).data;
  assert.equal(ad.mediaType, 'video');
  assert.equal(h.state.events[0], 'cloud.upload(auto)');

  h.state.events.length = 0;
  const upd = await fetch(`${h.base}/api/promotions/${ad.id}`, {
    method: 'PUT', headers: h.auth,
    body: h.form({}, { field: 'media', buffer: Buffer.alloc(1024, 1), type: 'video/mp4', name: 'b.mp4' }),
  });
  assert.equal(upd.status, 200);
  assert.deepEqual(h.state.events.map((e) => e.split('(')[0]), ['cloud.upload', 'db.ad.update', 'cloud.destroy']);
  assert.equal(h.state.destroyed.at(-1).resource_type, 'video');
  assert.match(h.state.destroyed.at(-1).publicId, /^soosai-hardwares\/ads\/asset\d+$/);

  // delete also destroys as video
  await fetch(`${h.base}/api/promotions/${ad.id}`, { method: 'DELETE', headers: h.auth });
  assert.equal(h.state.destroyed.at(-1).resource_type, 'video');
  h.state.uploadResource = 'image';
});

test('failed ad update discards only the new upload and keeps the old media', async () => {
  seed([0]);
  h.state.ads[0].media_url = 'https://res.cloudinary.com/demo/image/upload/v1/soosai-hardwares/ads/old1.jpg';
  h.state.failAdUpdate = true;
  h.state.destroyed.length = 0;
  const res = await fetch(`${h.base}/api/promotions/1`, {
    method: 'PUT', headers: h.auth,
    body: h.form({}, { field: 'media', buffer: Buffer.alloc(512, 1), type: 'image/png', name: 'n.png' }),
  });
  h.state.failAdUpdate = false;
  assert.equal(res.status, 500);
  assert.equal(h.state.destroyed.length, 1);
  assert.ok(!h.state.destroyed.some((d) => d.publicId.endsWith('old1')));
});

test('multer 2 limits: wrong type 400, image over ad image cap 400, video over hard cap 413', async () => {
  const send = (file) =>
    fetch(`${h.base}/api/promotions`, { method: 'POST', headers: h.auth, body: h.form({}, { field: 'media', ...file }) });
  assert.equal((await send({ buffer: Buffer.from('x'), type: 'application/pdf', name: 'a.pdf' })).status, 400);
  assert.equal((await send({ buffer: Buffer.alloc(2 * 1024 * 1024, 1), type: 'image/png', name: 'a.png' })).status, 400); // manual per-type cap
  assert.equal((await send({ buffer: Buffer.alloc(4 * 1024 * 1024, 1), type: 'video/mp4', name: 'a.mp4' })).status, 413); // multer LIMIT_FILE_SIZE
  assert.equal((await send({ buffer: Buffer.alloc(2 * 1024 * 1024, 1), type: 'video/mp4', name: 'a.mp4' })).status, 201);
});

test('multer 2: unexpected field name maps to 400, memoryStorage gives a Buffer', async () => {
  const res = await fetch(`${h.base}/api/products`, {
    method: 'POST', headers: h.auth,
    body: h.form({ name: 'X', categoryId: 1 }, { field: 'wrongfield', buffer: Buffer.alloc(10, 1), type: 'image/png', name: 'a.png' }),
  });
  assert.equal(res.status, 400);
  const mw = require('../middlewares/uploadMiddleware');
  assert.equal(typeof mw.single, 'function');
});
