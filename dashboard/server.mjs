// Liefert das gebaute Dashboard aus und leitet /api an den Core weiter – für die native Installation
// ohne nginx. Verhält sich wie dashboard/nginx.conf. Nur Node-Bordmittel.
import { createReadStream, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const ROOT = path.resolve(process.env.APEX_WEB_DIR ?? './dist');
const PORT = Number(process.env.DASHBOARD_PORT || 8080);
const CORE_PORT = Number(process.env.CORE_PORT || 8090);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};

function proxy(req, res) {
  const upstream = http.request(
    {
      host: '127.0.0.1',
      port: CORE_PORT,
      method: req.method,
      path: req.url.slice('/api'.length),
      headers: { ...req.headers, 'x-forwarded-proto': 'http' },
    },
    (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      res.flushHeaders(); // SSE: Kopfzeilen sofort senden
      answer.pipe(res);
      answer.on('error', () => res.destroy());
    },
  );
  upstream.on('error', () => {
    if (res.headersSent) return res.destroy();
    res.writeHead(502, { 'Content-Type': 'application/json' }).end('{"error":"Core nicht erreichbar"}');
  });
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

function fileInRoot(pathname) {
  const file = path.join(ROOT, path.normalize(pathname));
  if (!file.startsWith(ROOT + path.sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

http
  .createServer((req, res) => {
    if (req.url.startsWith('/api/')) return proxy(req, res);
    if (req.url === '/healthz') return res.end('ok');
    let pathname;
    try {
      pathname = decodeURIComponent(req.url.split('?')[0]);
    } catch {
      return res.writeHead(400).end();
    }
    // Unbekannte Pfade liefern die SPA aus.
    const file = (!pathname.includes('\0') && fileInRoot(pathname)) || path.join(ROOT, 'index.html');
    const headers = { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' };
    if (pathname.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    res.writeHead(200, headers);
    createReadStream(file).on('error', () => res.destroy()).pipe(res);
  })
  .listen(PORT, () => console.log(`Dashboard auf Port ${PORT}`));
