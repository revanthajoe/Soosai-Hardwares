import { API_BASE_URL, SITE_URL, absoluteMediaUrl, applyHead, escapeHtml, loadShell } from './_seo.js';

// Vercel Hobby functions are capped at 10s. Budget: API <= 6s, plus the shell
// (read from disk; network fallback <= 2.5s) => worst case ~8.5s.
const FETCH_TIMEOUT_MS = 6000;

const send = (res, status, html, cache) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', cache);
  res.end(html);
};

const unavailable = (res, retryAfter) => {
  res.statusCode = 503;
  res.setHeader('Retry-After', String(retryAfter));
  res.setHeader('Cache-Control', 'no-store');
  res.end('Service temporarily unavailable');
};

const notFoundPage = (shell, title, description) =>
  applyHead(shell, {
    title,
    description,
    canonical: `${SITE_URL}/products`,
    robots: 'noindex, follow',
  });

export default async function handler(req, res) {
  const id = String(req.query.id || '');

  const getShell = async () => {
    try {
      return await loadShell();
    } catch {
      return null;
    }
  };

  if (!/^[1-9]\d{0,9}$/.test(id)) {
    const shell = await getShell();
    if (!shell) return unavailable(res, 60);
    return send(
      res,
      404,
      notFoundPage(shell, 'Page not found | Soosai Hardwares', 'The page you requested does not exist.'),
      'public, s-maxage=3600'
    );
  }

  let apiResponse;
  try {
    apiResponse = await fetch(`${API_BASE_URL}/products/${id}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    // Sleeping/unreachable backend: tell crawlers to retry later instead of
    // serving a thin 200 page that gets classified as a soft 404.
    return unavailable(res, 120);
  }

  if (apiResponse.status === 404) {
    const shell = await getShell();
    if (!shell) return unavailable(res, 60);
    return send(
      res,
      404,
      notFoundPage(shell, 'Product not found | Soosai Hardwares', 'This product is no longer available at Soosai Hardwares.'),
      'public, s-maxage=300, stale-while-revalidate=3600'
    );
  }

  if (!apiResponse.ok) {
    return unavailable(res, 120);
  }

  let product;
  try {
    ({ data: product } = await apiResponse.json());
  } catch {
    return unavailable(res, 120);
  }
  if (!product || !product.id || !product.name) return unavailable(res, 120);

  const shell = await getShell();
  if (!shell) return unavailable(res, 60);
  const canonical = `${SITE_URL}/products/${product.id}`;
  const image = absoluteMediaUrl(product.image);
  const description = product.description
    ? `${product.name} — ${product.description.substring(0, 140)}. View details and order via WhatsApp at Soosai Hardwares.`
    : `${product.name} from Soosai Hardwares. View product details and contact us on WhatsApp for availability and ordering.`;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description || undefined,
    image: product.image ? [image] : undefined,
    sku: String(product.id),
    brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
    category: product.category?.name || undefined,
    url: canonical,
  };

  const bodyHtml = `<h1>${escapeHtml(product.name)}</h1>
<p>${escapeHtml(product.description || description)}</p>
<p><a href="/products">Browse all products at Soosai Hardwares</a></p>`;

  return send(
    res,
    200,
    applyHead(shell, {
      title: `${product.name} | Soosai Hardwares`,
      description,
      canonical,
      image,
      jsonLd,
      bodyHtml,
    }),
    'public, s-maxage=300, stale-while-revalidate=86400'
  );
}
