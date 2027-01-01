import { UpstreamError, applyHead, fetchApi, loadShell, sendUnavailable } from './_seo.js';
import { buildNotFound, buildProduct } from './_pages.js';

const RELATED_TIMEOUT_MS = 2500; // best effort; never delays or fails the page

const send = (res, status, html, cache) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.end(html);
};

export default async function handler(req, res) {
  const id = String(req.query.id || '');

  const getShell = async () => {
    try {
      return await loadShell();
    } catch {
      return null;
    }
  };

  const apiUnavailable = async () => sendUnavailable(res, 120, await getShell(), 'Product temporarily unavailable');

  const notFound = async (title) => {
    const shell = await getShell();
    if (!shell) return sendUnavailable(res, 60);
    const page = buildNotFound(title);
    return send(res, page.status, applyHead(shell, page.head), page.cache);
  };

  // Anything that is not a plain positive integer id can never be a product.
  if (!/^[1-9]\d{0,9}$/.test(id)) return notFound('Page not found');

  let result;
  try {
    // Sleeping/unreachable backend: tell crawlers to retry later instead of
    // serving a thin 200 page that gets classified as a soft 404.
    result = await fetchApi(`/products/${id}`);
  } catch (error) {
    if (!(error instanceof UpstreamError)) throw error;
    return apiUnavailable();
  }

  if (result.notFound) return notFound('Product not found');

  const product = result.body && result.body.data;
  if (!product || !product.id || !product.name) return apiUnavailable();

  // Related products from the same category, for internal linking. Optional.
  let related = [];
  if (product.categoryId) {
    try {
      const rel = await fetchApi(`/products?category=${product.categoryId}&limit=7`, RELATED_TIMEOUT_MS);
      related = ((rel.body && rel.body.data) || []).filter((p) => p.id !== product.id).slice(0, 6);
    } catch {
      related = [];
    }
  }

  const shell = await getShell();
  if (!shell) return sendUnavailable(res, 60);

  const page = buildProduct({ product, related });
  return send(res, page.status, applyHead(shell, page.head), page.cache);
}
