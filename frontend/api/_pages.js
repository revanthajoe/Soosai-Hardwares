// HTML builders for the server-rendered pages (home, products, category,
// product). Each returns { status, head, cache } where `head` is passed to
// applyHead(). Page copy comes from ../src/seo/copy.js so the raw HTML and the
// React-rendered DOM agree.

import { SITE_URL, absoluteMediaUrl, escapeHtml } from './_seo.js';
import {
  BUSINESS,
  HOME_DESCRIPTION,
  HOME_H1,
  HOME_TITLE,
  PRODUCTS_H1,
  PRODUCTS_TITLE,
  breadcrumbJsonLd as breadcrumbLd,
  businessJsonLd as businessLd,
  categoryCounts,
  categoryDescription,
  categoryH1,
  categoryTitle,
  fullAddress,
  homeIntro,
  isCategoryIndexable,
  productDescription,
  productJsonLd,
  productLabel,
  productTrail,
  websiteJsonLd as websiteLd,
  productsDescription,
  productsIntro,
} from '../src/seo/copy.js';

export const FRESH_CACHE = 'public, s-maxage=300, stale-while-revalidate=86400';
export const STALE_CACHE = 'public, s-maxage=60';

const a = (href, text) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;

const breadcrumbHtml = (trail) =>
  `<nav aria-label="Breadcrumb"><ol>${trail
    .map((item, index) =>
      index === trail.length - 1 || !item.href
        ? `<li aria-current="page">${escapeHtml(item.name)}</li>`
        : `<li>${a(item.href, item.name)}</li>`
    )
    .join('')}</ol></nav>`;

export const breadcrumbJsonLd = (trail) => breadcrumbLd(trail, SITE_URL);

const productLink = (product) => `<li>${a(`/products/${product.id}`, productLabel(product))}</li>`;

const categoryNavHtml = (entries) =>
  entries.length
    ? `<nav aria-label="Product categories"><h2>Shop by category</h2><ul>${entries
        .map(({ category, count }) => `<li>${a(`/category/${category.slug}`, `${category.name} (${count})`)}</li>`)
        .join('')}</ul></nav>`
    : '';

const contactHtml = () =>
  `<section><h2>Visit ${escapeHtml(BUSINESS.name)}</h2><address>${escapeHtml(fullAddress())}<br />Phone: ${escapeHtml(
    BUSINESS.telephoneDisplay
  )}</address></section>`;

export const businessJsonLd = () => businessLd(SITE_URL);

const websiteJsonLd = () => websiteLd(SITE_URL);

export const buildHome = ({ categories, products, stale }) => {
  const entries = categoryCounts(categories, products);
  const featured = [...products].sort((x, y) => Number(y.isFeatured) - Number(x.isFeatured)).slice(0, 8);
  const bodyHtml =
    `<header><h1>${escapeHtml(HOME_H1)}</h1><p>${escapeHtml(homeIntro(categories, products))}</p>` +
    `<p>${a('/products', 'Browse all products')}</p></header>` +
    categoryNavHtml(entries) +
    (featured.length
      ? `<section><h2>Featured products</h2><ul>${featured.map(productLink).join('')}</ul></section>`
      : '') +
    contactHtml();
  return {
    status: 200,
    cache: stale ? STALE_CACHE : FRESH_CACHE,
    head: {
      title: HOME_TITLE,
      description: HOME_DESCRIPTION,
      canonical: `${SITE_URL}/`,
      jsonLd: [businessJsonLd(), websiteJsonLd()],
      bodyHtml,
    },
  };
};

export const buildProducts = ({ categories, products, stale }) => {
  const trail = [{ name: 'Home', href: '/' }, { name: 'Products' }];
  const empty = products.length === 0;
  const groups = categoryCounts(categories, products).map(({ category }) => ({
    category,
    items: products.filter((p) => p.categoryId === category.id),
  }));
  const grouped = new Set(groups.flatMap((g) => g.items.map((p) => p.id)));
  const rest = products.filter((p) => !grouped.has(p.id));

  const bodyHtml =
    breadcrumbHtml(trail) +
    `<h1>${escapeHtml(PRODUCTS_H1)}</h1>` +
    (empty
      ? `<p>No products are listed right now. Please contact ${escapeHtml(BUSINESS.name)} on ${escapeHtml(
          BUSINESS.telephoneDisplay
        )}.</p>`
      : `<p>${escapeHtml(productsIntro(categories, products))}</p>` +
        categoryNavHtml(categoryCounts(categories, products)) +
        groups
          .map(
            ({ category, items }) =>
              `<section><h2>${a(`/category/${category.slug}`, category.name)}</h2><ul>${items
                .map(productLink)
                .join('')}</ul></section>`
          )
          .join('') +
        (rest.length ? `<section><h2>Other products</h2><ul>${rest.map(productLink).join('')}</ul></section>` : ''));

  return {
    status: 200,
    cache: stale ? STALE_CACHE : FRESH_CACHE,
    head: {
      title: PRODUCTS_TITLE,
      description: productsDescription(categories, products),
      canonical: `${SITE_URL}/products`,
      // A genuinely empty catalogue is a valid page but not worth indexing.
      robots: empty ? 'noindex, follow' : undefined,
      jsonLd: breadcrumbLd(trail, SITE_URL),
      bodyHtml,
    },
  };
};

