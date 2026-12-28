// Predict the station from published data alone, without reading a recording.
// usage: node validation/station-predict.mjs <materials_absorption_coefficients.txt> <pair>
// Writes one JSON line per variant to stdout.
import { readFile } from 'node:fs/promises';
import { loadAbsorption, predict } from './station-model.mjs';

const [file, pair] = process.argv.slice(2);
const { bands } = JSON.parse(await readFile(new URL('./station.json', import.meta.url), 'utf8'));
const absorption = await loadAbsorption(file);
const variants = { published: {}, scatter03: { scatter: 0.3 }, terrazzoTrack: { trackBed: 'concrete_terrazzo' } };
for (const [variant, options] of Object.entries(variants)) {
  console.log(JSON.stringify({ variant, pair, bands: predict(pair, absorption, { rays: 40000, bands, ...options }) }));
}
