import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const frontendDir = path.resolve(here, '..', '..');

// Builds a shell that looks like Vite's output: the module script is hoisted
// into <head> and <body> only holds the root div.
export const writeBuiltShell = () => {
  const source = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf8');
  const shell = source
    .replace(/\s*<script type="module" src="\/src\/main\.jsx"><\/script>/, '')
    .replace('</head>', '<script type="module" crossorigin src="/assets/index-abc.js"></script>\n</head>');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shell-')), 'index.html');
  fs.writeFileSync(file, shell);
  return file;
};

export const mockRes = () => ({
  statusCode: 200,
  headers: {},
  body: '',
  setHeader(k, v) {
    this.headers[k.toLowerCase()] = v;
  },
  end(chunk = '') {
    this.body += chunk;
  },
});

export const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});
