// Score halls-predictions.json by the rules in halls.json.
// usage: node validation/halls-score.mjs <folder with CR3_RIR_LS*_MP*_Dodecahedron.wav and CR4_...>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const { bands, bounds } = await load('./halls.json');
const predictions = await load('./halls-predictions.json');
const METRICS = ['t20', 'edt', 'c80'];
const show = (m, v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const diff = (m, p, q) => (m === 'c80' ? p - q : p / q - 1);

for (const [hall, sets] of Object.entries(predictions)) {
  const pairs = Object.keys(sets.initial_estimates.pairs);
  const measured = {};
  for (const pair of pairs) {
    const wav = decodeWav(new Uint8Array(await readFile(join(process.argv[2], `${hall}_RIR_${pair}_Dodecahedron.wav`))));
    measured[pair] = analyse(wav.channels[0], wav.sampleRate).bands;
  }
  const error = (m, value, target, over = bands) => mean(pairs.flatMap((k) => over.map((fc) => Math.abs(diff(m, value(k, fc), target(k, fc))))));
  for (const [set, { pairs: p, single }] of Object.entries(sets)) {
    console.log(`\n${hall} ${set}`);
    METRICS.forEach((m, i) => {
      const target = (k, fc) => measured[k][fc][m];
      const model = (k, fc) => p[k][fc][m];
      const e = error(m, model, target);
      const same = error(m, (_, fc) => mean(pairs.map((k) => p[k][fc][m])), target);
      // One synthesised response as if it were the recording: the score of a perfect model.
      const floor = mean(single[pairs[0]][bands[0]].map((_, s) => error(m, model, (k, fc) => single[k][fc][s][i])));
      const bias = mean(pairs.flatMap((k) => bands.map((fc) => diff(m, model(k, fc), target(k, fc)))));
      const position = m === 't20' ? '' : ` (position rule ${e < same ? 'MET' : 'NOT MET'})`;
      console.log(`  ${m}: error ${show(m, e)}, bound ${show(m, bounds[m])}: ${e <= bounds[m] ? 'MET' : 'NOT MET'} | bias ${show(m, bias)} | perfect model ${show(m, floor)} | same everywhere ${show(m, same)}${position} | by band ${bands.map((fc) => show(m, error(m, model, target, [fc]))).join(', ')}`);
    });
  }
  console.log(`${hall} measured means:`, bands.map((fc) => `${fc} Hz T20 ${mean(pairs.map((k) => measured[k][fc].t20)).toFixed(2)} EDT ${mean(pairs.map((k) => measured[k][fc].edt)).toFixed(2)} C80 ${mean(pairs.map((k) => measured[k][fc].c80)).toFixed(2)}`).join(' | '));
}
