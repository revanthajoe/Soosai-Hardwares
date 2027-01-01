import { useEffect } from 'react';

// Single canonical origin, injected at build time (vite.config.js). Change
// SITE_URL there/in the build environment for a custom-domain migration.
const SITE_URL = import.meta.env.VITE_SITE_URL || 'https://soosai-hardwares.vercel.app';

// Finds the tag matching `selector`, or creates it, and returns it with a
// function that restores its previous state on cleanup.
const upsert = (selector, create) => {
  let el = document.head.querySelector(selector);
  const created = !el;
  if (!el) {
    el = create();
    document.head.appendChild(el);
  }
  return { el, created };
};

/**
 * Per-route head management for the SPA. index.html carries homepage defaults,
 * so without this every route reports the homepage's title and canonical.
 *
 * @param {object} opts
 * @param {string} [opts.title]
 * @param {string} [opts.description]
 * @param {string} [opts.path] canonical path (e.g. "/products"); no query string
 * @param {boolean} [opts.noindex]
 * @param {object} [opts.jsonLd] structured data to inject while mounted
 */
export function useSeo({ title, description, path, noindex = false, jsonLd } = {}) {
  // Accepts one block or an array; serialised once so effect deps stay stable.
  const jsonLdText = jsonLd ? JSON.stringify([].concat(jsonLd)) : '';

  useEffect(() => {
    const restore = [];

    if (title) {
      const previous = document.title;
      document.title = title;
      restore.push(() => {
        document.title = previous;
      });
    }

    if (description) {
      const { el, created } = upsert('meta[name="description"]', () => {
        const m = document.createElement('meta');
        m.setAttribute('name', 'description');
        return m;
      });
      const previous = el.getAttribute('content');
      el.setAttribute('content', description);
      restore.push(() => (created ? el.remove() : el.setAttribute('content', previous ?? '')));
    }

    if (path) {
      const { el, created } = upsert('link[rel="canonical"]', () => {
        const l = document.createElement('link');
        l.setAttribute('rel', 'canonical');
        return l;
      });
      const previous = el.getAttribute('href');
      el.setAttribute('href', `${SITE_URL}${path}`);
      restore.push(() => (created ? el.remove() : el.setAttribute('href', previous ?? '')));
    }

    if (noindex) {
      const { el, created } = upsert('meta[name="robots"]', () => {
        const m = document.createElement('meta');
        m.setAttribute('name', 'robots');
        return m;
      });
      const previous = el.getAttribute('content');
      el.setAttribute('content', 'noindex, follow');
      restore.push(() => (created ? el.remove() : el.setAttribute('content', previous ?? '')));
    }

    if (jsonLdText) {
      // The server-rendered JSON-LD (api/*.js, marked data-ssr) is replaced by
      // the client's identical blocks, so a direct landing never carries two
      // copies of the same schema.
      document.head.querySelectorAll('script[data-ssr="true"]').forEach((node) => node.remove());
      for (const block of JSON.parse(jsonLdText)) {
        const script = document.createElement('script');
        script.type = 'application/ld+json';
        script.dataset.seo = 'true';
        // "<" is escaped so page text can never close the script tag.
        script.textContent = JSON.stringify(block).replace(/</g, '\\u003c');
        document.head.appendChild(script);
        restore.push(() => script.remove());
      }
    }

    return () => restore.reverse().forEach((fn) => fn());
  }, [title, description, path, noindex, jsonLdText]);
}

export { SITE_URL };
