// Score bras-predictions.json by the rules in bras.json.
// usage: node validation/bras-score.mjs <folder with scene9_RIR_LS*_MP*_Dodecahedron.wav>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const rules = await load('./bras.json');
const predictions = await load('./bras-predictions.json');
const pairs = Object.keys(predictions.initial_estimates.pairs);
const METRICS = ['t20', 'edt', 'c80'];
const measured = {};
for (const pair of pairs) {
  const wav = decodeWav(new Uint8Array(await readFile(join(process.argv[2], `scene9_RIR_${pair}_Dodecahedron.wav`))));
  measured[pair] = analyse(wav.channels[0], wav.sampleRate).bands;
}
const show = (m, v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const diff = (m, p, q) => (m === 'c80' ? Math.abs(p - q) : Math.abs(p / q - 1));
const error = (m, value, target, bands = rules.bands) => mean(pairs.flatMap((k) => bands.map((fc) => diff(m, value(k, fc), target(k, fc)))));

for (const [set, { pairs: p, single }] of Object.entries(predictions)) {
  console.log(`\n${set}`);
  METRICS.forEach((m, i) => {
    const target = (k, fc) => measured[k][fc][m];
    const model = (k, fc) => p[k][fc][m];
    const flat = (_, fc) => mean(pairs.map((k) => p[k][fc][m]));
    const e = error(m, model, target);
    // One synthesised response as if it were the recording: the score of a perfect model.
    const floor = mean(single[pairs[0]][rules.bands[0]].map((_, s) => error(m, model, (k, fc) => single[k][fc][s][i])));
    const bias = mean(pairs.flatMap((k) => rules.bands.map((fc) => (m === 'c80' ? model(k, fc) - target(k, fc) : model(k, fc) / target(k, fc) - 1))));
    console.log(`  ${m}: error ${show(m, e)}, bound ${show(m, rules.bounds[m])}: ${e <= rules.bounds[m] ? 'MET' : 'NOT MET'} | bias ${show(m, bias)} | perfect model ${show(m, floor)} | same everywhere ${show(m, error(m, flat, target))} | by band ${rules.bands.map((fc) => show(m, error(m, model, target, [fc]))).join(', ')}`);
  });
}
console.log('\nmeasured means:', rules.bands.map((fc) => `${fc} Hz T20 ${mean(pairs.map((k) => measured[k][fc].t20)).toFixed(2)} EDT ${mean(pairs.map((k) => measured[k][fc].edt)).toFixed(2)} C80 ${mean(pairs.map((k) => measured[k][fc].c80)).toFixed(2)}`).join(' | '));
