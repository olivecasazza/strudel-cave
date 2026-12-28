#!/usr/bin/env node
// Serve this package over HTTP with CORS so the Strudel REPL can import it:
//   const { cave } = await import('http://localhost:4173/src/strudel.mjs')
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json' };

const server = createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  if (!path.startsWith(root + sep) || !(extname(path) in types)) {
    res.writeHead(404, headers).end('not found');
    return;
  }
  try {
    res.writeHead(200, { ...headers, 'Content-Type': types[extname(path)] }).end(await readFile(path));
  } catch {
    res.writeHead(404, headers).end('not found');
  }
});

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.error(`strudel-cave: port ${port} is already in use; set PORT to use another`);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => console.log(`strudel-cave on http://localhost:${port}/src/strudel.mjs`));
