// Score the York predictions by the rules in york.json. usage: node validation/york-score.mjs <CA-MRIR-YM-CH folder>
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const { bands, bounds, fitPair } = await load('./york.json');
const METRICS = ['t20', 'edt', 'c80'];
const show = (m, v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const diff = (m, p, q) => (m === 'c80' ? p - q : p / q - 1);
const published = await load('./york-predictions-published.json');
const measured = {};
for (const pair of Object.keys(published.pairs)) {
  const [s, r] = pair.split('_');
  const wav = decodeWav(new Uint8Array(await readFile(join(process.argv[2], `MRIR_YM_${s}_DO_Sw_${r}_Bformat.wav`))));
  measured[pair] = analyse(wav.channels[0], wav.sampleRate).bands;
}
for (const [set, { pairs: p, single }] of [['published', published], ['fitted', await load('./york-predictions-fitted.json')]]) {
  const keys = Object.keys(p);
  const error = (m, value, target, over = bands) => mean(keys.flatMap((k) => over.map((fc) => Math.abs(diff(m, value(k, fc), target(k, fc))))));
  console.log(`\n${set}, ${keys.length} pairs`);
  METRICS.forEach((m, i) => {
    const target = (k, fc) => measured[k][fc][m];
    const model = (k, fc) => p[k][fc][m];
    const e = error(m, model, target);
    const same = error(m, set === 'fitted' ? (_, fc) => measured[fitPair][fc][m] : (_, fc) => mean(keys.map((k) => p[k][fc][m])), target);
    const floor = mean([0, 1, 2, 3, 4, 5, 6, 7].map((s) => error(m, model, (k, fc) => single[k][fc][s][i])));
    const bias = mean(keys.flatMap((k) => bands.map((fc) => diff(m, model(k, fc), target(k, fc)))));
    const position = m === 't20' ? '' : ` (position rule ${e < same ? 'MET' : 'NOT MET'})`;
    console.log(`  ${m}: error ${show(m, e)}, bound ${show(m, bounds[m])}: ${e <= bounds[m] ? 'MET' : 'NOT MET'} | bias ${show(m, bias)} | perfect model ${show(m, floor)} | position-blind ${show(m, same)}${position} | by band ${bands.map((fc) => show(m, error(m, model, target, [fc]))).join(', ')}`);
  });
}
console.log('\nmeasured means:', bands.map((fc) => `${fc} Hz ${METRICS.map((m) => `${m} ${mean(Object.values(measured).map((v) => v[fc][m])).toFixed(2)}`).join(' ')}`).join(' | '));
