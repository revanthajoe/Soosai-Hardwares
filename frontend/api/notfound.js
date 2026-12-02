import { SITE_URL, applyHead, loadShell } from './_seo.js';

// Any URL that is not a known SPA route lands here, so crawlers get a real 404.
export default async function handler(req, res) {
  let shell;
  try {
    shell = await loadShell();
  } catch {
    res.statusCode = 404;
    return res.end('Not found');
  }
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=3600');
  res.end(
    applyHead(shell, {
      title: 'Page not found | Soosai Hardwares',
      description: 'The page you requested does not exist.',
      canonical: `${SITE_URL}/`,
      robots: 'noindex, follow',
    })
  );
}
