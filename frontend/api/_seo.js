// Shared helpers for the SEO serverless functions (the leading underscore keeps
// Vercel from exposing this file as a route).
//
// SITE_URL is the single canonical origin for canonical tags, Open Graph,
// structured data and absolute image URLs. Change it (env var) when the site
// moves to a custom domain; nothing else in this folder hardcodes the host.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE_URL = (process.env.SITE_URL || 'https://soosai-hardwares.vercel.app').replace(/\/$/, '');
export const API_BASE_URL = (process.env.API_BASE_URL || 'https://soosai-hardwares.onrender.com/api').replace(/\/$/, '');
const API_ORIGIN = API_BASE_URL.replace(/\/api$/, '');

export const escapeHtml = (value = '') =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const absoluteMediaUrl = (path) => {
  if (!path) return `${SITE_URL}/cover.png`;
  if (/^https?:\/\//.test(path)) return path;
  return `${API_ORIGIN}${path}`;
};

// The built SPA shell. Preferred source is dist/app.html bundled into the
// function (vercel.json "functions.includeFiles"), which costs no network time.
// Only if that file is missing do we fetch SITE_URL/app.html (static files are
// served before rewrites, so that URL never loops back into a function).
const SHELL_FETCH_TIMEOUT_MS = 2500;
let shellCache = null;

export const loadShell = async () => {
  if (shellCache) return shellCache;
  const candidates = [
    process.env.SHELL_PATH,
    path.join(process.cwd(), 'dist', 'app.html'),
    fileURLToPath(new URL('../dist/app.html', import.meta.url)),
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      shellCache = await readFile(file, 'utf8');
      return shellCache;
    } catch {
      // try the next candidate
    }
  }
  const response = await fetch(`${SITE_URL}/app.html`, { signal: AbortSignal.timeout(SHELL_FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`shell fetch failed: ${response.status}`);
  shellCache = await response.text();
  return shellCache;
};

export const resetShellCache = () => {
  shellCache = null;
};

const setMeta = (html, attr, key, content) =>
  html.replace(
    new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`),
    () => `<meta ${attr}="${key}" content="${escapeHtml(content)}" />`
  );

const dropTag = (html, pattern) => html.replace(pattern, '');

const scriptFor = (jsonLd) =>
  // "<" is escaped so page text can never close the script tag.
  `<script type="application/ld+json" data-ssr="true">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`;

// Rewrites the shell's head so crawlers get page-specific metadata in the raw
// HTML, without needing to run JavaScript. Replacement callbacks are used so
// "$" sequences in product text are never interpreted as replace patterns.
//
// canonical === null means "this URL has no canonical" (404 pages): the tag and
// og/twitter url tags are removed rather than pointing at the homepage.
export const applyHead = (html, { title, description, canonical, image, robots, jsonLd, bodyHtml }) => {
  let out = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  out = setMeta(out, 'name', 'description', description);

  if (canonical === null) {
    out = dropTag(out, /\s*<link rel="canonical" href="[^"]*" \/>/);
    out = dropTag(out, /\s*<meta property="og:url" content="[^"]*" \/>/);
    out = dropTag(out, /\s*<meta name="twitter:url" content="[^"]*" \/>/);
  } else {
    out = out.replace(
      /<link rel="canonical" href="[^"]*" \/>/,
      () => `<link rel="canonical" href="${escapeHtml(canonical)}" />`
    );
    out = setMeta(out, 'property', 'og:url', canonical);
    out = setMeta(out, 'name', 'twitter:url', canonical);
  }

  out = setMeta(out, 'property', 'og:title', title);
  out = setMeta(out, 'property', 'og:description', description);
  out = setMeta(out, 'name', 'twitter:title', title);
  out = setMeta(out, 'name', 'twitter:description', description);
  if (image) {
    out = setMeta(out, 'property', 'og:image', image);
    out = setMeta(out, 'name', 'twitter:image', image);
  }

  const extra = [];
  if (robots) extra.push(`<meta name="robots" content="${robots}" />`);
  for (const block of [].concat(jsonLd || [])) extra.push(scriptFor(block));
  if (extra.length) out = out.replace('</head>', () => `${extra.join('\n')}\n</head>`);

  if (bodyHtml) {
    out = out.replace(
      // The Vite build hoists the module script into <head>, so the root div
      // is matched on its own (it contains no nested <div>).
      /<div id="root">[\s\S]*?<\/div>/,
      () => `<div id="root">${bodyHtml}</div>`
    );
  }
  return out;
};

export const sendUnavailable = (res, retryAfter, shell, title = 'Service temporarily unavailable') => {
  const message = 'Please try again shortly.';
  res.statusCode = 503;
  res.setHeader('Retry-After', String(retryAfter));
  res.setHeader('Cache-Control', 'no-store');
  if (!shell) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end(`${title}. ${message}`);
  }

  // Let the browser start React and use its existing API retry logic.
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.end(applyHead(shell, {
    title,
    description: message,
    canonical: null,
    bodyHtml: `<h1>${escapeHtml(title)}</h1><p>${message}</p><p><a href="/products">Browse products</a></p>`,
  }));
};

// ---- backend access -------------------------------------------------------

export class UpstreamError extends Error {}

const API_TIMEOUT_MS = 6000; // Vercel Hobby functions are capped at 10s.

export const fetchApi = async (apiPath, timeoutMs = API_TIMEOUT_MS) => {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${apiPath}`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new UpstreamError(`network: ${error.message}`);
  }
  if (response.status === 404) return { notFound: true };
  if (!response.ok) throw new UpstreamError(`status ${response.status}`);
  try {
    return { body: await response.json() };
  } catch {
    throw new UpstreamError('bad json');
  }
};

// The whole active catalogue plus categories, read in pages of 200 (the API's
// maximum). The last good copy is kept in memory: if the backend is asleep or
// erroring, a warm function serves that slightly stale (but real) catalogue
// instead of an empty/shell page. With no copy at all it throws, and callers
// answer 503 so Google retries instead of recording a thin page.
let lastGood = null;
export const resetCatalogCache = () => {
  lastGood = null;
};

export const loadCatalog = async () => {
  try {
    const [categoriesRes, firstRes] = await Promise.all([
      fetchApi('/categories'),
      fetchApi('/products?limit=200&page=1'),
    ]);
    if (categoriesRes.notFound || firstRes.notFound) throw new UpstreamError('missing endpoint');

    const products = [...(firstRes.body.data || [])];
    const pages = Math.min(Number(firstRes.body.pagination?.pages) || 1, 10);
    for (let page = 2; page <= pages; page += 1) {
      const next = await fetchApi(`/products?limit=200&page=${page}`);
      if (next.notFound) throw new UpstreamError('missing page');
      products.push(...(next.body.data || []));
    }

    lastGood = { categories: categoriesRes.body.data || [], products, at: Date.now() };
    return { categories: lastGood.categories, products, stale: false };
  } catch (error) {
    if (lastGood) return { categories: lastGood.categories, products: lastGood.products, stale: true };
    throw error instanceof UpstreamError ? error : new UpstreamError(error.message);
  }
};
