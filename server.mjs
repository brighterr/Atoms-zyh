import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import generate from './api/generate.js';
import publish from './api/publish.js';
import app from './api/app.js';

const root = fileURLToPath(new URL('./public/', import.meta.url));
const api = new Map([['/api/generate', generate], ['/api/publish', publish], ['/api/app', app]]);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf'
};

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const handler = api.get(path);
    if (handler) return await handler(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (path.includes('\\') || path.includes('\0') || path.split('/').some(part => part.startsWith('.'))) {
      res.writeHead(404).end('Not found');
      return;
    }
    const filename = /^\/apps\/[A-Za-z0-9_-]{1,100}\/?$/.test(path)
      ? 'app.html' : path === '/' ? 'index.html' : path;
    const file = await readFile(join(root, filename));
    res.writeHead(200, {
      'Content-Type': types[extname(filename)] || 'application/octet-stream',
      'Content-Length': file.length, 'Cache-Control': 'no-cache'
    });
    res.end(req.method === 'HEAD' ? undefined : file);
  } catch (error) {
    const missing = ['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code);
    res.writeHead(missing ? 404 : error instanceof URIError ? 400 : 500).end(missing ? 'Not found' : 'Request failed');
  }
});

server.listen(Number(process.env.PORT || 3000), process.env.HOST || '0.0.0.0', () => {
  console.log(`Atoms-zyh listening on http://localhost:${server.address().port}`);
});
