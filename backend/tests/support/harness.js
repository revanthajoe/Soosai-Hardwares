/**
 * Test harness: boots the real Express app on an ephemeral port with the DB
 * layer (models) and Cloudinary uploader replaced by in-memory stubs. Real
 * HTTP is used end to end; nothing talks to Supabase or Cloudinary.
 */
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');

const DEFAULT_ENV = {
  SUPABASE_URL: 'http://127.0.0.1:9',
  SUPABASE_SERVICE_KEY: 'dummy-test-key',
  JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
  NODE_ENV: 'test',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: 'p<a>&ss"w0rd',
  CLOUDINARY_CLOUD_NAME: 'demo',
  CLOUDINARY_API_KEY: 'x',
  CLOUDINARY_API_SECRET: 'x',
  RATE_LIMIT_MAX_REQUESTS: '100000',
  RATE_LIMIT_WINDOW_MS: '900000',
  MAX_FILE_SIZE: '5242880',
  MAX_AD_IMAGE_FILE_SIZE: '15728640',
  MAX_VIDEO_FILE_SIZE: '104857600',
  REQUIRE_SERVICE_ROLE: 'false',
  REDIS_URL: '',
  ENABLE_DOCS: '',
  LOG_LEVEL: 'error',
  LOG_DIR: path.join(os.tmpdir(), 'soosai-test-logs'),
};

