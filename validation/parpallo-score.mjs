// Score parpallo-predictions.json by the rules in parpallo.json.
import { readFile } from 'node:fs/promises';
const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const rules = await load('./parpallo.json');
const predictions = await load('./parpallo-predictions.json');

// Read from Figs. A2.1 to A2.8 of the thesis at 500, 1000 and 2000 Hz: about +-0.03 s, +-0.2 dB.
const MEASURED = {
  S1R1: { t20: [1.09, 1.18, 1.72], edt: [1.0, 0.92, 1.03], c50: [-0.7, -1.0, -1.7] },
  S1R2: { t20: [0.91, 0.92, 1.06], edt: [0.98, 1.11, 0.94], c50: [-0.5, 2.2, -1.2] },
  S1R3: { t20: [1.02, 0.99, 1.16], edt: [1.02, 0.99, 0.96], c50: [1.9, -0.1, 0.1] },
  S2R1: { t20: [0.99, 0.98, 1.22], edt: [0.93, 0.91, 1.1], c50: [4.7, 3.9, 2.9] },
  S2R2: { t20: [1.01, 1.07, 1.45], edt: [1.14, 0.98, 1.04], c50: [2.0, 1.9, -0.7] },
  S2R3: { t20: [1.01, 0.98, 1.29], edt: [0.95, 0.96, 0.96], c50: [-1.0, -0.6, -3.7] },
};
const error = (metric, value, bands = [0, 1, 2]) => {
  let sum = 0;
  for (const pair of rules.holdout) {
    for (const b of bands) {
      const m = MEASURED[pair][metric][b];
      const p = value(pair, b);
      sum += metric === 'c50' ? Math.abs(p - m) : Math.abs(p / m - 1);
    }
  }
  return sum / (rules.holdout.length * bands.length);
};
const show = (metric, v) => (metric === 'c50' ? `${v.toFixed(1)} dB` : `${(100 * v).toFixed(0)} %`);
let met = 0;
for (const metric of ['t20', 'edt', 'c50']) {
  const by = (run) => (pair, b) => run.pairs[pair][rules.bands[b]][metric];
  const nominal = error(metric, by(predictions.nominal));
  const flat = error(metric, (_, b) => MEASURED.S1R1[metric][b]);
  const spread = Object.values(predictions).map((run) => error(metric, by(run)));
  const inBound = nominal <= rules.bounds[metric];
  const beatsFlat = metric === 't20' || nominal <= flat / 2;
  if (inBound && beatsFlat) met++;
  console.log(`${metric}: error ${show(metric, nominal)}, bound ${show(metric, rules.bounds[metric])}, position-blind model ${show(metric, flat)}: ${inBound && beatsFlat ? 'MET' : 'NOT MET'}`);
  console.log(`     sensitivity ${show(metric, Math.min(...spread))} to ${show(metric, Math.max(...spread))}; by band ${[0, 1, 2].map((b) => `${rules.bands[b]} Hz ${show(metric, error(metric, by(predictions.nominal), [b]))}`).join(', ')}`);
}
console.log(`${met} of 3 criteria met.`);
if (met < 3) process.exitCode = 1;
