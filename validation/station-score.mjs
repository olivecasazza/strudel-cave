// Score the station by the rules in station.json: the published materials, then the fit to one
// recording. usage: node validation/station-score.mjs <materials file> <folder with IR_OMNI_DODOEC_*.wav>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../src/wav.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { loadAbsorption, predict, METRICS, PAIRS } from './station-model.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const { bands, bounds } = await load('./station.json');
const [materials, folder] = process.argv.slice(2);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const show = (m, v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
const diff = (m, p, q) => (m === 'c80' ? Math.abs(p - q) : Math.abs(p / q - 1));

const measured = {};
for (const [s, file] of [['S4', '04'], ['S10', '10']]) {
  const wav = decodeWav(new Uint8Array(await readFile(join(folder, `IR_OMNI_DODOEC_${file}.wav`))));
  wav.channels.forEach((x, i) => (measured[`${s}_R${i + 1}`] = analyse(x, wav.sampleRate, { bands }).bands));
}

function score(title, model, pairs, baseline, baselineName) {
  console.log(`\n${title}`);
  const error = (m, value, target) => mean(pairs.flatMap((p) => bands.map((fc) => diff(m, value(p, fc), target(p, fc)))));
  METRICS.forEach((m, i) => {
    const target = (p, fc) => measured[p][fc][m];
    const value = (p, fc) => model[p][fc].mean[m];
    const e = error(m, value, target);
    const base = error(m, (_, fc) => baseline(fc, m), target);
    const perfect = mean(model[pairs[0]][bands[0]].runs.map((_, k) => error(m, value, (p, fc) => model[p][fc].runs[k][i])));
    console.log(`  ${m}: error ${show(m, e)}, bound ${show(m, bounds[m])}: ${e <= bounds[m] ? 'MET' : 'NOT MET'} | ${baselineName} ${show(m, base)}, half of it: ${e <= base / 2 ? 'MET' : 'NOT MET'} | perfect model ${show(m, perfect)}`);
  });
}
const list = (model, pairs) => {
  for (const p of pairs) console.log(`    ${p.padEnd(7)} ${bands.map((fc) => `${fc}: ${METRICS.map((m) => `${m} ${model[p][fc].mean[m].toFixed(2)}/${measured[p][fc][m].toFixed(2)}`).join(' ')}`).join(' | ')}`);
};

const rows = await load('./station-predictions.json');
for (const variant of ['published', 'scatter03', 'terrazzoTrack']) {
  const model = Object.fromEntries(rows.filter((r) => r.variant === variant).map((r) => [r.pair, r.bands]));
  score(variant, model, PAIRS, (fc, m) => mean(PAIRS.map((p) => measured[p][fc][m])), 'same everywhere');
  if (variant === 'published') list(model, PAIRS);
}

const absorption = await loadAbsorption(materials);
const FIT = 'S10_R5';
const scale = OCTAVE_BANDS.map(() => 1);
for (let i = 0; i < 6; i++) {
  const p = predict(FIT, absorption, { rays: 20000, bands, scale });
  for (const fc of bands) scale[OCTAVE_BANDS.indexOf(fc)] *= p[fc].mean.t20 / measured[FIT][fc].t20;
  // Unscored bands take the nearest fitted scale: their sound leaks through the octave filters.
  scale.fill(scale[2], 0, 2).fill(scale[4], 5);
}
console.log('\nabsorption scale', bands.map((fc) => `${fc}: ${scale[OCTAVE_BANDS.indexOf(fc)].toFixed(2)}`).join(', '));
const rest = PAIRS.filter((p) => p !== FIT);
const fitted = Object.fromEntries([FIT, ...rest].map((p) => [p, predict(p, absorption, { rays: 40000, bands, scale })]));
await writeFile(new URL('./station-fitted.json', import.meta.url), JSON.stringify({ scale, fitted }) + '\n');
score(`fitted to ${FIT}`, fitted, rest, (fc, m) => measured[FIT][fc][m], 'that recording everywhere');
list(fitted, [FIT, ...rest]);
console.log('\nvalues are predicted/measured');