async function createHarness(envOverrides = {}) {
  Object.assign(process.env, DEFAULT_ENV, envOverrides);

  const { app } = require('../../server');
  const models = require('../../models');
  const { cloudinary } = require('../../config/cloudinary');

  const state = {
    events: [], // ordered log of db/cloud operations
    products: [],
    ads: [],
    categories: [{ id: 1, name: 'Tools', slug: 'tools' }],
    reviews: [],
    adUpdates: [],
    destroyed: [],
    nextProductId: 1,
    nextAdId: 1,
    nextAsset: 1,
    failProductCreate: false,
    failProductUpdate: false,
    failAdUpdate: false,
    failUpload: false,
    uploadResource: 'image', // what the mocked Cloudinary reports for the next upload
    findAllCalls: 0,
  };

  const reshapeProduct = (r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    categoryId: r.category_id,
    brand: r.brand,
    unit: r.unit,
    nickname: r.nickname,
    description: r.description,
    image: r.image,
    isActive: r.is_active,
    isFeatured: r.is_featured,
  });

  // ---- Product / Category / Review / Analytics / User stubs ----
  models.Category.findById = async (id) => state.categories.find((c) => c.id === Number(id)) || null;
  models.Category.findBySlug = async (slug) => state.categories.find((c) => c.slug === slug) || null;
  models.Category.findAll = async () => state.categories;
  models.Category.create = async (row) => {
    const c = { id: state.categories.length + 1, ...row };
    state.categories.push(c);
    return c;
  };
  models.Product.findOneBySlug = async (slug, excludeId = null) =>
    state.products.find((p) => p.slug === slug && p.id !== excludeId) || null;
  models.Product.findById = async (id) => {
    const r = state.products.find((p) => p.id === Number(id));
    return r ? reshapeProduct(r) : null;
  };
  models.Product.create = async (row) => {
    state.events.push('db.product.create');
    if (state.failProductCreate) throw new Error('db down');
    const r = { id: state.nextProductId++, ...row };
    state.products.push(r);
    return reshapeProduct(r);
  };
  models.Product.update = async (id, updates) => {
    state.events.push('db.product.update');
    if (state.failProductUpdate) throw new Error('db down');
    const r = state.products.find((p) => p.id === Number(id));
    Object.assign(r, updates);
    return reshapeProduct(r);
  };
  models.Product.delete = async (id) => {
    state.products = state.products.filter((p) => p.id !== Number(id));
  };
  models.Product.countByCategory = async () => 0;
  models.Product.getBrands = async () => [];
  models.Product.findAll = async ({ activeOnly = true } = {}) => {
    state.findAllCalls++;
    const rows = state.products.filter((p) => (activeOnly ? p.is_active : true)).map(reshapeProduct);
    return { rows, count: rows.length };
  };
  models.Review.create = async (row) => {
    state.reviews.push(row);
    return { id: state.reviews.length, ...row };
  };
  models.Review.findShopReviews = async () => [];
  models.User.findById = async () => null;
  models.User.findByUsername = async () => null;
  models.Analytics.increment = async () => 1;

  // ---- Advertisement stub (ties in display_order are preserved) ----
  const reshapeAd = (r) => ({
    id: r.id,
    title: r.title,
    mediaUrl: r.media_url,
    mediaType: r.media_type,
    linkUrl: r.link_url,
    displayOrder: r.display_order,
    isActive: r.is_active,
  });
  models.Advertisement.findAll = async ({ activeOnly = false } = {}) =>
    state.ads
      .filter((a) => (activeOnly ? a.is_active : true))
      .map((a, i) => ({ a, i }))
      // Like Postgres without a tiebreaker: ties come back in storage order.
      .sort((x, y) => x.a.display_order - y.a.display_order || x.i - y.i)
      .map((x) => reshapeAd(x.a));
  models.Advertisement.findById = async (id) => {
    const r = state.ads.find((a) => a.id === Number(id));
    return r ? reshapeAd(r) : null;
  };
  models.Advertisement.create = async (row) => {
    state.events.push('db.ad.create');
    const r = { id: state.nextAdId++, ...row };
    state.ads.push(r);
    return reshapeAd(r);
  };
  models.Advertisement.update = async (id, updates) => {
    state.events.push('db.ad.update');
    if (state.failAdUpdate) throw new Error('db down');
    const r = state.ads.find((a) => a.id === Number(id));
    Object.assign(r, updates);
    state.adUpdates.push({ id: Number(id), updates: { ...updates } });
    return reshapeAd(r);
  };
  models.Advertisement.delete = async (id) => {
    state.events.push('db.ad.delete');
    state.ads = state.ads.filter((a) => a.id !== Number(id));
  };
  models.Advertisement.getMaxDisplayOrder = async () =>
    state.ads.length ? Math.max(...state.ads.map((a) => a.display_order)) : -1;

  // ---- Cloudinary mock ----
  cloudinary.uploader.upload_stream = (opts, cb) => ({
    end: () => {
      state.events.push(`cloud.upload(${opts.resource_type})`);
      if (state.failUpload) return cb(new Error('cloudinary down'));
      const n = state.nextAsset++;
      const kind = state.uploadResource;
      const ext = kind === 'video' ? 'mp4' : 'jpg';
      return cb(null, {
        secure_url: `https://res.cloudinary.com/demo/${kind}/upload/v1700000000/${opts.folder}/asset${n}.${ext}`,
        public_id: `${opts.folder}/asset${n}`,
      });
    },
  });
  cloudinary.uploader.destroy = async (publicId, opts) => {
    state.events.push(`cloud.destroy(${publicId},${opts && opts.resource_type})`);
    state.destroyed.push({ publicId, resource_type: opts && opts.resource_type });
    return { result: 'ok' };
  };

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const token = jwt.sign({ id: 'env-admin', role: 'admin' }, process.env.JWT_SECRET, { algorithm: 'HS256' });
  const auth = { Authorization: `Bearer ${token}` };

  const form = (fields = {}, file) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    if (file) fd.append(file.field, new Blob([file.buffer], { type: file.type }), file.name);
    return fd;
  };

  return {
    app,
    base,
    state,
    models,
    cloudinary,
    token,
    auth,
    form,
    close: () => new Promise((resolve) => server.close(resolve)),
    json: (method, url, body, headers = {}) =>
      fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
  };
}

module.exports = { createHarness };
