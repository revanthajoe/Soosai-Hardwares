import { applyHead, loadShell } from './_seo.js';
import { buildNotFound } from './_pages.js';

// Any URL that is not a known SPA route lands here, so crawlers get a real 404
// (no canonical, noindex, and a body that says the page does not exist).
export default async function handler(req, res) {
  let shell;
  try {
    shell = await loadShell();
  } catch {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.end('Not found');
  }
  const page = buildNotFound('Page not found');
  res.statusCode = page.status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', page.cache);
  res.end(applyHead(shell, page.head));
}
