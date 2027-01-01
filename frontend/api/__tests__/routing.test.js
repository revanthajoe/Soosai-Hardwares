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

// dist/ contents. index.html is deliberately absent: the build renames it to
// app.html (vite.config.js) so "/" is not answered by a static file before the
// rewrite to the homepage function can run. robots.txt is emitted at build.
const staticFiles = new Set([
  '/app.html',
  '/robots.txt',
  ...fs.readdirSync(path.join(frontendDir, 'public')).map((f) => `/${f}`),
  '/assets/index-abc.js',
]);

// Static files and functions win over rewrites; then rewrites in order.
const route = (url) => {
  let [pathname] = url.split('?');
  // "trailingSlash": false makes Vercel redirect /x/ to /x before routing.
  if (config.trailingSlash === false && pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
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
  for (const p of ['/assets/index-abc.js', '/favicon.svg', '/cover.png', '/robots.txt']) {
    assert.deepEqual(route(p), { kind: 'static', path: p });
  }
});

test('/index.html is not a second copy of the homepage', () => {
  assert.equal(route('/index.html').path, '/api/notfound');
  assert.equal(config.trailingSlash, false);
});

test('home, products and category pages are rendered by the page function', () => {
  assert.equal(route('/').path, '/api/page?type=home');
  assert.equal(route('/products').path, '/api/page?type=products');
  assert.equal(route('/products/').path, '/api/page?type=products');
  assert.equal(route('/products?x=1').path, '/api/page?type=products');
  assert.equal(route('/category/paints').path, '/api/page?type=category&slug=paints');
  assert.equal(route('/category/paints/').path, '/api/page?type=category&slug=paints');
  assert.equal(route('/category').path, '/api/notfound');
  assert.equal(route('/category/a/b').path, '/api/notfound');
});

test('admin routes go to the SPA shell', () => {
  for (const p of ['/admin', '/admin/', '/admin/dashboard', '/admin/products/3/edit']) {
    assert.equal(route(p).path, '/app.html', p);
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
  for (const p of ['/app.html', '/admin', '/admin/dashboard', '/admin/products/3/edit']) {
    assert.ok(rules.some((r) => toRegex(r.source).test(p)), p);
  }
  assert.ok(!rules.some((r) => toRegex(r.source).test('/products')));
});

test('functions bundle the built shell', () => {
  assert.equal(config.functions['api/*.js'].includeFiles, 'dist/app.html');
});
