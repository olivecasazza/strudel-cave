// Predict BRAS scene 9 from its published geometry, positions and materials, without reading a
// recording. usage: node validation/bras-predict.mjs <folder with the _csv material files>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeCave, volume } from '../src/generate.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';

const CSV = process.argv[2];
const { bands } = JSON.parse(await readFile(new URL('./bras.json', import.meta.url), 'utf8'));
const METRICS = ['t20', 'edt', 'c80'];
// Scene coordinates to grid coordinates, metres.
const OX = 3.5;
const OY = 4.8;
const CEILING = 2.988;
// Rectangles of floor [x0, x1, y0, y1, ceiling], from scene9.skp and 0_roomPlan.pdf.
const FLOOR = [
  [-1.63, 2.48, -4.255, -1.675, CEILING],
  [2.48, 3.094, -4.255, -3.695, CEILING],
  [-2.884, 3.094, -1.675, 3.89, CEILING],
  [-2.884, -1.6, -2.51, -1.675, CEILING],
  [-2.884, 2.88, 3.89, 4.307, CEILING],
  [-3.06, -2.884, -2.51, 3.89, 2.5],
];
const LS = { LS1: [0.931, -2.547], LS2: [0.119, 2.88] };
const MP = { MP1: [-0.993, 1.426], MP2: [0.439, -0.147], MP3: [1.361, -0.603], MP4: [-1.11, -0.256], MP5: [-0.998, -1.409] };

function room() {
  const cell = 0.05;
  const w = Math.ceil(7.1 / cell);
  const h = Math.ceil(9.6 / cell);
  const solid = new Uint8Array(w * h).fill(1);
  const ceil = new Float32Array(w * h).fill(CEILING);
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const x = (i + 0.5) * cell - OX;
      const y = (j + 0.5) * cell - OY;
      const r = FLOOR.find(([x0, x1, y0, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1);
      if (r) solid[j * w + i] = 0;
      if (x < -2.884 && y > -2.51 && y < 3.89) ceil[j * w + i] = 2.5;
    }
  }
  return makeCave({ w, h, cell, solid, ceil });
}

async function material(set, name) {
  const rows = (await readFile(join(CSV, set, `mat_scene09_${name}.csv`), 'utf8')).trim().split('\n').map((l) => l.split(',').map(Number));
  // Octave value: mean of its three third-octave bands.
  const octave = (row) => OCTAVE_BANDS.map((fc) => {
    const k = rows[0].indexOf(fc);
    return (row[k - 1] + row[k] + row[k + 1]) / 3;
  });
  return { alpha: octave(rows[1]), scatter: octave(rows[2]) };
}

async function predictSet(set, cave) {
  const m = Object.fromEntries(await Promise.all(['ceiling', 'concrete', 'floor', 'plaster', 'windows'].map(async (n) => [n, await material(set, n)])));
  const pairs = {};
  const single = {};
  for (const [l, [lx, ly]] of Object.entries(LS)) {
    for (const [p, [mx, my]] of Object.entries(MP)) {
      const key = `${l}_${p}`;
      pairs[key] = {};
      single[key] = {};
      for (const fc of bands) {
        // One scattering value holds for all bands of a trace, so each band has its own trace.
        const b = OCTAVE_BANDS.indexOf(fc);
        const s = Object.fromEntries(Object.entries(m).map(([n, v]) => [n, surface(v.alpha, v.scatter[b])]));
        const wall = (gx, gy, z) => {
          const x = gx - OX;
          const y = gy - OY;
          if (y > 4.1) return z > 0.78 && z < 2.89 ? s.windows : s.concrete;
          if (y < -4.1) return s.plaster;
          if (x < -2.8 && y > -2.45 && z < 2.5) return s.plaster;
          return s.concrete;
        };
        const trace = traceEnergy(cave, { x: lx + OX, y: ly + OY, z: fc < 2000 ? 0.723 : 1.023 }, { x: mx + OX, y: my + OY, z: 1.23 }, {
          rays: 60000, seed: 1, maxTime: 3.5, micRadius: 0.25, temperature: 19.5, humidity: 41.7,
          materials: { wall, ceiling: s.ceiling, floor: { 0: s.floor, 1: s.floor, 2: s.floor } },
        });
        const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => {
          const ir = synthesizeIR(trace, { seed, mono: true });
          const a = analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands[fc];
          return METRICS.map((k) => Number(a[k].toFixed(4)));
        });
        pairs[key][fc] = Object.fromEntries(METRICS.map((k, i) => [k, Number((runs.reduce((a, r) => a + r[i], 0) / runs.length).toFixed(4))]));
        single[key][fc] = runs;
      }
    }
  }
  return { pairs, single };
}

const cave = room();
console.log('volume', volume(cave).toFixed(1), 'm3');
const out = {};
for (const set of ['initial_estimates', 'fitted_estimates']) {
  out[set] = await predictSet(set, cave);
  for (const fc of bands) {
    const v = Object.values(out[set].pairs).map((p) => p[fc]);
    const range = (k) => `${Math.min(...v.map((x) => x[k])).toFixed(2)}..${Math.max(...v.map((x) => x[k])).toFixed(2)}`;
    console.log(set, fc, 'T20', range('t20'), 'EDT', range('edt'), 'C80', range('c80'));
  }
}
await writeFile(new URL('./bras-predictions.json', import.meta.url), JSON.stringify(out) + '\n');
