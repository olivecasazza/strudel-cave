// Munich underground station (station.json), from the published 56-face model.
import { readFile } from 'node:fs/promises';
import { makeCave } from '../src/generate.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';

export const METRICS = ['t20', 'edt', 'c80'];
export const SOURCES = { S4: [22.28, 8.67, 2.57], S10: [22.05, 5.48, 2.57] };
export const RECEIVERS = { R1: [22.17, 7.08, 2.77], R2: [20, 4.7, 2.77], R3: [20.5, 10, 2.77], R4: [30, 5, 2.77], R5: [30, 10, 2.77] };
export const PAIRS = Object.keys(SOURCES).flatMap((s) => Object.keys(RECEIVERS).map((r) => `${s}_${r}`));

const CELL = 0.25;
const LENGTH = 119.77;
const WIDTH = 15.28;
const LOW = 5.316;
const HIGH = 8.63;
const PLATFORM = 1.17;
const inHall = (x) => x > 42.34 && x < 83.32;
// Ceiling panels of the high part; the gaps between them open to the upper floor.
const PANELS = [
  [42.34, 49.3, 0, 15.28], [49.3, 52.26, 0, 2.62], [49.3, 57.68, 2.62, 5.64], [49.3, 57.68, 9.9, 15.28],
  [57.68, 65.88, 2.62, 15.28], [59.95, 76.16, 0, 2.62], [65.88, 76.16, 12.64, 15.28], [76.16, 83.32, 0, 15.28],
];

function hall() {
  const w = Math.round(LENGTH / CELL) + 2;
  const h = Math.round(WIDTH / CELL) + 2;
  const solid = new Uint8Array(w * h).fill(1);
  const ceil = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      if (i > 0 && j > 0 && i < w - 1 && j < h - 1) solid[j * w + i] = 0;
      ceil[j * w + i] = inHall((i - 0.5) * CELL) ? HIGH : LOW;
    }
  }
  return makeCave({ w, h, cell: CELL, solid, ceil });
}

const cave = hall();
const at = ([x, y, z]) => ({ x: x + CELL, y: y + CELL, z });
const box = (x0, x1, y0, y1, z0, z1, material) => ({ x: (x0 + x1) / 2 + CELL, y: (y0 + y1) / 2 + CELL, hx: (x1 - x0) / 2, hy: (y1 - y0) / 2, z0, z1, material });

function opening(kind, gx, gy, z) {
  const x = gx - CELL;
  const y = gy - CELL;
  if (kind === 'wall') return (x < 0.1 && (y < 4.21 || y > 10.72)) || (x > LENGTH - 0.15 && (y < 4.337 || y > 11.07));
  return kind === 'ceiling' && z > HIGH - 0.1 && !PANELS.some(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
}

export async function loadAbsorption(file) {
  const out = {};
  for (const line of (await readFile(file, 'utf8')).split('\n')) {
    const [name, ...values] = line.split('#')[0].trim().split(/\s+/);
    if (values.length < 6 || name === 'frequencies') continue;
    const alpha = values.map(Number);
    // Seven values cover 125 Hz to 8 kHz; the shorter rows stop at 4 kHz, above the bands scored.
    out[name] = alpha.length === 7 ? alpha : [...alpha, alpha[5]];
  }
  return out;
}

/** Metrics of one pair: { [band]: { mean: {t20, edt, c80}, runs: [[t20, edt, c80], ...] } }. */
export function predict(pair, absorption, { rays, scatter = 0.1, trackBed = 'concrete_coarse', scale = OCTAVE_BANDS.map(() => 1), bands, runs = 8 }) {
  const m = Object.fromEntries(Object.entries(absorption).map(([n, a]) => [n, surface(a.map((v, b) => Math.min(0.99, v * scale[b])), scatter)]));
  const { concrete_painted: painted, concrete_terrazzo: terrazzo } = m;
  const boxes = [
    box(-1, LENGTH + 1, 3.448, 11.817, -0.01, PLATFORM, terrazzo),
    box(16.05, 19.3, 6.126, 9.157, PLATFORM, 9, terrazzo),
    ...[[7.55, 8.47], [24.75, 25.69], [32.95, 33.9]].map(([a, b]) => box(a, b, 7.28, 8.01, PLATFORM, 9, terrazzo)),
    box(27.14, 31.46, 7.61, 7.71, 1.98, 3.98, m.glass_window),
    box(19.71, 24.23, 7.63, 7.68, 3.41, 3.95, painted),
    box(20.9, 21.67, 7.68, 8.85, 4.18, 4.54, m.ceiling),
    box(30.87, 31.14, 4.35, 6.46, 3.74, 4.51, painted),
    box(30.87, 31.14, 8.89, 11, 3.74, 4.51, painted),
    box(59.93, 60.1, 9.07, 15.28, 4.85, 7.78, terrazzo),
    box(59.93, 60.1, 2.27, 6.33, 4.85, 7.78, terrazzo),
    ...Array.from({ length: 15 }, (_, k) => box(40.53 + k, 41.53 + k, 6.02, 9.27, PLATFORM, Math.min(HIGH, PLATFORM + ((k + 0.5) * 8.32) / 16.37), m.steel)),
  ];
  const [s, r] = pair.split('_');
  const trace = traceEnergy(cave, at(SOURCES[s]), at(RECEIVERS[r]), {
    rays, seed: 1, maxTime: 5, micRadius: 0.5, temperature: 14.2, humidity: 48.5, c: 331.3 + 0.606 * 14.2, boxes, sinks: [opening],
    materials: {
      wall: (x, y, z) => (z > LOW || x < 0.35 || x > LENGTH + 0.1 ? painted : m.acoustic_tile),
      ceiling: (x, y, z) => (z > LOW + 0.05 && z < HIGH - 0.05 ? painted : m.ceiling),
      floor: () => m[trackBed],
    },
  });
  const found = Array.from({ length: runs }, (_, k) => {
    const ir = synthesizeIR(trace, { seed: k + 1, mono: true });
    return analyse(ir.channels[0], ir.sampleRate, { truncate: false, bands }).bands;
  });
  return Object.fromEntries(bands.map((fc) => [fc, {
    mean: Object.fromEntries(METRICS.map((k) => [k, found.reduce((a, f) => a + f[fc][k], 0) / runs])),
    runs: found.map((f) => METRICS.map((k) => f[fc][k])),
  }]));
}
