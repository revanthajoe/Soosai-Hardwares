/**
 * Sitemap Controller
 * Generates dynamic XML sitemap from database products and categories
 */

const { logger } = require('../config/logger');

const SITE_URL = (process.env.SITE_URL || process.env.CLIENT_URL || 'https://soosai-hardwares.vercel.app')
  .replace(/\/$/, '');
// CLIENT_URL may point at localhost in dev; the sitemap must always use the public host.
const MIN_CATEGORY_PRODUCTS = 3;
const PUBLIC_SITE_URL = /localhost|127\.0\.0\.1/.test(SITE_URL) ? 'https://soosai-hardwares.vercel.app' : SITE_URL;

// In-memory cache for sitemap XML
let sitemapCache = {
  xml: null,
  generatedAt: 0,
};

// Cache duration: 5 minutes (300,000 ms)
const CACHE_TTL = 5 * 60 * 1000;

/**
 * Escape special XML characters to prevent malformed XML output.
 */
function escapeXml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Format a date to W3C Datetime format (ISO 8601) for <lastmod>.
 */
function formatDate(dateStr) {
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
  } catch {
    return null;
  }
}

/**
 * Build a single <url> entry for the sitemap.
 */
function buildUrlEntry({ loc, lastmod, changefreq, priority, image }) {
  let entry = '  <url>\n';
  entry += `    <loc>${escapeXml(loc)}</loc>\n`;
  if (lastmod) {
    entry += `    <lastmod>${escapeXml(lastmod)}</lastmod>\n`;
  }
  if (changefreq) {
    entry += `    <changefreq>${escapeXml(changefreq)}</changefreq>\n`;
  }
  if (priority !== undefined && priority !== null) {
    entry += `    <priority>${priority}</priority>\n`;
  }
  if (image) {
    entry += `    <image:image>\n      <image:loc>${escapeXml(image.loc)}</image:loc>\n      <image:title>${escapeXml(image.title)}</image:title>\n    </image:image>\n`;
  }
  entry += '  </url>\n';
  return entry;
}

/**
 * Generate the full sitemap XML by querying the database.
 * Uses a single query for products and a single query for categories.
 */
async function generateSitemapXml() {
  const urls = [];

  // Active products, read in pages: Supabase caps a single response at 1000
  // rows by default, so one unpaged query would silently drop products from the
  // sitemap once the catalogue grows past that.
  try {
    const { supabase } = require('../config/db');
    const PAGE = 1000;
    const products = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('products')
        .select('id, slug, name, image, category_id, updated_at')
        .eq('is_active', true)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      products.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }

    const { data: categories, error: catError } = await supabase
      .from('categories')
      .select('id, slug');
    if (catError) throw catError;

    // Static pages take the newest product change as their lastmod: a
    // lastmod that changes on every generation gets ignored by Google.
    const newest = products
      .map((p) => formatDate(p.updated_at))
      .filter(Boolean)
      .sort()
      .pop() || null;
    urls.push(buildUrlEntry({ loc: `${PUBLIC_SITE_URL}/`, lastmod: newest }));
    urls.push(buildUrlEntry({ loc: `${PUBLIC_SITE_URL}/products`, lastmod: newest }));

    // Category pages are indexable only when they hold enough products to be
    // more than a thin page. Keep MIN_CATEGORY_PRODUCTS in sync with
    // frontend/src/seo/copy.js, which defines the same threshold.
    for (const category of categories || []) {
      const inCategory = products.filter((p) => p.category_id === category.id);
      if (!category.slug || inCategory.length < MIN_CATEGORY_PRODUCTS) continue;
      const lastmod = inCategory.map((p) => formatDate(p.updated_at)).filter(Boolean).sort().pop() || null;
      urls.push(buildUrlEntry({ loc: `${PUBLIC_SITE_URL}/category/${encodeURIComponent(category.slug)}`, lastmod }));
    }

    for (const product of products) {
      urls.push(buildUrlEntry({
        loc: `${PUBLIC_SITE_URL}/products/${product.id}`,
        lastmod: formatDate(product.updated_at),
        image: product.image && /^https?:\/\//.test(product.image) ? { loc: product.image, title: product.name } : null,
      }));
    }
  } catch (err) {
    logger.error(`Sitemap: Failed to fetch catalogue: ${err.message}`);
    // Without products the sitemap would shrink to 2 URLs and Google would
    // read that as pages being removed. Fail so the caller serves stale/503.
    throw err;
  }

  // Build the full XML
  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n';
  xml += urls.join('');
  xml += '</urlset>\n';

  return xml;
}

/**
 * GET /api/sitemap
 * Returns the dynamic sitemap as XML with caching.
 */
const getSitemap = async (req, res) => {
  try {
    const now = Date.now();

    // Serve from cache if still fresh
    if (sitemapCache.xml && (now - sitemapCache.generatedAt) < CACHE_TTL) {
      res.set('Content-Type', 'application/xml; charset=utf-8');
      res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
      res.set('X-Sitemap-Cache', 'HIT');
      return res.status(200).send(sitemapCache.xml);
    }

    // Generate fresh sitemap
    const xml = await generateSitemapXml();

    // Update cache
    sitemapCache = {
      xml,
      generatedAt: now,
    };

    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300, s-maxage=300');
    res.set('X-Sitemap-Cache', 'MISS');
    return res.status(200).send(xml);
  } catch (err) {
    logger.error(`Sitemap generation failed: ${err.message}`);

    // If cache exists but is stale, serve it as fallback
    if (sitemapCache.xml) {
      res.set('Content-Type', 'application/xml; charset=utf-8');
      res.set('Cache-Control', 'public, max-age=60');
      res.set('X-Sitemap-Cache', 'STALE');
      return res.status(200).send(sitemapCache.xml);
    }

    // No cached copy to fall back on: answer 503 so crawlers retry later
    // instead of treating a 2-URL sitemap as the real one.
    res.set('Retry-After', '300');
    return res.status(503).send('Sitemap temporarily unavailable');
  }
};

/**
 * Invalidate the sitemap cache.
 * Call this when products or categories change.
 */
const invalidateSitemapCache = () => {
  sitemapCache = { xml: null, generatedAt: 0 };
};

module.exports = {
  getSitemap,
  invalidateSitemapCache,
};
