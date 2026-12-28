// Score the scene 8 predictions by the rules in bras8.json.
// usage: node validation/bras8-score.mjs <folder with scene8_RIR_*_Dodecahedron.wav>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const { bands, bounds } = await load('./bras8.json');
const METRICS = ['t20', 'edt', 'c80'];
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const show = (m, v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
const diff = (m, p, q) => (m === 'c80' ? Math.abs(p - q) : Math.abs(p / q - 1));
const measured = {};
for (const set of ['initial_estimates', 'fitted_estimates']) {
  const parts = await Promise.all([1, 3].map((a) => load(`./bras8-predictions-${set}-${a}.json`)));
  const pairs = Object.assign({}, ...parts.map((p) => p.pairs));
  const single = Object.assign({}, ...parts.map((p) => p.single));
  const cases = Object.keys(pairs);
  for (const k of cases) {
    if (measured[k]) continue;
    const wav = decodeWav(new Uint8Array(await readFile(join(process.argv[2], `scene8_RIR_${k}_Dodecahedron.wav`))));
    measured[k] = analyse(wav.channels[0], wav.sampleRate).bands;
  }
  const error = (m, value, target, only = cases) => mean(only.flatMap((k) => bands.map((fc) => diff(m, value(k, fc), target(k, fc)))));
  console.log(`\n${set}`);
  METRICS.forEach((m, i) => {
    const target = (k, fc) => measured[k][fc][m];
    const model = (k, fc) => pairs[k][fc][m];
    const e = error(m, model, target);
    const flat = error(m, (_, fc) => mean(cases.map((k) => measured[k][fc][m])), target);
    const perfect = mean([0, 1, 2, 3, 4, 5, 6, 7].map((s) => error(m, model, (k, fc) => single[k][fc][s][i])));
    console.log(`  ${m}: error ${show(m, e)}, bound ${show(m, bounds[m])}: ${e <= bounds[m] ? 'MET' : 'NOT MET'} | same everywhere ${show(m, flat)}, position rule ${e <= flat / 2 ? 'MET' : 'NOT MET'} | perfect model ${show(m, perfect)}`);
  });
  for (const k of cases) console.log(`    ${k.padEnd(20)} ${bands.map((fc) => `${fc}: ${METRICS.map((m) => `${m} ${pairs[k][fc][m].toFixed(m === 'c80' ? 1 : 2)}/${measured[k][fc][m]?.toFixed(m === 'c80' ? 1 : 2)}`).join(' ')}`).join(' | ')}`);
}
console.log('\nvalues are predicted/measured');
