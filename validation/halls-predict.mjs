// Predict two BRAS halls from their published geometry, positions and materials, without reading a
// recording. usage: node validation/halls-predict.mjs <folder with CR3.obj and CR4.obj, made with
// `openskp convert CR3.skp CR3.obj`> <folder with the _csv material files> [check]
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { makeMesh } from '../src/mesh.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';

const METRICS = ['t20', 'edt', 'c80'];
// Positions in metres, from the labels in CR3_RIR_Dodecahedron.skp and CR4_RIR_Dodecahedron.skp.
// The loudspeaker plays the 500 Hz and 1 kHz bands from its middle unit and 2 kHz from its top one.
const HALLS = {
  CR3: {
    temperature: 22.4,
    humidity: 40.9,
    LS: { LS1: [-2.02, 2], LS2: [-3.32, -2] },
    height: [2.38, 2.68],
    MP: { MP1: [7.84, 0, 1.23], MP2: [2.165, 3.441, 1.23], MP3: [9.227, 2.366, 1.23], MP4: [5.86, -2.359, 1.23], MP5: [12.726, -3.24, 1.23] },
  },
  CR4: {
    temperature: 20.9,
    humidity: 37.5,
    LS: { LS1: [0, 4.5], LS2: [-2.8, -4.5] },
    height: [1.38, 1.68],
    MP: { MP1: [8.5, 0, 1.09], MP2: [3.33, -7.95, 0.57], MP3: [9.33, -6.96, 1.18], MP4: [5.91, 6.34, 0.83], MP5: [11.83, 8.43, 1.43] },
  },
};

async function hallMesh(file) {
  const positions = [];
  const indices = [];
  const surfaces = [];
  let name = '';
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    const [key, ...rest] = line.trim().split(/\s+/);
    if (key === 'v') {
      const [x, y, z] = rest.map(Number);
      positions.push(x, -z, y); // y is up in the file
    } else if (key === 'usemtl') name = rest.join(' ');
    else if (key === 'f' && name.startsWith('mat_')) { // other names are the backs of the same faces
      const v = rest.map((r) => parseInt(r, 10) - 1);
      for (let k = 1; k < v.length - 1; k++) {
        indices.push(v[0], v[k], v[k + 1]);
        surfaces.push(name);
      }
    }
  }
  return makeMesh({ positions, indices, surfaces });
}

async function materials(folder, set, names) {
  const read = async (name) => {
    const rows = (await readFile(join(folder, set, `${name}.csv`), 'utf8')).trim().split('\n').map((l) => l.split(',').map(Number));
    // Octave value: mean of its three third-octave bands.
    const octave = (row) => OCTAVE_BANDS.map((fc) => {
      const k = rows[0].indexOf(fc);
      return (row[k - 1] + row[k] + row[k + 1]) / 3;
    });
    return [name, { alpha: octave(rows[1]), scatter: octave(rows[2]) }];
  };
  return Object.fromEntries(await Promise.all(names.map(read)));
}

async function predict({ objs, csv, bands, hall, set, l, check }) {
  const h = HALLS[hall];
  const mesh = await hallMesh(join(objs, `${hall}.obj`));
  const m = await materials(csv, set, [...new Set(mesh.surfaces)]);
  const out = { pairs: {}, single: {}, escaped: 0 };
  for (const [p, [x, y, z]] of Object.entries(h.MP)) {
    const key = `${l}_${p}`;
    out.pairs[key] = {};
    out.single[key] = {};
    for (const fc of bands) {
      // One scattering value holds for all bands of a trace, so each band has its own trace.
      const b = OCTAVE_BANDS.indexOf(fc);
      const trace = traceEnergy(mesh, { x: h.LS[l][0], y: h.LS[l][1], z: h.height[fc < 2000 ? 0 : 1] }, { x, y, z }, {
        rays: check ? 2000 : 40000, seed: 1, maxTime: 3.5, micRadius: 0.5, temperature: h.temperature, humidity: h.humidity,
        materials: Object.fromEntries(Object.entries(m).map(([n, v]) => [n, surface(v.alpha, v.scatter[b])])),
      });
      out.escaped += trace.stats.escaped / trace.options.rays;
      if (check) {
        out.pairs[key][fc] = trace.direct.visible;
        continue;
      }
      const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => {
        const ir = synthesizeIR(trace, { seed, mono: true });
        const a = analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands[fc];
        return METRICS.map((k) => Number(a[k].toFixed(4)));
      });
      out.pairs[key][fc] = Object.fromEntries(METRICS.map((k, i) => [k, Number((runs.reduce((a, r) => a + r[i], 0) / runs.length).toFixed(4))]));
      out.single[key][fc] = runs;
    }
  }
  return out;
}

if (isMainThread) {
  const [objs, csv, check] = process.argv.slice(2);
  const { bands } = JSON.parse(await readFile(new URL('./halls.json', import.meta.url), 'utf8'));
  const jobs = Object.keys(HALLS).flatMap((hall) => (check ? ['initial_estimates'] : ['initial_estimates', 'fitted_estimates']).flatMap((set) => ['LS1', 'LS2'].map((l) => ({ objs, csv, bands, hall, set, l, check }))));
  const results = await Promise.all(jobs.map((job) => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: job });
    worker.once('message', resolve);
    worker.once('error', reject);
  })));
  const out = {};
  jobs.forEach(({ hall, set, l }, i) => {
    const { pairs, single, escaped } = results[i];
    console.log(hall, set, l, `lost rays ${((100 * escaped) / (5 * bands.length)).toFixed(3)} %`, check ? JSON.stringify(pairs) : '');
    const into = ((out[hall] ??= {})[set] ??= { pairs: {}, single: {} });
    Object.assign(into.pairs, pairs);
    Object.assign(into.single, single);
  });
  if (!check) await writeFile(new URL('./halls-predictions.json', import.meta.url), JSON.stringify(out) + '\n');
} else parentPort.postMessage(await predict(workerData));
