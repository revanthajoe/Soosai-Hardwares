# SEO checklist – Soosai Hardwares

## How pages are served (after this change)

| URL | Served by | Status | Canonical | Index |
|---|---|---|---|---|
| `/` | `api/page.js` (type=home) | 200 | `/` | yes, with store details during catalogue outages |
| `/products` | `api/page.js` (type=products) | 200 | `/products` | yes (noindex only if the catalogue is empty) |
| `/category/:slug` | `api/page.js` (type=category) | 200 | `/category/:slug` | yes if the category has 3+ products, otherwise `noindex, follow` |
| `/products/:id` | `api/product.js` | 200 | `/products/:id` | yes |
| missing product / unknown category / unknown URL | `api/product.js`, `api/page.js`, `api/notfound.js` | **404** | none | `noindex, follow` |
| backend asleep, nothing cached | catalogue, category and product functions | **503** + `Retry-After` | – | retried later |
| `/admin/*` | static `app.html` | 200 | – | `X-Robots-Tag: noindex, nofollow` + `Disallow: /admin` |
| `/products/` (trailing slash) | redirected to `/products` (`trailingSlash: false`) | 308 | – | – |

Every page's raw HTML contains its H1, intro text, links to products/categories and JSON-LD. React then takes over the page.
`/index.html` is deliberately not a page: the build renames it to `app.html` so `/` is rendered by the homepage function.

## One setting for the site URL

All canonicals, Open Graph tags, `robots.txt`, the sitemap and structured data read one value.
Set the same value in all three places for a custom domain (do not change the live domain until you intend to):

| Where | Variable |
|---|---|
| Vercel (build + functions) | `SITE_URL` (and optionally `VITE_SITE_URL`) |
| Render (sitemap) | `SITE_URL` |

Defaults to `https://soosai-hardwares.vercel.app` when unset. `API_BASE_URL` (Vercel) overrides the backend URL used by the functions.

## Before you deploy

1. Review the diff, commit, push, and wait for the Vercel deployment to be **Ready** and Render to be **Live**.
2. Vercel dashboard: confirm `SITE_URL` / `API_BASE_URL` are unset or correct (a stale value silently overrides the defaults).
3. Wake Render first: open `https://soosai-hardwares.onrender.com/api/health`.

## Verify the deployed site (read-only)

```bash
S=https://soosai-hardwares.vercel.app
for p in / /products /products/ /category/paints /category/cement /category/nope /products/119 /products/99999 /junk /admin/login; do
  echo "== $p"; curl -s -o /tmp/b.html -D - "$S$p" | grep -i -E "^HTTP|^location|^x-robots|^content-type"
  grep -o -E '<title>[^<]*|rel="canonical" href="[^"]*"|name="robots" content="[^"]*"|<h1[^>]*>[^<]*' /tmp/b.html
done
curl -s "$S/robots.txt"
curl -s "$S/sitemap.xml" | grep -c "<loc>"       # expect 108 products + 2 pages + indexable categories
```

Expected: `/` 200, `/products` 200 with canonical `/products` and `<h1>Hardware Products`, `/products/` 308 → `/products`,
`/category/paints` 200, `/category/cement` 200 with `noindex` (fewer than 3 products), `/category/nope` 404, `/products/119` 200,
`/products/99999` 404, `/junk` 404, `/admin/login` 200 with `X-Robots-Tag: noindex, nofollow`. 404 pages have no canonical tag.
Also check `curl -s $S/products | grep -c 'href="/products/'` is about 108: Googlebot receives the product links without running JavaScript.

If `/` or `/products` returns the old homepage-style HTML (canonical `/`, hidden H1 "Hardware Made Easy"), the new functions are not live yet.
If a function returns 500, open the Vercel function logs: the usual cause is the `../src/seo/copy.js` import not being bundled.

## Google Search Console (you do this; it cannot be automated)

1. URL Inspection → `https://soosai-hardwares.vercel.app/` → **Test live URL** → View tested page → HTML: confirm the title, canonical and H1.
2. Inspect `/products` → Test live URL. Expect "URL is available to Google", user canonical `/products`, and the rendered HTML listing products. Then **Request indexing**.
3. Inspect one product (e.g. `/products/119`) and one category (e.g. `/category/paints`) the same way.
4. Sitemaps → resubmit `sitemap.xml`. Status should be "Success" with the discovered URL count (about 110+).
5. Pages → **Soft 404** → **Validate fix**. Validation takes days to weeks.
6. Do not request indexing before the deploy is live. Monitor Pages → Soft 404 and "Discovered – currently not indexed" weekly.

Indexing is not instant and is not guaranteed; the changes make the pages eligible, they do not set a ranking.

## Business details

- PIN code is **627003** everywhere (confirmed by the owner). Make sure Google Business Profile shows the same address and PIN.
- Structured data publishes only what exists: name, address, telephone, URL, image. No geo, hours, ratings, price range or social profiles.
  Add them to `src/seo/copy.js` only when the owner confirms the real values.

## Known limits

- The function renders at most 10 API pages (2,000 products). Beyond that, raise the cap in `api/_seo.js`.
- Cold start: the first uncached request after Render sleeps can take 50 seconds. The first catalogue API calls time out at 6 seconds. The homepage can still show the store details and link to the catalogue. Catalogue, category and product pages return 503 when the data they need is unavailable. A last-good catalogue in a warm function and Vercel's edge cache can continue to serve catalogue pages.
