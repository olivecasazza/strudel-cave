// York Minster Chapter House: model and predictions. Rules in york.json.
// usage: node validation/york.mjs check | published | fitted <CA-MRIR-YM-CH folder>
// `fitted` reads one recording, that of fitPair.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { makeMesh } from '../src/mesh.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';
import { decodeWav } from '../src/wav.mjs';

const METRICS = ['t20', 'edt', 'c80'];
// Dot centres in pixels of figure 1 (3692 px wide); the 15 m scale bar is 763.5 px long.
const PIXELS = {
  S1: [1855, 817.5], S2: [1599.7, 791.7],
  R01: [1689.9, 1017.3], R02: [1599.7, 791.7], R03: [1607.7, 606.9], R04: [1766.9, 485.1], R05: [1528.5, 449.8], R06: [1412.2, 613.6],
  R07: [1484.4, 908.3], R08: [1568.4, 1120], R09: [1360.3, 988.4], R10: [1249.3, 756.5], R11: [1855, 817.5],
};
const PAIRS = [['S1', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], ['S2', [1, 4, 5, 6, 8, 9, 10, 11]]].flatMap(([s, rs]) => rs.map((r) => `${s}_R${String(r).padStart(2, '0')}`));

/** Metres from the centre, x towards source 1, which stands on the axis of symmetry. */
function place(id) {
  const [cx, cy] = PIXELS.S2;
  const axis = Math.atan2(PIXELS.S1[1] - cy, PIXELS.S1[0] - cx);
  const dx = ((PIXELS[id][0] - cx) * 15) / 763.5;
  const dy = ((PIXELS[id][1] - cy) * 15) / 763.5;
  return { x: dx * Math.cos(axis) + dy * Math.sin(axis), y: dy * Math.cos(axis) - dx * Math.sin(axis), z: id[0] === 'S' ? 1.5 : 1.2 };
}

// Table 3 of the article: absorption 125 Hz to 4 kHz, scattering, area in m2.
const TABLE = {
  limestone: [[0.02, 0.02, 0.03, 0.04, 0.05, 0.05], 0.05, 686.8],
  glass: [[0.25, 0.2, 0.14, 0.1, 0.05, 0.05], 0.15, 384],
  vault: [[0.16, 0.16, 0.16, 0.17, 0.24, 0.24], 0.35, 321],
  floor: [[0.01, 0.01, 0.01, 0.02, 0.02, 0.02], 0.05, 240],
  nerves: [[0.03, 0.04, 0.05, 0.05, 0.065, 0.065], 0.15, 131],
  canopies: [[0.03, 0.04, 0.05, 0.05, 0.065, 0.065], 0.45, 139.4],
  columns: [[0.01, 0.01, 0.01, 0.02, 0.02, 0.02], 0.35, 113.6],
  doors: [[0.14, 0.1, 0.06, 0.08, 0.1, 0.1], 0.2, 8.8],
};
// Windows are glass with stone nerves; the stalls are wall, columns and door in one plane.
const PARTS = { floor: ['floor'], vault: ['vault'], canopies: ['canopies'], window: ['glass', 'nerves'], stone: ['limestone'], stalls: ['limestone', 'columns', 'doors'] };

const FLOOR_FLATS = 17.02; // 240 m2 floor
const WALL_FLATS = 18.47; // 19.2 m between windows, less the piers: gives the published 5280 m3
const CANOPY = 2.9;
const SILL = 4.1;
const SPRING = 12.8;
const APEX = 18.5;
const TOP = 20.3;
const WINDOW = 5.5;

