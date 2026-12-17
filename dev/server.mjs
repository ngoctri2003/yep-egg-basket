// Local server: serves public/ and emulates the Supabase RPC endpoint with PGlite.
// Usage: YEP_DEV_PIN=<pin> node dev/server.mjs [--port 5173]
// Data lives in memory and is lost on restart. Sample data from dev/sample-data.json is loaded.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb } from './db.mjs';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const portArg = process.argv.indexOf('--port');
const PORT = Number(portArg > 0 ? process.argv[portArg + 1] : process.env.PORT || 5173);
const PIN = process.env.YEP_DEV_PIN;

if (!PIN || PIN.length < 10) {
  console.error('Set YEP_DEV_PIN (at least 10 characters) before starting the dev server.');
  process.exit(1);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const { rpc } = await createDb({ pin: PIN, seed: true });

const DEV_CONFIG = `window.YEP_CONFIG = ${JSON.stringify({ supabaseUrl: '', supabaseKey: 'dev', playUrl: '' })};\n`;

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) {
      throw new Error('Body too large');
    }
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const rpcMatch = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpcMatch && req.method === 'POST') {
      const body = await readBody(req);
      try {
        send(res, 200, await rpc(rpcMatch[1], body));
      } catch (err) {
        send(res, 400, { message: err.message });
      }
      return;
    }
    if (url.pathname === '/config.js') {
      send(res, 200, DEV_CONFIG, MIME['.js']);
      return;
    }
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!extname(path)) {
      path += '.html';
    }
    const file = normalize(join(PUBLIC_DIR, path));
    if (!file.startsWith(PUBLIC_DIR)) {
      send(res, 403, { message: 'Forbidden' });
      return;
    }
    const data = await readFile(file);
    send(res, 200, data, MIME[extname(file)] || 'application/octet-stream');
  } catch (err) {
    if (err.code === 'ENOENT') {
      send(res, 404, { message: 'Not found' });
    } else {
      console.error(err);
      send(res, 500, { message: 'Server error' });
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`YEP egg basket dev server on http://localhost:${PORT}`);
  console.log(`  LED screen : http://localhost:${PORT}/screen`);
  console.log(`  Phone      : http://localhost:${PORT}/`);
  console.log('  Controls   : open /screen, press P once to enter the PIN');
});
