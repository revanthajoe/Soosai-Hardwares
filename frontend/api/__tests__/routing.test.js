import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { frontendDir } from './helpers.js';

const config = JSON.parse(fs.readFileSync(path.join(frontendDir, 'vercel.json'), 'utf8'));

// Emulates the path-to-regexp subset used in vercel.json (non-strict trailing
// slash, ":name", ":name*" and raw "(...)" groups).
const toRegex = (source) =>
  new RegExp(
    '^' +
      source
        .replace(/\/:(\w+)\*/g, '(?:/(?<$1>.*))?')
        .replace(/:(\w+)/g, '(?<$1>[^/]+?)') +
      '/?$'
  );

const staticFiles = new Set([
  '/index.html',
  ...fs.readdirSync(path.join(frontendDir, 'public')).map((f) => `/${f}`),
  '/assets/index-abc.js',
]);

// Static files and functions win over rewrites; then rewrites in order.
const route = (url) => {
  const [pathname] = url.split('?');
  if (staticFiles.has(pathname)) return { kind: 'static', path: pathname };
  if (pathname.startsWith('/api/')) return { kind: 'function', path: pathname };
  for (const rule of config.rewrites) {
    const m = toRegex(rule.source).exec(pathname);
    if (!m) continue;
    const dest = rule.destination.replace(/:(\w+)/g, (_, k) => m.groups?.[k] ?? '');
    if (/^https?:/.test(dest)) return { kind: 'proxy', path: dest };
    return { kind: dest.startsWith('/api/') ? 'function' : 'static', path: dest };
  }
  return { kind: 'none' };
};

test('static files are never rewritten', () => {
  for (const p of ['/assets/index-abc.js', '/favicon.svg', '/cover.png', '/robots.txt', '/index.html']) {
    assert.deepEqual(route(p), { kind: 'static', path: p });
  }
});

test('SPA routes go to the shell', () => {
  for (const p of ['/', '/admin', '/admin/', '/admin/dashboard', '/admin/products/3/edit']) {
    const r = route(p);
    assert.equal(r.path, '/index.html', p);
  }
});

test('catalog routes use the shell with catalog metadata', () => {
  for (const p of ['/products', '/products/', '/products?x=1']) {
    assert.equal(route(p).path, '/catalog.html', p);
  }
});

test('product URLs go to the product function with the id', () => {
  assert.equal(route('/products/abc').path, '/api/product?id=abc');
  assert.equal(route('/products/42').path, '/api/product?id=42');
  assert.equal(route('/products/42/').path, '/api/product?id=42');
});

test('sitemap is proxied to the backend', () => {
  assert.equal(route('/sitemap.xml').kind, 'proxy');
  assert.match(route('/sitemap.xml').path, /\/api\/sitemap$/);
});

test('junk URLs reach the 404 function', () => {
  for (const p of ['/nope', '/products/1/2', '/admin-panel', '/wp-login.php', '/productsx']) {
    assert.equal(route(p).path, '/api/notfound', p);
  }
});

test('admin responses carry X-Robots-Tag noindex', () => {
  const rules = config.headers.filter((h) => h.headers.some((x) => x.key === 'X-Robots-Tag'));
  for (const p of ['/admin', '/admin/dashboard', '/admin/products/3/edit']) {
    assert.ok(rules.some((r) => toRegex(r.source).test(p)), p);
  }
  assert.ok(!rules.some((r) => toRegex(r.source).test('/products')));
});

test('functions bundle the built shell', () => {
  assert.equal(config.functions['api/*.js'].includeFiles, 'dist/index.html');
});
