// Serves /, /products and /category/:slug with real content in the raw HTML,
// real status codes, and no dependence on the browser running JavaScript.
//   200  valid page (fresh or cached catalogue, or store details for the homepage)
//   404  unknown category
//   503  backend unavailable and nothing cached -> Googlebot retries later

import { UpstreamError, applyHead, loadCatalog, loadShell, sendUnavailable } from './_seo.js';
import { buildCategory, buildHome, buildNotFound, buildProducts } from './_pages.js';

const send = (res, status, html, cache) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.end(html);
};

export default async function handler(req, res) {
  const type = String(req.query.type || 'home');
  const slug = String(req.query.slug || '').toLowerCase();

  let shell;
  try {
    shell = await loadShell();
  } catch {
    return sendUnavailable(res, 60);
  }

  let catalog;
  try {
    catalog = await loadCatalog();
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    if (type !== 'home') return sendUnavailable(res, 120, shell);
    catalog = { categories: [], products: [], stale: true };
  }

  let page;
  if (type === 'products') page = buildProducts(catalog);
  else if (type === 'category') page = /^[a-z0-9-]{1,80}$/.test(slug) ? buildCategory({ slug, ...catalog }) : null;
  else page = buildHome(catalog);

  if (!page) page = buildNotFound('Category not found');

  return send(res, page.status, applyHead(shell, page.head), page.cache);
}
