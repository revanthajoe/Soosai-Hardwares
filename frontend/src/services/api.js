import { auth } from './auth.js';

const API_BASE_URL =
  import.meta.env?.VITE_API_BASE_URL || 'https://soosai-hardwares.onrender.com/api';

const cache = new Map();

// Drop every cached catalogue read. Product and category mutations change what
// the storefront should show, so leaving the 60s GET caches in place would let
// an admin save a change and then keep seeing the old data.
const invalidateCatalog = () => {
  for (const key of cache.keys()) {
    if (key.startsWith('/products') || key.startsWith('/categories')) {
      cache.delete(key);
    }
  }
};

const parseJSON = async (response) => {
  try {
    return await response.json();
  } catch {
    return null;
  }
};

// The API is on a free Render instance that sleeps after ~15 min idle and takes
// 50s+ to wake. A bare fetch has no timeout, so a cold start left every screen
// stuck on "Loading..." forever with no feedback.
const DEFAULT_TIMEOUT_MS = 20000;
const COLD_START_TIMEOUT_MS = 45000;

// Retry policy (GET only - see performRequest()).
const MAX_ATTEMPTS = 3; // first try + 2 retries; never loops further
const RETRY_BUDGET_MS = 60000; // no new attempt may start after this much elapsed time
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 8000;
const MIN_RETRY_AFTER_MS = 1000;
const MAX_RETRY_AFTER_MS = 15000;
const MAX_429_RETRY_AFTER_MS = 10000; // a longer rate-limit wait is surfaced, not slept
const RETRIABLE_STATUS = new Set([502, 503, 504]);

const COLD_START_MESSAGE =
  'The server is waking up (free hosting sleeps when idle). Please try again in a moment.';

// Swappable in tests so backoff can be asserted without real waiting.
export const retryRuntime = {
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: Math.random,
  now: () => Date.now(),
};

// Progress events for the UI ("Server is waking up... retrying (2/3)").
const retryListeners = new Set();
const emitRetry = (event) => {
  retryListeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // a broken listener must never break a request
    }
  });
};

export const subscribeRetry = (listener) => {
  retryListeners.add(listener);
  return () => retryListeners.delete(listener);
};

const fetchWithTimeout = async (url, options, timeoutMs) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

// A timed-out or network-level failure is worth another try on a sleeping
// server; anything that actually reached the API with a real answer is not.
const isRetriableError = (error) =>
  error?.name === 'AbortError' || error instanceof TypeError;

const coldStartError = () => {
  const error = new Error(COLD_START_MESSAGE);
  error.isColdStart = true;
  return error;
};

// Retry-After is either delta-seconds or an HTTP date. Returns ms or null.
export const parseRetryAfter = (value, now = Date.now()) => {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const date = Date.parse(text);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
};

// Exponential backoff with +/-20% jitter, hard-capped; a server-provided
// Retry-After wins but is clamped so one bad header cannot stall the UI.
export const computeBackoff = (attempt, retryAfterMs, random = Math.random) => {
  if (retryAfterMs !== null && retryAfterMs !== undefined) {
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, retryAfterMs));
  }
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** (attempt - 1));
  const jitter = 1 + (random() * 0.4 - 0.2);
  return Math.min(MAX_BACKOFF_MS, Math.round(base * jitter));
};

const buildHttpError = (response, payload, retryAfterMs) => {
  const status = response.status;
  const error = new Error(payload?.message || `Request failed with status ${status}`);
  error.status = status;
  error.details = payload?.errors || [];

  if (RETRIABLE_STATUS.has(status)) {
    // Render's proxy answers 502/503/504 while the instance wakes up.
    if (!payload?.message) error.message = COLD_START_MESSAGE;
    error.isColdStart = true;
  }
  if (status === 429) {
    const seconds = payload?.retryAfter ?? (retryAfterMs !== null ? Math.ceil(retryAfterMs / 1000) : null);
    if (seconds) error.retryAfter = seconds;
    if (!payload?.message) {
      error.message = seconds
        ? `Too many requests. Please try again in ${seconds} seconds.`
        : 'Too many requests. Please try again shortly.';
    }
  }
  return error;
};

// One attempt. Returns { response, payload } or throws a network/timeout error.
const attemptRequest = async (url, fetchOptions, attempt) => {
  const timeout = attempt === 1 ? DEFAULT_TIMEOUT_MS : COLD_START_TIMEOUT_MS;
  const response = await fetchWithTimeout(url, fetchOptions, timeout);
  const payload = await parseJSON(response);
  return { response, payload };
};

// GET requests share one in-flight promise per URL, so two components (or React
// StrictMode's double effect) asking for the same thing cannot double the load
// or double the retries.
const inflight = new Map();

