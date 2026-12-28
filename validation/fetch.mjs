// Download the recordings listed in datasets.json into validation/data/ (gitignored) and check
// each against its pinned SHA-256. `--pin` records the hash of files that have none yet.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const manifestPath = join(here, 'datasets.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const pin = process.argv.includes('--pin');
const exists = (p) => access(p).then(() => true, () => false);

export const localPath = (path) => join(here, 'data', path);

let failed = 0;
let changed = false;
for (const [site, spec] of Object.entries(manifest.sites)) {
  for (const file of spec.files) {
    const dest = localPath(file.path);
    if (!(await exists(dest))) {
      const url = manifest.base + file.path.split('/').map(encodeURIComponent).join('/');
      const res = await fetch(url);
      if (!res.ok) {
        console.error(`FAIL ${site}/${file.id}: HTTP ${res.status} ${url}`);
        failed++;
        continue;
      }
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, new Uint8Array(await res.arrayBuffer()));
    }
    const hash = createHash('sha256').update(await readFile(dest)).digest('hex');
    if (file.sha256 === null && pin) {
      file.sha256 = hash;
      changed = true;
      console.log(`pinned ${site}/${file.id} ${hash}`);
    } else if (file.sha256 !== hash) {
      console.error(`FAIL ${site}/${file.id}: sha256 ${hash}, expected ${file.sha256}`);
      failed++;
    } else {
      console.log(`ok     ${site}/${file.id}`);
    }
  }
}
if (changed) await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
if (failed) process.exit(1);
