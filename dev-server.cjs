#!/usr/bin/env node
/*
 * Hushroll — local static preview server for the frontend branch (feat/desk).
 * Serves web/ at http://127.0.0.1:4173 with SPA fallback for the route map.
 * The review API is NOT implemented here: /api/* returns the same honest
 * 503 not_configured shape as the contract foundation, so the UI shows
 * "integration pending" instead of fake data.
 *
 * Usage: node dev-server.cjs [port]
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const WEB_ROOT = path.join(__dirname, 'web');
const PORT = Number(process.argv[2] || process.env.PORT || 4173);
const HOST = '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
    "connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  securityHeaders(res);
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (err) {
    res.writeHead(400); res.end('Bad request'); return;
  }

  // The review API is served by the FastAPI foundation (same origin). This static
  // preview never fakes it: every /api/* call answers 503 not_configured so the
  // UI shows an honest "integration pending" state for both GET and POST.
  if (pathname === '/api/health') { sendJson(res, 200, { ok: true, mode: 'testnet' }); return; }
  if (pathname.startsWith('/api/')) {
    sendJson(res, 503, { error: { code: 'not_configured', message: 'Review service is not configured in the static preview server.' } });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }

  const publicFile = /^\/(index\.html|styles\.css|pay\.js|review-ui\.js|ui\.js)$/.exec(pathname);
  if (publicFile) {
    sendFile(res, path.join(WEB_ROOT, publicFile[1]));
    return;
  }
  if (/^\/(?:onboarding|(?:business|personal)(?:\/[a-z-]+)?)?\/?$/.test(pathname)) {
    sendFile(res, path.join(WEB_ROOT, 'index.html'));
    return;
  }
  res.writeHead(404); res.end('Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Hushroll frontend preview: http://${HOST}:${PORT}/`);
  console.log('Static preview only — review API returns 503 not_configured.');
});
