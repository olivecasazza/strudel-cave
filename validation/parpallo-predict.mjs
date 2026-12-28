// Fit absorption to the S1-R1 reverberation time and write predictions for all six pairs to
// parpallo-predictions.json. Rules are in parpallo.json; parpallo-score.mjs compares.
import { writeFile } from 'node:fs/promises';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';
import { parpallo } from './parpallo-site.mjs';

// Read from Fig. A2.1 of the thesis, about +-0.02 s. 8 kHz is not plotted; it takes the 4 kHz value.
const S1R1_T60 = { 125: 1.35, 250: 1.18, 500: 1.09, 1000: 1.18, 2000: 1.72, 4000: 1.51, 8000: 1.51 };
const METRICS = ['t20', 'edt', 'c50'];

function predict(site, pair, alpha, scatter) {
  const s = surface(alpha, scatter);
  const { src, mic } = site.positions[pair];
  const trace = traceEnergy(site.cave, src, mic, {
    rays: 40000, seed: 1, maxTime: 3, micRadius: site.micRadius, sinks: site.sinks, temperature: site.temperature,
    materials: { wall: s, ceiling: s, floor: { 0: s, 1: s, 2: s } },
  });
  const runs = [1, 2, 3, 4, 5, 6].map((seed) => {
    const ir = synthesizeIR(trace, { seed, mono: true });
    return analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands;
  });
  return Object.fromEntries(OCTAVE_BANDS.map((fc) => [fc, Object.fromEntries(METRICS.map((m) =>
    [m, Number((runs.reduce((sum, r) => sum + r[fc][m], 0) / runs.length).toFixed(3))]))]));
}

function run(options = {}, scatter = 0.3) {
  const site = parpallo(options);
  let alpha = OCTAVE_BANDS.map(() => 0.08);
  for (let i = 0; i < 7; i++) {
    const got = predict(site, 'S1R1', alpha, scatter);
    alpha = alpha.map((a, b) => Math.min(0.9, Math.max(0.001, a * (got[OCTAVE_BANDS[b]].t20 / S1R1_T60[OCTAVE_BANDS[b]]) ** 1.3)));
  }
  const pairs = Object.fromEntries(Object.keys(site.positions).map((k) => [k, predict(site, k, alpha, scatter)]));
  const residual = OCTAVE_BANDS.map((fc) => Number((pairs.S1R1[fc].t20 / S1R1_T60[fc] - 1).toFixed(3)));
  return { alpha: alpha.map((a) => Number(a.toFixed(4))), residual, pairs };
}

const variants = {
  nominal: [],
  'moved 0.5 m east': [{ shift: { x: 0.5, y: 0 } }],
  'moved 0.5 m west': [{ shift: { x: -0.5, y: 0 } }],
  'moved 0.5 m north': [{ shift: { x: 0, y: -0.5 } }],
  'moved 0.5 m south': [{ shift: { x: 0, y: 0.5 } }],
  'scattering 0.1': [{}, 0.1],
  'scattering 0.6': [{}, 0.6],
  'height 1.2 m': [{ height: 1.2 }],
  'smaller mouth': [{ mouth: 1 }],
};
const out = {};
for (const [name, args] of Object.entries(variants)) {
  out[name] = run(...args);
  console.log(name.padEnd(18), 'alpha', out[name].alpha.join(' '), '| T20 residual %', out[name].residual.map((v) => (100 * v).toFixed(0)).join(' '));
}
await writeFile(new URL('./parpallo-predictions.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
for (const [k, b] of Object.entries(out.nominal.pairs)) {
  console.log(k, [500, 1000, 2000].map((fc) => `${fc}: T ${b[fc].t20.toFixed(2)} EDT ${b[fc].edt.toFixed(2)} C50 ${b[fc].c50.toFixed(1)}`).join('  '));
}