const performRequest = async (path, options, method, token) => {
  const headers = {
    ...(options.headers || {}),
  };

  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const url = `${API_BASE_URL}${path}`;
  const fetchOptions = { ...options, headers };
  // Only idempotent reads may be retried - replaying a POST/PUT/PATCH/DELETE
  // that may already have been applied server-side would risk duplicate writes.
  const canRetry = method === 'GET';
  const maxAttempts = canRetry ? MAX_ATTEMPTS : 1;
  const startedAt = retryRuntime.now();
  let retried = false;

  try {
    for (let attempt = 1; ; attempt += 1) {
      let result;
      try {
        result = await attemptRequest(url, fetchOptions, attempt);
      } catch (error) {
        if (!isRetriableError(error)) throw error;
        if (!canRetry || attempt >= maxAttempts) throw coldStartError();

        const delay = computeBackoff(attempt, null, retryRuntime.random);
        if (retryRuntime.now() - startedAt + delay > RETRY_BUDGET_MS) throw coldStartError();
        retried = true;
        emitRetry({ type: 'retry', path, attempt: attempt + 1, maxAttempts, delayMs: delay });
        await retryRuntime.sleep(delay);
        continue;
      }

      const { response, payload } = result;
      if (response.ok) return payload;

      const status = response.status;
      const retryAfterMs = parseRetryAfter(response.headers?.get?.('Retry-After'), retryRuntime.now());

      const retriable =
        canRetry &&
        attempt < maxAttempts &&
        (RETRIABLE_STATUS.has(status) ||
          (status === 429 && attempt === 1 && retryAfterMs !== null && retryAfterMs <= MAX_429_RETRY_AFTER_MS));

      if (retriable) {
        const delay = computeBackoff(attempt, retryAfterMs, retryRuntime.random);
        if (retryRuntime.now() - startedAt + delay <= RETRY_BUDGET_MS) {
          retried = true;
          emitRetry({ type: 'retry', path, attempt: attempt + 1, maxAttempts, delayMs: delay });
          await retryRuntime.sleep(delay);
          continue;
        }
      }

      if (status === 401 && path !== '/auth/login') {
        auth.clearSession();
        if (typeof window !== 'undefined' && window.location.pathname !== '/admin/login') {
          window.location.href = '/admin/login';
        }
      }

      throw buildHttpError(response, payload, retryAfterMs);
    }
  } finally {
    if (retried) emitRetry({ type: 'settled', path });
  }
};

const request = (path, options = {}) => {
  const method = (options.method || 'GET').toUpperCase();
  const token = auth.getToken();

  if (method !== 'GET') {
    return performRequest(path, options, method, token);
  }

  const key = `${token}|${path}`;
  if (inflight.has(key)) return inflight.get(key);

  const promise = performRequest(path, options, method, token).finally(() => {
    inflight.delete(key);
  });
  inflight.set(key, promise);
  return promise;
};

export const api = {
  onRetry: subscribeRetry,

  health: () => request('/health'),

  verifySession: () => request('/auth/verify'),

  login: (body) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getCategories: async () => {
    if (cache.has('/categories')) return cache.get('/categories');
    const res = await request('/categories');
    cache.set('/categories', res);
    setTimeout(() => cache.delete('/categories'), 60000); // 1 minute cache
    return res;
  },
  createCategory: (body) =>
    request('/categories', {
      method: 'POST',
      body: JSON.stringify(body),
    }).finally(invalidateCatalog),
  deleteCategory: (id) =>
    request(`/categories/${id}`, {
      method: 'DELETE',
    }).finally(invalidateCatalog),

  getProducts: async (query = '') => {
    const cacheKey = `/products${query}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);
    const res = await request(cacheKey);
    cache.set(cacheKey, res);
    setTimeout(() => cache.delete(cacheKey), 60000); // 1 minute cache
    return res;
  },
  getBrands: async () => {
    if (cache.has('/products/brands')) return cache.get('/products/brands');
    const res = await request('/products/brands');
    cache.set('/products/brands', res);
    setTimeout(() => cache.delete('/products/brands'), 60000); // 1 minute cache
    return res;
  },
  getProductById: (id) => request(`/products/${id}`),
  createProduct: (formData) =>
    request('/products', {
      method: 'POST',
      body: formData,
    }).finally(invalidateCatalog),
  updateProduct: (id, formData) =>
    request(`/products/${id}`, {
      method: 'PUT',
      body: formData,
    }).finally(invalidateCatalog),
  deleteProduct: (id) =>
    request(`/products/${id}`, {
      method: 'DELETE',
    }).finally(invalidateCatalog),

  getReviews: (productId) => request(`/reviews/${productId}`),
  createReview: (productId, body) =>
    request(`/reviews/${productId}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteReview: (id) =>
    request(`/reviews/${id}`, {
      method: 'DELETE',
    }),

  getAnalytics: () => request('/analytics'),
  incrementVisit: () => request('/analytics/visit', { method: 'POST' }),
  incrementOrder: () => request('/analytics/order', { method: 'POST' }),

  getAds: async () => {
    if (cache.has('/promotions')) return cache.get('/promotions');
    const res = await request('/promotions');
    cache.set('/promotions', res);
    setTimeout(() => cache.delete('/promotions'), 60000); // 1 minute cache
    return res;
  },
  getAdminAds: () => request('/promotions/admin'),
  createAd: (formData) =>
    request('/promotions', { method: 'POST', body: formData }).finally(() => cache.delete('/promotions')),
  updateAd: (id, formData) =>
    request(`/promotions/${id}`, { method: 'PUT', body: formData }).finally(() => cache.delete('/promotions')),
  reorderAd: (id, direction) =>
    request(`/promotions/${id}/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ direction }),
    }).finally(() => cache.delete('/promotions')),
  deleteAd: (id) =>
    request(`/promotions/${id}`, { method: 'DELETE' }).finally(() => cache.delete('/promotions')),
};
