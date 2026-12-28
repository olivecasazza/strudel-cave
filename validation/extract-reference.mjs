// Analyse the downloaded recordings and write reference-metrics.json, the only form in which
// the recordings enter the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(await readFile(join(here, 'datasets.json'), 'utf8'));
const round = (v, digits) => (v === null || !Number.isFinite(v) ? null : Number(v.toFixed(digits)));

const out = { analysis: 'ISO 3382-1, octave bands, Lundeby truncation with noise subtraction', sites: {} };
for (const [site, spec] of Object.entries(manifest.sites)) {
  out.sites[site] = {};
  for (const file of spec.files) {
    const wav = decodeWav(await readFile(join(here, 'data', file.path)));
    const x = wav.channels[file.channel];
    const m = analyse(x, wav.sampleRate);
    const bands = {};
    for (const [fc, v] of Object.entries(m.bands)) {
      bands[fc] = {
        t30: round(v.t30, 3),
        t20: round(v.t20, 3),
        edt: round(v.edt, 3),
        c50: round(v.c50, 2),
        c80: round(v.c80, 2),
        d50: round(v.d50, 3),
        ts: round(v.ts, 4),
        dynamicRangeDb: round(v.dynamicRangeDb, 1),
      };
    }
    out.sites[site][file.id] = {
      sha256: file.sha256,
      sampleRate: wav.sampleRate,
      seconds: round(x.length / wav.sampleRate, 3),
      channels: wav.channels.length,
      onsetSeconds: round(m.onset / wav.sampleRate, 4),
      bands,
    };
  }
}
await writeFile(join(here, 'reference-metrics.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote reference-metrics.json for ${Object.keys(out.sites).length} sites`);
