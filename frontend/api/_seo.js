// Shared helpers for the SEO serverless functions (the leading underscore keeps
// Vercel from exposing this file as a route).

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

// The built SPA shell. Preferred source is dist/index.html bundled into the
// function (vercel.json "functions.includeFiles"), which costs no network time.
// Only if that file is missing do we fetch SITE_URL/index.html (static files are
// served before rewrites, so that URL never loops back into a function).
const SHELL_FETCH_TIMEOUT_MS = 2500;
let shellCache = null;

export const loadShell = async () => {
  if (shellCache) return shellCache;
  const candidates = [
    process.env.SHELL_PATH,
    path.join(process.cwd(), 'dist', 'index.html'),
    fileURLToPath(new URL('../dist/index.html', import.meta.url)),
  ].filter(Boolean);
  for (const file of candidates) {
    try {
      shellCache = await readFile(file, 'utf8');
      return shellCache;
    } catch {
      // try the next candidate
    }
  }
  const response = await fetch(`${SITE_URL}/index.html`, { signal: AbortSignal.timeout(SHELL_FETCH_TIMEOUT_MS) });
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

// Rewrites the shell's head so crawlers get page-specific metadata in the raw
// HTML, without needing to run JavaScript. Replacement callbacks are used so
// "$" sequences in product text are never interpreted as replace patterns.
export const applyHead = (html, { title, description, canonical, image, robots, jsonLd, bodyHtml }) => {
  let out = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(title)}</title>`);
  out = setMeta(out, 'name', 'description', description);
  out = out.replace(
    /<link rel="canonical" href="[^"]*" \/>/,
    () => `<link rel="canonical" href="${escapeHtml(canonical)}" />`
  );
  out = setMeta(out, 'property', 'og:url', canonical);
  out = setMeta(out, 'property', 'og:title', title);
  out = setMeta(out, 'property', 'og:description', description);
  out = setMeta(out, 'name', 'twitter:url', canonical);
  out = setMeta(out, 'name', 'twitter:title', title);
  out = setMeta(out, 'name', 'twitter:description', description);
  if (image) {
    out = setMeta(out, 'property', 'og:image', image);
    out = setMeta(out, 'name', 'twitter:image', image);
  }

  const extra = [];
  if (robots) extra.push(`<meta name="robots" content="${robots}" />`);
  if (jsonLd) {
    // "<" is escaped so product text can never close the script tag.
    extra.push(
      `<script type="application/ld+json" data-ssr="true">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    );
  }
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
