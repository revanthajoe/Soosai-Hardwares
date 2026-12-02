// Checklist item 2: getPublicIdFromUrl against the URL shapes Cloudinary emits.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.CLOUDINARY_CLOUD_NAME = 'demo';
const { getPublicIdFromUrl } = require('../config/cloudinary');

const B = 'https://res.cloudinary.com/demo';
const cases = [
  ['plain, no version', `${B}/image/upload/sample.jpg`, 'sample'],
  ['versioned', `${B}/image/upload/v1700000000/sample.jpg`, 'sample'],
  ['folder + version', `${B}/image/upload/v1700000000/soosai-hardwares/products/abc123.jpg`, 'soosai-hardwares/products/abc123'],
  ['folder, no version', `${B}/image/upload/soosai-hardwares/products/abc123.png`, 'soosai-hardwares/products/abc123'],
  ['transformation + version', `${B}/image/upload/c_limit,w_800/v1700000000/soosai-hardwares/products/abc123.jpg`, 'soosai-hardwares/products/abc123'],
  ['chained transformations + version', `${B}/image/upload/c_limit,w_800/q_auto:good/f_auto/v1700000000/soosai-hardwares/products/abc123.webp`, 'soosai-hardwares/products/abc123'],
  ['transformation, no version', `${B}/image/upload/c_limit,w_800/soosai-hardwares/products/abc123.jpg`, 'soosai-hardwares/products/abc123'],
  ['single-param transformation, no version', `${B}/image/upload/f_auto/soosai-hardwares/ads/abc.jpg`, 'soosai-hardwares/ads/abc'],
  ['video', `${B}/video/upload/v1700000000/soosai-hardwares/ads/clip01.mp4`, 'soosai-hardwares/ads/clip01'],
  ['video with transformation', `${B}/video/upload/q_auto/v1700000000/soosai-hardwares/ads/clip01.webm`, 'soosai-hardwares/ads/clip01'],
  ['query string', `${B}/image/upload/v1/soosai-hardwares/products/a.jpg?_a=xyz`, 'soosai-hardwares/products/a'],
  ['dots in folder name', `${B}/image/upload/v1/my.folder/products/a.jpg`, 'my.folder/products/a'],
  ['percent-encoded', `${B}/image/upload/v1/soosai-hardwares/my%20file.jpg`, 'soosai-hardwares/my file'],
  ['gif', `${B}/image/upload/v1/soosai-hardwares/ads/spin.gif`, 'soosai-hardwares/ads/spin'],
];
for (const [name, url, expected] of cases) {
  test(`getPublicIdFromUrl: ${name}`, () => assert.equal(getPublicIdFromUrl(url), expected));
}

test('getPublicIdFromUrl: non-Cloudinary / empty inputs give null', () => {
  assert.equal(getPublicIdFromUrl(''), null);
  assert.equal(getPublicIdFromUrl(null), null);
  assert.equal(getPublicIdFromUrl(undefined), null);
  assert.equal(getPublicIdFromUrl('https://example.com/a.jpg'), null);
  assert.equal(getPublicIdFromUrl('/uploads/a.jpg'), null);
  assert.equal(getPublicIdFromUrl(`${B}/image/fetch/https://x.com/a.jpg`), null);
});

test('deleteFromCloudinary passes resource_type through and ignores empty ids', async () => {
  const { cloudinary, deleteFromCloudinary } = require('../config/cloudinary');
  const calls = [];
  cloudinary.uploader.destroy = async (id, opts) => { calls.push([id, opts]); return { result: 'ok' }; };
  assert.equal(await deleteFromCloudinary(''), null);
  await deleteFromCloudinary('a/b', 'video');
  await deleteFromCloudinary('a/c');
  assert.deepEqual(calls, [['a/b', { resource_type: 'video' }], ['a/c', { resource_type: 'image' }]]);
});

test('uploadToCloudinary: images get the 800px transformation, auto/video do not, folder option wins', async () => {
  const { cloudinary, uploadToCloudinary } = require('../config/cloudinary');
  const seen = [];
  cloudinary.uploader.upload_stream = (opts, cb) => ({ end: () => { seen.push(opts); cb(null, { secure_url: 'u', public_id: 'p' }); } });
  await uploadToCloudinary(Buffer.from('x'));
  await uploadToCloudinary(Buffer.from('x'), { folder: 'soosai-hardwares/ads', resource_type: 'auto' });
  assert.equal(seen[0].folder, 'soosai-hardwares/products');
  assert.ok(Array.isArray(seen[0].transformation));
  assert.equal(seen[1].folder, 'soosai-hardwares/ads');
  assert.equal(seen[1].resource_type, 'auto');
  assert.equal(seen[1].transformation, undefined);
  cloudinary.uploader.upload_stream = (opts, cb) => ({ end: () => cb(new Error('boom')) });
  await assert.rejects(uploadToCloudinary(Buffer.from('x')), /boom/);
});