function chapterHouse() {
  const positions = [];
  const surfaces = [];
  const area = {};
  const tri = (name, a, b, c) => {
    positions.push(...a, ...b, ...c);
    surfaces.push(name);
    const u = b.map((v, k) => v - a[k]);
    const w = c.map((v, k) => v - a[k]);
    area[name] = (area[name] ?? 0) + Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
  };
  const quad = (name, a, b, c, d) => { tri(name, a, b, c); tri(name, a, c, d); };
  const half = (flats) => (flats / 2) * Math.tan(Math.PI / 8);
  const arch = (u) => Math.sqrt(1 - (1 - u) ** 2);
  let volume = 0;
  for (let side = 0; side < 8; side++) {
    const t = (side * Math.PI) / 4;
    // A point of this side: across it by s, at a distance d from the centre.
    const at = (d, s, z) => [d * Math.cos(t) - s * Math.sin(t), d * Math.sin(t) + s * Math.cos(t), z];
    const [d0, h0, d1, h1] = [FLOOR_FLATS / 2, half(FLOOR_FLATS), WALL_FLATS / 2, half(WALL_FLATS)];
    tri('floor', [0, 0, 0], at(d0, -h0, 0), at(d0, h0, 0));
    quad('stalls', at(d0, -h0, 0), at(d0, h0, 0), at(d0, h0, CANOPY), at(d0, -h0, CANOPY));
    quad('canopies', at(d0, -h0, CANOPY), at(d0, h0, CANOPY), at(d0, h0, SILL), at(d0, -h0, SILL));
    quad('stone', at(d0, -h0, SILL), at(d0, h0, SILL), at(d1, h1, SILL), at(d1, -h1, SILL));
    const vaultEdge = (s) => SPRING + (APEX - SPRING) * arch(1 - Math.abs(s) / h1);
    const windowEdge = (s) => Math.min(vaultEdge(s), SPRING + (APEX - SPRING) * arch(Math.max(0, 1 - Math.abs(s) / (WINDOW / 2))));
    // The entrance side has blank stone tracery instead of a window.
    const glazed = side === 4 ? 'stone' : 'window';
    const N = 32;
    const across = [...Array(N + 1).keys()].map((i) => h1 * ((2 * i) / N - 1));
    across.push(-WINDOW / 2, WINDOW / 2);
    across.sort((p, q) => p - q);
    for (let i = 0; i + 1 < across.length; i++) {
      const [a, b] = [across[i], across[i + 1]];
      if (Math.abs((a + b) / 2) < WINDOW / 2) {
        quad(glazed, at(d1, a, SILL), at(d1, b, SILL), at(d1, b, windowEdge(b)), at(d1, a, windowEdge(a)));
        quad('stone', at(d1, a, windowEdge(a)), at(d1, b, windowEdge(b)), at(d1, b, vaultEdge(b)), at(d1, a, vaultEdge(a)));
      } else quad('stone', at(d1, a, SILL), at(d1, b, SILL), at(d1, b, vaultEdge(b)), at(d1, a, vaultEdge(a)));
    }
    // Vault web between the rib from each corner and the ridge from the window apex.
    const M = 12;
    const z = (r, s) => {
      const u = 1 - Math.abs(s);
      return (SPRING + (TOP - SPRING) * arch(r)) * (1 - arch(u)) + (APEX + (TOP - APEX) * arch(r)) * arch(u);
    };
    const web = (r, s) => at(d1 * (1 - r), h1 * (1 - r) * s, z(r, s));
    for (let i = 0; i < M; i++) {
      for (let k = 0; k + 1 < across.length; k++) {
        const [a, b] = [across[k] / h1, across[k + 1] / h1];
        quad('vault', web(i / M, a), web(i / M, b), web((i + 1) / M, b), web((i + 1) / M, a));
        const rm = (i + 0.5) / M;
        volume += (z(rm, (a + b) / 2) - SILL) * d1 * h1 * (1 - rm) * (b - a) / M;
      }
    }
    volume += d0 * h0 * SILL;
  }
  return { mesh: makeMesh({ positions, surfaces }), area, volume };
}

/** Surfaces with the published absorption area, times a factor per band. */
function materials(area, factor = OCTAVE_BANDS.map(() => 1)) {
  const stone = TABLE.limestone[2] / (area.stone + area.stalls - TABLE.columns[2] - TABLE.doors[2]);
  return Object.fromEntries(Object.entries(PARTS).map(([part, names]) => {
    const own = names.map((n) => (n === 'limestone' ? (part === 'stone' ? area.stone : area.stalls - TABLE.columns[2] - TABLE.doors[2]) * stone : TABLE[n][2]));
    const alpha = OCTAVE_BANDS.map((_, b) => Math.min(0.99, (factor[b] * names.reduce((sum, n, i) => sum + TABLE[n][0][Math.min(b, 5)] * own[i], 0)) / area[part]));
    const scatter = names.reduce((sum, n, i) => sum + TABLE[n][1] * own[i], 0) / own.reduce((a, b) => a + b);
    return [part, surface(alpha, scatter)];
  }));
}

