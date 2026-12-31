// Serves the repository root for the demo page: the page, src/ and nothing outside the repository.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.DEMO_PORT ?? 4402);
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript' };

createServer(async (req, res) => {
  const name = new URL(req.url, 'http://x').pathname;
  const path = normalize(join(root, name === '/' ? 'demo/index.html' : decodeURIComponent(name)));
  if (!path.startsWith(root + sep) || !(extname(path) in types)) return void res.writeHead(404).end('not found');
  try {
    res.writeHead(200, { 'Content-Type': types[extname(path)] }).end(await readFile(path));
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(port, '127.0.0.1', () => console.log('demo ready'));
