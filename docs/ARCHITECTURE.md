# Soosai Hardwares – System Design & Load Balancing

## Current architecture

```
Browser ─▶ Vercel CDN ─┬─ static React SPA (Vite build)
                       ├─ /products/:id  ─▶ serverless fn (api/product.js) ─▶ Render API  (SEO HTML, real 404/503)
                       ├─ unknown URLs   ─▶ serverless fn (api/notfound.js)  (real 404)
                       └─ /sitemap.xml   ─▶ Render API /api/sitemap (cached at the edge)
Browser ─▶ Render (Express API, free tier) ─▶ Supabase Postgres (REST, RLS, service_role key)
                                           └▶ Cloudinary (product images, ad images/video)
Orders: WhatsApp deep link (wa.me) · Keep-warm: GitHub Actions pings /api/health
```

Known limits: one Render instance that sleeps when idle (50s+ cold start); per-process state
(product/ad/sitemap caches, in-memory rate limiter); SEO output must not depend on the API being awake
(handled by edge caching + 503/Retry-After instead of thin 200 pages).

## Load balancing – options, in order of fit

1. **Now: none needed.** Render already terminates TLS and proxies to the single instance
   (`app.set('trust proxy', 1)`). Reduce origin load with edge caching: `s-maxage` /
   `stale-while-revalidate` on `GET /products`, `/promotions`, `/sitemap`.
2. **Scale out on Render (paid, 2+ instances):** Render's managed L7 load balancer (round robin).
   Prerequisites: move the rate-limit store to Redis (`rate-limit-redis`), share caches (Upstash Redis)
   or keep short per-instance TTLs. JWT auth is stateless, so no sticky sessions are required.
3. **Cloudflare in front:** CDN + WAF; Cloudflare Load Balancing with health checks on `/api/health`
   for active/standby pools (e.g. Render + Fly.io/Railway).
4. **Self-hosted:** Nginx / HAProxy / Caddy upstream pool (least-conn, passive + active health checks).
5. **Database:** Supabase pooler (Supavisor) first; read replicas only if traffic requires it.
