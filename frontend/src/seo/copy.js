// Page copy shared by the Vercel serverless HTML (frontend/api) and the React
// pages, so the raw HTML Googlebot fetches and the DOM React renders say the
// same thing. Pure functions only: no React, no env access, no network.
//
// Everything here is derived from real catalogue data (categories, product
// counts, brands). Nothing is invented: no prices, ratings, hours or stock.

export const BUSINESS = {
  name: 'Soosai Hardwares',
  telephone: '+91-98421-23380',
  telephoneDisplay: '+91 98421 23380',
  streetAddress: '15, Bypass Rd, opposite KR Fuels, Gomathy Nagar, Manimoortheeswaram',
  locality: 'Tirunelveli',
  region: 'Tamil Nadu',
  postalCode: '627003', // confirmed by the owner
  country: 'IN',
};

export const fullAddress = () =>
  `${BUSINESS.streetAddress}, ${BUSINESS.locality}, ${BUSINESS.region} ${BUSINESS.postalCode}`;

// A category page needs at least this many products to be worth indexing;
// smaller ones are thin pages. Keep in sync with the backend sitemap
// (backend/controllers/sitemapController.js MIN_CATEGORY_PRODUCTS).
export const MIN_CATEGORY_PRODUCTS = 3;

export const HOME_TITLE = 'Soosai Hardwares – Hardware & Building Materials in Tirunelveli';
export const HOME_H1 = 'Soosai Hardwares – Hardware, Paints & Building Materials';
export const HOME_DESCRIPTION =
  'Explore hardware products, paints, primers, wall putty, cement and building materials at Soosai Hardwares in Tirunelveli. Contact us for product enquiries.';

export const PRODUCTS_TITLE = 'Hardware, Paints & Building Materials – Product Catalogue | Soosai Hardwares';
export const PRODUCTS_H1 = 'Hardware Products';

const toList = (items) => {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
};

// Most common non-empty brands, most frequent first.
export const topBrands = (products, limit = 3) => {
  const counts = new Map();
  for (const product of products || []) {
    const brand = (product.brand || '').trim();
    if (brand) counts.set(brand, (counts.get(brand) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([brand]) => brand);
};

// { category, count }[] for categories that have at least one product,
// largest first.
export const categoryCounts = (categories, products) => {
  const counts = new Map();
  for (const product of products || []) {
    counts.set(product.categoryId, (counts.get(product.categoryId) || 0) + 1);
  }
  return (categories || [])
    .map((category) => ({ category, count: counts.get(category.id) || 0 }))
    .filter((entry) => entry.count > 0 && entry.category.slug)
    .sort((a, b) => b.count - a.count || a.category.name.localeCompare(b.category.name));
};

export const homeIntro = (categories, products) => {
  const entries = categoryCounts(categories, products);
  const names = entries.map((entry) => entry.category.name.toLowerCase());
  const brands = topBrands(products);
  const stock = names.length ? ` stocks ${toList(names)} products` : ' stocks hardware and building materials';
  const brandText = brands.length ? ` from brands including ${toList(brands)}` : '';
  return (
    `${BUSINESS.name}, on Bypass Road in Manimoortheeswaram, ${BUSINESS.locality},${stock}${brandText}. ` +
    'Browse the catalogue and contact the shop on WhatsApp to enquire about a product.'
  );
};

export const productsIntro = (categories, products) => {
  const entries = categoryCounts(categories, products);
  const total = (products || []).length;
  const names = entries.map((entry) => entry.category.name.toLowerCase());
  const brands = topBrands(products);
  const brandText = brands.length ? `, from brands including ${toList(brands)}` : '';
  const catText = names.length ? ` across ${toList(names)}` : '';
  return `Browse ${total} products at ${BUSINESS.name} in ${BUSINESS.locality}${catText}${brandText}. Open a product for details and order or enquire on WhatsApp.`;
};

export const productsDescription = (categories, products) => {
  // Alphabetical, not by count: the React page only knows category names, so
  // this keeps the meta description identical to the server-rendered one.
  const names = categoryCounts(categories, products)
    .map((entry) => entry.category.name.toLowerCase())
    .sort((x, y) => x.localeCompare(y));
  const catText = names.length ? ` including ${toList(names)}` : '';
  return `Product catalogue of ${BUSINESS.name}, Tirunelveli${catText}. Browse products and enquire or order on WhatsApp.`;
};

export const isCategoryIndexable = (count) => count >= MIN_CATEGORY_PRODUCTS;

export const categoryTitle = (category) => `${category.name} – ${BUSINESS.name}, Tirunelveli`;
export const categoryH1 = (category) => `${category.name} at ${BUSINESS.name}`;

export const categoryDescription = (category, products) => {
  const brands = topBrands(products);
  const brandText = brands.length ? `, including ${toList(brands)}` : '';
  const count = (products || []).length;
  return `Browse ${count} ${category.name.toLowerCase()} product${count === 1 ? '' : 's'} at ${BUSINESS.name} in ${BUSINESS.locality}${brandText}. Contact us on WhatsApp for enquiries.`;
};

export const productLabel = (product) =>
  product.brand && !product.name.toLowerCase().includes(product.brand.toLowerCase())
    ? `${product.name} – ${product.brand}`
    : product.name;

// ---- structured data (shared so server HTML and React emit identical JSON-LD) ----

export const businessJsonLd = (siteUrl) => ({
  '@context': 'https://schema.org',
  '@type': 'HardwareStore',
  '@id': `${siteUrl}/#store`,
  name: BUSINESS.name,
  url: `${siteUrl}/`,
  image: `${siteUrl}/cover.png`,
  telephone: BUSINESS.telephone,
  address: {
    '@type': 'PostalAddress',
    streetAddress: BUSINESS.streetAddress,
    addressLocality: BUSINESS.locality,
    addressRegion: BUSINESS.region,
    postalCode: BUSINESS.postalCode,
    addressCountry: BUSINESS.country,
  },
  areaServed: `${BUSINESS.locality}, ${BUSINESS.region}`,
});

export const websiteJsonLd = (siteUrl) => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: BUSINESS.name,
  url: `${siteUrl}/`,
});

export const breadcrumbJsonLd = (trail, siteUrl) => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: trail.map((item, index) => ({
    '@type': 'ListItem',
    position: index + 1,
    name: item.name,
    // The last item is the current page; schema.org allows omitting its URL.
    ...(item.href ? { item: `${siteUrl}${item.href}` } : {}),
  })),
});

// Product markup only from real catalogue fields. No offers, price, rating or
// availability: none are stored, so none are published.
export const productJsonLd = (product, siteUrl, imageUrl) => ({
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: product.name,
  description: product.description || undefined,
  image: product.image && imageUrl ? [imageUrl] : undefined,
  sku: String(product.id),
  brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
  category: product.category?.name || undefined,
  url: `${siteUrl}/products/${product.id}`,
});

export const productTrail = (product) => [
  { name: 'Home', href: '/' },
  { name: 'Products', href: '/products' },
  ...(product.category && product.category.slug
    ? [{ name: product.category.name, href: `/category/${product.category.slug}` }]
    : []),
  { name: product.name },
];

export const productDescription = (product) =>
  product.description
    ? `${product.name} — ${product.description.substring(0, 140)}. View details and order via WhatsApp at ${BUSINESS.name}.`
    : `${product.name} from ${BUSINESS.name}. View product details and contact us on WhatsApp for availability and ordering.`;
