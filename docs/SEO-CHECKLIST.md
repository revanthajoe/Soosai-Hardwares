# SEO and Google indexing checklist

Site: https://soosai-hardwares.vercel.app (Vercel SPA + serverless functions in `frontend/api`), API on Render.

## How indexing is wired

| URL | Served by | Status | Indexable |
| --- | --- | --- | --- |
| `/`, `/products` (also with trailing slash) | static `index.html` and `catalog.html` | 200 | yes, canonical = itself |
| `/products?category=1`, `?q=..`, `?page=2` | same shell; `useSeo` adds `noindex, follow` and canonical `/products` | 200 | no |
| `/products/:id` (existing) | `api/product.js`: product title, description, canonical, og/twitter, Product JSON-LD, crawlable `<h1>` | 200 | yes |
| `/products/:id` (missing, non-numeric, > 10 digits) | `api/product.js` | 404 + `noindex` | no |
| `/products/:id` while backend asleep/down/5xx/timeout | `api/product.js` serves the app shell so the browser can retry | 503 + `Retry-After` + `no-store` | retried later |
| `/admin`, `/admin/*` | shell + `X-Robots-Tag: noindex, nofollow` header + client `noindex` | 200 | no |
| any other URL | `api/notfound.js` | 404 + `noindex` | no |
| `/sitemap.xml` | proxy to Render `/api/sitemap` | 200, or 503 + Retry-After when the DB is down and no cached copy | n/a |

Rewrite order in `frontend/vercel.json` matters: static files and functions win first, then `/sitemap.xml`, `/products/:id`, `/`, `/products`, `/admin/:path*`, and last the `/(.*)` catch-all to `api/notfound`.

### Design choices

- Shell source: `api/_seo.js loadShell()` reads `dist/index.html`, bundled into each function via `vercel.json` `functions["api/*.js"].includeFiles`. Only if that file is missing does it fetch `SITE_URL/index.html` (2.5 s timeout). Reading from disk removes a network hop and a self-call failure mode.
- Time budget (Vercel Hobby = 10 s): backend call 6 s max + shell fallback 2.5 s max = about 8.5 s worst case. Render cold starts (30 s+) therefore answer 503 + `Retry-After` rather than a function timeout (which Google could read as a soft error). Warm the backend (uptime ping) to keep crawls on the 200 path.
- Admin: keep `Disallow: /admin` in `robots.txt` AND the `X-Robots-Tag`/meta noindex. Disallow stops Google from crawling (so it never sees noindex), which is fine because admin URLs are not linked publicly; the noindex header only matters if an admin URL gets externally linked and indexed URL-only, in which case remove the Disallow temporarily so Google can see the header. Recommendation: keep Disallow.
- Category pages are not in the sitemap and `/products?...` is noindex, canonical `/products`.
- Sitemap: single file (well under the 50,000 URL limit), absolute URLs only, `lastmod` from `updated_at` (static pages use the newest product date, never "now"), `image:image` only for absolute image URLs. Note: Supabase/PostgREST returns at most 1000 rows per query by default; paginate the sitemap query if the catalogue ever exceeds that.

## Deploy-time environment variables (Vercel project)

- `API_BASE_URL` (optional) default `https://soosai-hardwares.onrender.com/api`. Env vars on Vercel override these defaults silently, so confirm none is set to a stale value.
- `SITE_URL` (optional) default `https://soosai-hardwares.vercel.app`. Must match the canonical host exactly.
- Backend (Render): `SITE_URL` or `CLIENT_URL` must be the public site URL (localhost values are ignored by the sitemap).

Everything above is local until pushed to `main` (push = release). Nothing in Search Console can verify it before that.

## Local verification

```
cd frontend
npm test            # node --test api/__tests__/*.test.js (routing, head/escaping, 404/503, sitemap)
npm run build && npx eslint .
```

## Item 8 - Search Console live tests (user, after deploy)

Prerequisite: changes pushed to `main` and the Vercel deployment is Ready. Wake Render first (`curl -s https://soosai-hardwares.onrender.com/api/health` or open the site) so product pages answer 200 instead of 503.

Search Console > URL Inspection > paste URL > "Test live URL" > check "View tested page" (HTML, screenshot). Order and expectations:

| # | URL | Expected live-test result | curl check |
| --- | --- | --- | --- |
| 1 | `/` | URL is available to Google; canonical `/`; indexable | `curl -sI https://soosai-hardwares.vercel.app/` -> `200` |
| 2 | `/products` | available; canonical `/products` | `curl -sI .../products` -> `200` |
| 3-5 | three real product URLs (copy ids from the sitemap) | available; user-declared canonical = the same URL; HTML shows product title and `<h1>`; Product structured data detected | `curl -sI .../products/<id>` -> `200` |
| 6 | non-existent product, e.g. `/products/99999999` | "Not found (404)" / not indexable | `curl -sI .../products/99999999` -> `404` |
| 7 | junk URL, e.g. `/abc-xyz` | "Not found (404)" | `curl -sI .../abc-xyz` -> `404` |
| 8 | `/sitemap.xml` | Sitemaps report: Success, N URLs discovered (about 2 + number of active products) | `curl -sI .../sitemap.xml` -> `200`, `content-type: application/xml` |
| 9 | `/admin/dashboard` (optional) | blocked by robots.txt | `curl -sI .../admin/dashboard` -> `200` with `x-robots-tag: noindex, nofollow` |

Extra curl checks:

```
curl -s https://soosai-hardwares.vercel.app/products/<id> | grep -E "<title>|rel=\"canonical\"|application/ld\+json"
curl -sI https://soosai-hardwares.vercel.app/robots.txt          # 200
curl -s  https://soosai-hardwares.vercel.app/robots.txt          # Disallow: /admin + Sitemap line
curl -sI https://soosai-hardwares.vercel.app/products/abc        # 404
```

A 503 on a product URL means the backend was asleep: wake it and re-test. Do not request indexing for the 404/junk URLs. For the 200 URLs you may click "Request indexing" (a few per day).

## Item 9 - Resubmit sitemap and validate the Soft 404 fix (user)

1. Search Console > Sitemaps. If `sitemap.xml` is listed, open it and note the status; then re-enter `sitemap.xml` under "Add a new sitemap" and Submit (resubmitting makes Google refetch it).
2. Confirm "Status: Success" and "Discovered URLs" matches the sitemap size. If status is "Couldn't fetch", curl `/sitemap.xml`; a 503 means the backend DB/Render was asleep, retry after waking it.
3. Search Console > Indexing > Pages > "Soft 404" > open the listed URL, run "Test live URL". It should now be 404 (or a real product page with content). Then click "Validate fix".
4. Optionally also open "Discovered - currently not indexed" and note the count; do not validate it (no such validation exists), it clears as Google crawls.

Expectations:

- Soft 404 validation: starts as "Started"; Google rechecks the listed URLs over about 1-2 weeks and ends "Passed" or "Failed" (failure lists the URLs still wrong).
- "Discovered - currently not indexed" (115 URLs): these shrink gradually over 2-8 weeks as Google crawls the now-distinct product pages. The count may fluctuate. Low-traffic small sites are crawled slowly; this is normal.
- Removed junk/category URLs move to "Not found (404)" / "Alternate page with proper canonical"; that is expected, not an error.
- Check back weekly. If after 4 weeks many product URLs remain undiscovered, check for 503s in Vercel function logs (backend cold starts) and consider an uptime ping to keep Render awake.
