/**
 * Rate Limiting Middleware
 * Protects API endpoints from abuse
 */

const rateLimit = require('express-rate-limit');

// Counters live in this process's memory by default, which is correct for a
// single Render instance. With several instances each one would keep its own
// counts (the effective limit multiplies). If REDIS_URL is set AND the
// optional packages `ioredis` + `rate-limit-redis` are installed, share the
// counters through Redis instead. Neither package is a hard dependency.
let redisClient = null;
let RedisStore = null;
if (process.env.REDIS_URL) {
  try {
    const IORedis = require('ioredis');
    ({ RedisStore } = require('rate-limit-redis'));
    redisClient = new IORedis(process.env.REDIS_URL, { lazyConnect: false, maxRetriesPerRequest: 2 });
    redisClient.on('error', () => {}); // keep running on the in-flight request path; limiter fails open
  } catch {
    console.warn('REDIS_URL is set but ioredis/rate-limit-redis are not installed; using in-memory rate limiting.');
    redisClient = null;
    RedisStore = null;
  }
}

// Every limiter answers with the same JSON shape the rest of the API uses, so
// the frontend can show the message and honour retryAfter instead of choking on
// a plain-text body. Limits, keys and stores are unchanged.
const limitHandler = (message, windowMs) => (req, res) => {
  const resetTime = req.rateLimit && req.rateLimit.resetTime;
  const seconds = resetTime instanceof Date
    ? Math.ceil((resetTime.getTime() - Date.now()) / 1000)
    : Math.ceil(windowMs / 1000);
  const retryAfter = Math.max(1, seconds);
  res.set('Retry-After', String(retryAfter));
  res.status(429).json({ success: false, message, retryAfter, statusCode: 429 });
};

const storeFor = (prefix) =>
  redisClient && RedisStore
    ? { store: new RedisStore({ prefix: `rl:${prefix}:`, sendCommand: (...args) => redisClient.call(...args) }) }
    : {};

// General API rate limiter
const API_WINDOW_MS = parseInt(process.env.RATE_LIMIT_WINDOW_MS || 900000); // 15 minutes
const apiLimiter = rateLimit({
  windowMs: API_WINDOW_MS,
  // A single storefront page load fires roughly six requests, so the old
  // ceiling of 100 throttled an ordinary shopper after ~16 page views.
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || 300),
  handler: limitHandler('Too many requests from this IP, please try again later.', API_WINDOW_MS),
  standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
  legacyHeaders: false, // Disable `X-RateLimit-*` headers
  skip: (req) => {
    // Skip health checks. This limiter is mounted at '/api/', so req.path is
    // already stripped of that prefix — compare against '/health', not
    // '/api/health', or the skip never matches and uptime pings burn quota.
    return req.path === '/health';
  },
  ...storeFor('api'),
  // No custom keyGenerator: the library default keys on req.ip (with IPv6
  // subnet handling). The previous `ipKeyGenerator(req)` passed the whole
  // request object where an IP string is expected, so every request got a
  // unique key and nothing was ever rate limited.
});

// Stricter rate limiter for authentication endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // limit each IP to 5 login attempts per windowMs
  handler: limitHandler('Too many login attempts, please try again after 15 minutes.', 15 * 60 * 1000),
  skipSuccessfulRequests: true, // Don't count successful requests
  skipFailedRequests: false, // Count failed requests
  ...storeFor('auth'),
});

// Very strict rate limiter for password reset
const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // limit each IP to 3 requests per hour
  handler: limitHandler('Too many password reset requests, please try again later.', 60 * 60 * 1000),
  ...storeFor('reset'),
});

// Review submission is public (no auth), so it needs its own throttle to
// stop automated spam from filling the reviews table.
const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // limit each IP to 10 review submissions per hour
  handler: limitHandler('Too many reviews submitted, please try again later.', 60 * 60 * 1000),
  ...storeFor('review'),
});

// File upload rate limiter
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 50, // limit each IP to 50 uploads per hour
  handler: limitHandler('Too many file uploads, please try again later.', 60 * 60 * 1000),
  ...storeFor('upload'),
});

// Visit/order counters are public, unauthenticated writes. A real browser
// sends one visit per session, so a small per-IP budget stops counter
// inflation without affecting normal use.
const analyticsLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minutes
  max: 30, // 30 analytics events per IP per window
  handler: limitHandler('Too many analytics events, please try again later.', 10 * 60 * 1000),
  ...storeFor('analytics'),
});

module.exports = {
  apiLimiter,
  authLimiter,
  resetLimiter,
  reviewLimiter,
  uploadLimiter,
  analyticsLimiter,
};