export const buildCategory = ({ slug, categories, products, stale }) => {
  const category = categories.find((c) => c.slug === slug);
  if (!category) return null; // caller answers a real 404

  const items = products.filter((p) => p.categoryId === category.id);
  const trail = [{ name: 'Home', href: '/' }, { name: 'Products', href: '/products' }, { name: category.name }];
  const indexable = isCategoryIndexable(items.length);
  const others = categoryCounts(categories, products).filter((entry) => entry.category.id !== category.id);

  const bodyHtml =
    breadcrumbHtml(trail) +
    `<h1>${escapeHtml(categoryH1(category))}</h1>` +
    (items.length
      ? `<p>${escapeHtml(categoryDescription(category, items))}</p><ul>${items.map(productLink).join('')}</ul>`
      : `<p>No ${escapeHtml(category.name.toLowerCase())} products are listed right now.</p>`) +
    (others.length ? categoryNavHtml(others).replace('Shop by category', 'Other categories') : '');

  return {
    status: 200,
    cache: stale ? STALE_CACHE : FRESH_CACHE,
    head: {
      title: categoryTitle(category),
      description: categoryDescription(category, items),
      canonical: `${SITE_URL}/category/${category.slug}`,
      // Thin categories stay reachable for visitors but out of the index until
      // they hold enough products (they are also omitted from the sitemap).
      robots: indexable ? undefined : 'noindex, follow',
      jsonLd: breadcrumbLd(trail, SITE_URL),
      bodyHtml,
    },
  };
};

export const buildProduct = ({ product, related = [] }) => {
  const canonical = `${SITE_URL}/products/${product.id}`;
  const image = absoluteMediaUrl(product.image);
  const category = product.category && product.category.slug ? product.category : null;
  const trail = productTrail(product);
  const description = productDescription(product);

  const bodyHtml =
    breadcrumbHtml(trail) +
    `<h1>${escapeHtml(product.name)}</h1>` +
    (product.image
      ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(productLabel(product))}" width="600" height="600" />`
      : '') +
    (product.brand ? `<p>Brand: ${escapeHtml(product.brand)}</p>` : '') +
    (category ? `<p>Category: ${a(`/category/${category.slug}`, category.name)}</p>` : '') +
    `<p>${escapeHtml(product.description || description)}</p>` +
    (related.length
      ? `<section><h2>More ${escapeHtml(category ? category.name : 'products')}</h2><ul>${related
          .map(productLink)
          .join('')}</ul></section>`
      : '') +
    `<p>${a('/products', `Browse all products at ${BUSINESS.name}`)}</p>`;

  return {
    status: 200,
    cache: FRESH_CACHE,
    head: {
      title: `${product.name} | ${BUSINESS.name}`,
      description,
      canonical,
      image,
      jsonLd: [productJsonLd(product, SITE_URL, product.image ? image : null), breadcrumbLd(trail, SITE_URL)],
      bodyHtml,
    },
  };
};

// Pages that do not exist: a real 404, no canonical (never the homepage), and
// a body that says so instead of the homepage's hidden heading.
export const buildNotFound = (title = 'Page not found') => ({
  status: 404,
  cache: 'public, s-maxage=300, stale-while-revalidate=3600',
  head: {
    title: `${title} | ${BUSINESS.name}`,
    description: 'The page you requested does not exist.',
    canonical: null,
    robots: 'noindex, follow',
    bodyHtml:
      `<h1>${escapeHtml(title)}</h1><p>The page you requested does not exist.</p>` +
      `<p>${a('/', `Go to the ${BUSINESS.name} home page`)} or ${a('/products', 'browse all products')}.</p>`,
  },
});
