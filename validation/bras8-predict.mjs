// Predict BRAS scene 8 from published geometry, positions and materials, without reading a
// recording. usage: node validation/bras8-predict.mjs <_csv folder> <material set> <door 1|3>
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeCave, volume } from '../src/generate.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';

const [CSV, set, door] = process.argv.slice(2);
const { bands } = JSON.parse(await readFile(new URL('./bras8.json', import.meta.url), 'utf8'));
const METRICS = ['t20', 'edt', 'c80'];
const OX = 6.5;
const OY = 6.4;
const HEIGHT = 2.74;
const PASSAGE = 2.19;
const BEAM = 2.28;
const line = (x, xa, ya, xb, yb) => ya + ((yb - ya) * (x - xa)) / (xb - xa);
const inLab = (x, y) => x > -6.25 && x < 0 && y > -3.65 && y < line(x, -6.25, 3.09, 0, 2.56);
const inChamber = (x, y) => x > 0.57 && x < 6.1 && y > -6.16 && y < line(x, 0.57, 2.41, 6.1, 1.9);
const inPassage = (x, y) => x >= 0 && x <= 0.57 && y > -1.49 && y < -0.02;
const beam = (x, y) => (y > 0.5 && y < 0.93) || (x > 0.57 && y > -3.91 && y < -3.48);

function rooms() {
  const cell = 0.05;
  const w = Math.ceil(12.9 / cell);
  const h = Math.ceil(9.8 / cell);
  const solid = new Uint8Array(w * h).fill(1);
  const ceil = new Float32Array(w * h).fill(HEIGHT);
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const x = (i + 0.5) * cell - OX;
      const y = (j + 0.5) * cell - OY;
      if (inLab(x, y) || inChamber(x, y) || inPassage(x, y)) solid[j * w + i] = 0;
      if (x > 0 && x < 0.57) ceil[j * w + i] = PASSAGE;
      else if (beam(x, y)) ceil[j * w + i] = BEAM;
    }
  }
  return makeCave({ w, h, cell, solid, ceil });
}

/** Box standing on the floor from the middle of one end to the middle of the other. */
function panel(xa, ya, xb, yb, thickness, z1, material) {
  return {
    x: (xa + xb) / 2 + OX, y: (ya + yb) / 2 + OY, hx: Math.hypot(xb - xa, yb - ya) / 2, hy: thickness / 2,
    angle: Math.atan2(yb - ya, xb - xa), z0: -0.01, z1, material,
  };
}

async function material(name) {
  const rows = (await readFile(join(CSV, set, `mat_scene08_${name}.csv`), 'utf8')).trim().split('\n').map((l) => l.split(',').map(Number));
  const octave = (row) => OCTAVE_BANDS.map((fc) => {
    const k = rows[0].indexOf(fc);
    return (row[k - 1] + row[k] + row[k + 1]) / 3;
  });
  return { alpha: octave(rows[1]), scatter: octave(rows[2]) };
}

const angle = (door === '1' ? 4.1 : 30.4) * (Math.PI / 180);
const cave = rooms();
const m = Object.fromEntries(await Promise.all(['absorber', 'concrete', 'paintedConcrete', 'tablesEquipment'].map(async (n) => [n, await material(n)])));
const LS = { LS1: [1.5, -2.225, 0.773, 1.073], LS2: [-1.77, -2.28, 0.723, 1.023] };
const MP = { MP3: [-1.205, 0.68], MP4: [-4.35, 0.695] };
const pairs = {};
const single = {};
for (const [l, [lx, ly, mid, high]] of Object.entries(LS)) {
  for (const [p, [mx, my]] of Object.entries(MP)) {
    const key = `DoorAngle${door}_${l}_${p}`;
    pairs[key] = {};
    single[key] = {};
    for (const fc of bands) {
      const b = OCTAVE_BANDS.indexOf(fc);
      const s = Object.fromEntries(Object.entries(m).map(([n, v]) => [n, surface(v.alpha, v.scatter[b])]));
      const byRoom = (gx) => (gx - OX > 0.56 ? s.paintedConcrete : s.concrete);
      const boxes = [
        panel(-6.15, -3.335, -4.52, -3.335, 0.57, 1.1, s.tablesEquipment),
        panel(-2.8, -3.205, -0.01, -3.205, 0.81, 1.1, s.tablesEquipment),
        panel(-0.91, -2.39, -0.01, -2.39, 0.82, 1.1, s.tablesEquipment),
        panel(-6.085, 2.605, -4.465, 2.435, 0.89, 1.1, s.tablesEquipment),
        panel(-1.71, 2.16, -0.085, 2.05, 0.9, 1.1, s.tablesEquipment),
        panel(-5.39, -0.09, -5.39, 1.48, 0.1, 1.0, s.absorber),
        panel(-5.3, 1.56, -4.37, 1.93, 0.1, 1.0, s.absorber),
        panel(-4.4, 2.02, -3.535, 2.515, 0.1, 1.0, s.absorber),
        panel(-3.51, 2.51, -2.51, 2.51, 0.1, 1.0, s.absorber),
        panel(-2.43, 2.49, -1.82, 1.7, 0.1, 1.0, s.absorber),
        panel(0.6, 0, 0.6 + 1.5 * Math.sin(angle), -1.5 * Math.cos(angle), 0.06, 2.22, s.paintedConcrete),
      ];
      const trace = traceEnergy(cave, { x: lx + OX, y: ly + OY, z: fc < 2000 ? mid : high }, { x: mx + OX, y: my + OY, z: 1.235 }, {
        rays: 60000, seed: 1, maxTime: 5, micRadius: 0.35, temperature: 18.2, humidity: 47.6, boxes,
        materials: { wall: byRoom, ceiling: byRoom, floor: byRoom },
      });
      const runs = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => {
        const ir = synthesizeIR(trace, { seed, mono: true });
        const a = analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands[fc];
        return METRICS.map((k) => Number(a[k].toFixed(4)));
      });
      pairs[key][fc] = Object.fromEntries(METRICS.map((k, i) => [k, Number((runs.reduce((a, r) => a + r[i], 0) / runs.length).toFixed(4))]));
      single[key][fc] = runs;
    }
    console.log(set, key, `V ${volume(cave).toFixed(0)}`, bands.map((fc) => `${fc}: T ${pairs[key][fc].t20.toFixed(2)} EDT ${pairs[key][fc].edt.toFixed(2)} C80 ${pairs[key][fc].c80.toFixed(1)}`).join(' | '));
  }
}
await writeFile(new URL(`./bras8-predictions-${set}-${door}.json`, import.meta.url), JSON.stringify({ pairs, single }) + '\n');
