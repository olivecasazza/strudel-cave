// Fit the walls of the FLAIR room to three recordings and predict the other 267 (flair.json).
// usage: node validation/flair.mjs <rirs.f32: 2 speakers x 135 microphones x 17873 samples>
import { readFile, writeFile } from 'node:fs/promises';
import { makeCave } from '../src/generate.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface, uniformMaterials } from '../src/materials.mjs';

const load = async (f) => JSON.parse(await readFile(new URL(f, import.meta.url), 'utf8'));
const { bands, bounds, fitMicrophones } = await load('./flair.json');
const room = await load('./flair-geometry.json');
const METRICS = ['t20', 'edt', 'c80'];
const N = 17873;
const CELL = 0.05;
const w = Math.round(room.size[0] / CELL) + 2;
const h = Math.round(room.size[1] / CELL) + 2;
const solid = new Uint8Array(w * h).fill(1);
for (let j = 1; j < h - 1; j++) solid.fill(0, j * w + 1, j * w + w - 1);
const cave = makeCave({ w, h, cell: CELL, solid, ceil: new Float32Array(w * h).fill(room.size[2]) });
const at = ([x, y, z]) => ({ x: x + CELL, y: y + CELL, z });
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const diff = (m, p, q) => (m === 'c80' ? Math.abs(p - q) : Math.abs(p / q - 1));

function predict(s, r, alpha, scatter, rays, runs) {
  const trace = traceEnergy(cave, at(room.speakers[s]), at(room.microphones[r]), {
    rays, seed: 1, maxTime: 2, micRadius: 0.25, temperature: 22, humidity: 50, c: room.c, materials: uniformMaterials(alpha, scatter),
  });
  const found = Array.from({ length: runs }, (_, k) => {
    const ir = synthesizeIR(trace, { seed: k + 1, mono: true });
    return analyse(ir.channels[0], ir.sampleRate, { truncate: false, bands }).bands;
  });
  return Object.fromEntries(bands.map((fc) => [fc, Object.fromEntries(METRICS.map((m) => [m, mean(found.map((f) => f[fc][m]))]))]));
}

const raw = await readFile(process.argv[2]);
const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const measure = (s, r) => analyse(Float64Array.from(samples.subarray((s * 135 + r) * N, (s * 135 + r + 1) * N)), 48000, { bands }).bands;
const target = fitMicrophones.map((r) => measure(0, r));

// Bands are independent, so one trace per absorption value scores all of them.
let best = { cost: Infinity };
for (const scatter of [0.1, 0.3, 0.6, 0.9]) {
  const alpha = OCTAVE_BANDS.map(() => 0);
  const cost = Object.fromEntries(bands.map((fc) => [fc, Infinity]));
  for (let a = 0.05; a <= 0.8; a *= 1.15) {
    const p = fitMicrophones.map((r) => predict(0, r, a, scatter, 8000, 8));
    for (const fc of bands) {
      const e = p.reduce((t, q, i) => t + METRICS.reduce((u, m) => u + (diff(m, q[fc][m], target[i][fc][m]) / bounds[m]) ** 2, 0), 0);
      if (e < cost[fc]) (cost[fc] = e), (alpha[OCTAVE_BANDS.indexOf(fc)] = a);
    }
  }
  const total = bands.reduce((t, fc) => t + cost[fc], 0);
  console.log(`scattering ${scatter}: cost ${total.toFixed(1)}, absorption ${bands.map((fc) => alpha[OCTAVE_BANDS.indexOf(fc)].toFixed(2)).join(', ')}`);
  // Unscored bands take the nearest fitted value: their sound leaks through the octave filters.
  alpha.fill(alpha[2], 0, 2).fill(alpha[4], 5);
  if (total < best.cost) best = { cost: total, alpha, scatter };
}

const pairs = [0, 1].flatMap((s) => room.microphones.map((_, r) => [s, r])).filter(([s, r]) => s === 1 || !fitMicrophones.includes(r));
const rows = pairs.map(([s, r]) => ({ s, r, p: predict(s, r, best.alpha, best.scatter, 20000, 8), q: measure(s, r) }));
await writeFile(new URL('./flair-predictions.json', import.meta.url), JSON.stringify({ alpha: best.alpha, scatter: best.scatter, rows: rows.map(({ s, r, p }) => ({ s, r, p })) }) + '\n');
for (const m of METRICS) {
  const show = (v) => (m === 'c80' ? `${v.toFixed(2)} dB` : `${(100 * v).toFixed(1)} %`);
  const missing = rows.flatMap(({ q }) => bands.filter((fc) => !Number.isFinite(q[fc][m]))).length;
  const reuse = Object.fromEntries(bands.map((fc) => [fc, mean(target.map((t) => t[fc][m]))]));
  const error = (value, only = rows) => mean(only.flatMap((x) => bands.map((fc) => diff(m, value(x, fc), x.q[fc][m])).filter(Number.isFinite)));
  const e = error((x, fc) => x.p[fc][m]);
  const base = error((_, fc) => reuse[fc]);
  const by = [0, 1].map((s) => show(error((x, fc) => x.p[fc][m], rows.filter((x) => x.s === s)))).join(' and ');
  console.log(`${m}: error ${show(e)} (speakers ${by}), bound ${show(bounds[m])}: ${e <= bounds[m] ? 'MET' : 'NOT MET'} | reuse ${show(base)}, half of it: ${e <= base / 2 ? 'MET' : 'NOT MET'} | unmeasurable ${missing}`);
  console.log(`   mean predicted/measured ${bands.map((fc) => `${fc}: ${mean(rows.map((x) => x.p[fc][m])).toFixed(2)}/${mean(rows.map((x) => x.q[fc][m]).filter(Number.isFinite)).toFixed(2)}`).join('  ')}`);
}