function predict({ pair, factor, rays = 40000, bands }) {
  const { mesh, area } = chapterHouse();
  const [s, r] = pair.split('_');
  const trace = traceEnergy(mesh, place(s), place(r), { rays, seed: 1, maxTime: 6, micRadius: 0.5, temperature: 18, humidity: 60, materials: materials(area, factor) });
  const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => {
    const ir = synthesizeIR(trace, { seed, mono: true });
    const a = analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands;
    return bands.map((fc) => METRICS.map((k) => a[fc][k]));
  });
  const single = Object.fromEntries(bands.map((fc, b) => [fc, runs.map((run) => run[b].map((v) => Number(v.toFixed(4))))]));
  const mean = Object.fromEntries(bands.map((fc, b) => [fc, Object.fromEntries(METRICS.map((k, i) => [k, Number((runs.reduce((sum, run) => sum + run[b][i], 0) / runs.length).toFixed(4))]))]));
  return { mean, single, lost: trace.stats.escaped / rays, visible: trace.direct.visible };
}

const inWorker = (job) => new Promise((resolve, reject) => {
  const worker = new Worker(fileURLToPath(import.meta.url), { workerData: job });
  worker.once('message', resolve);
  worker.once('error', reject);
});

if (!isMainThread) parentPort.postMessage(predict(workerData));
else {
  const [mode, folder] = process.argv.slice(2);
  const { bands, fitPair } = JSON.parse(await readFile(new URL('./york.json', import.meta.url), 'utf8'));
  if (mode === 'check') {
    const { area, volume, mesh } = chapterHouse();
    console.log('volume', volume.toFixed(0), 'of 5280 m3; areas', JSON.stringify(Object.fromEntries(Object.entries(area).map(([k, v]) => [k, Math.round(v)]))), 'triangles', mesh.tri.length / 12);
    console.log('published: window 515, vault 321, floor 240, canopies 139, stone with stalls 809');
    for (const [k, m] of Object.entries(materials(area))) console.log(k, [...m.alpha].map((a) => a.toFixed(3)).join(' '), 'scattering', m.scatter.toFixed(2));
    for (const id of Object.keys(PIXELS)) console.log(id, Object.values(place(id)).map((v) => v.toFixed(2)).join(' '));
    const { lost, visible } = predict({ pair: fitPair, rays: 2000, bands });
    console.log('lost rays', lost, 'direct sound', visible);
  } else {
    let factor;
    let pairs = PAIRS;
    if (mode === 'fitted') {
      pairs = PAIRS.filter((p) => p !== fitPair);
      const [s, r] = fitPair.split('_');
      const wav = decodeWav(new Uint8Array(await readFile(join(folder, `MRIR_YM_${s}_DO_Sw_${r}_Bformat.wav`))));
      const target = analyse(wav.channels[0], wav.sampleRate).bands;
      factor = OCTAVE_BANDS.map(() => 1);
      // Air absorbs too, so the factor is found by repeated secant steps in 1 / T20.
      let last;
      for (let i = 0; i < 6; i++) {
        const { mean } = await inWorker({ pair: fitPair, factor, bands: OCTAVE_BANDS });
        const rate = OCTAVE_BANDS.map((fc) => 1 / mean[fc].t20);
        console.log(`fit ${i}`, OCTAVE_BANDS.map((fc, b) => `${fc}: x${factor[b].toFixed(3)} ${mean[fc].t20.toFixed(2)} of ${target[fc].t20.toFixed(2)} s`).join(' | '));
        if (i === 5 || bands.every((fc) => Math.abs(mean[fc].t20 / target[fc].t20 - 1) < 0.01)) break;
        const next = factor.map((f, b) => {
          const want = 1 / target[OCTAVE_BANDS[b]].t20;
          const slope = last && Math.abs(f - last.factor[b]) > 0.02 ? (rate[b] - last.rate[b]) / (f - last.factor[b]) : 0;
          const step = slope > 0 ? (want - rate[b]) / slope : f * (want / rate[b] - 1);
          return Math.max(0.05, f + Math.max(-f / 2, Math.min(f, step)));
        });
        last = { factor, rate };
        factor = next;
      }
    }
    const results = await Promise.all(pairs.map((pair) => inWorker({ pair, factor, bands })));
    const out = { ...(factor && { factor: factor.map((f) => Number(f.toFixed(4))) }), pairs: {}, single: {} };
    pairs.forEach((p, i) => { out.pairs[p] = results[i].mean; out.single[p] = results[i].single; });
    console.log('lost rays', Math.max(...results.map((r) => r.lost)));
    await writeFile(new URL(`./york-predictions-${mode}.json`, import.meta.url), JSON.stringify(out) + '\n');
  }
}
