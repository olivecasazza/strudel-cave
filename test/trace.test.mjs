import test from 'node:test';
import assert from 'node:assert/strict';
import { caveFromPredicate, volume, surfaceArea } from '../src/generate.mjs';
import { traceEnergy, echogramPressure, echogramMetrics } from '../src/trace.mjs';
import { uniformMaterials, airEnergyCoefficients, surface, FLOOR_SAND } from '../src/materials.mjs';
import { decayCurve, decayTime } from '../src/metrics.mjs';
import { mulberry32 } from '../src/rng.mjs';
import {
  eyring,
  sabine,
  boxFirstOrderDistances,
  boxChords,
  cylinderChords,
  diffuseDecayT60,
} from '../src/theory.mjs';

const BAND_1K = 3;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

// L-sized box with a 5 m margin of rock around it; origin of the box is at (5, 5).
function box(Lx, Ly, Lz) {
  return caveFromPredicate({
    width: Lx + 10,
    height: Ly + 10,
    cell: 0.5,
    ceiling: Lz,
    inside: (x, y) => x > 5 && x < 5 + Lx && y > 5 && y < 5 + Ly,
  });
}
const shoebox = () => box(20, 10, 5);
const SRC = { x: 8, y: 8, z: 1.7 };
const MIC = { x: 17, y: 11, z: 1.5 };

function t30Of(trace, band = BAND_1K) {
  return echogramMetrics(trace, band).t30;
}

// Mean T30 over several seeds; Monte Carlo scatter of one 6000-ray run is 1-5 %, so six seeds
// bring the mean to about 2 %.
function meanT30(cave, src, mic, opts, seeds = [1, 2, 3, 4, 5, 6]) {
  return mean(
    seeds.map((seed) => {
      const t = t30Of(traceEnergy(cave, src, mic, { rays: 6000, seed, air: false, ...opts }));
      assert.ok(t !== null, 'T30 refused: decay shorter than maxTime allows');
      return t;
    }),
  );
}

test('diffuse boxes match the exact Lambert renewal solution within 5%', () => {
  const rooms = [
    { name: 'cube', L: [10, 10, 10], src: { x: 8, y: 8, z: 3 }, mic: { x: 12, y: 11, z: 6 } },
    { name: '4:2:1', L: [20, 10, 5], src: SRC, mic: MIC },
  ];
  for (const room of rooms) {
    const chords = boxChords(room.L, 200000, 7);
    for (const alpha of [0.05, 0.2, 0.5]) {
      const oracle = diffuseDecayT60(chords, alpha);
      const got = meanT30(box(...room.L), room.src, room.mic, {
        maxTime: Math.max(1.5, oracle * 1.8),
        materials: uniformMaterials(alpha, 1),
      });
      assert.ok(
        Math.abs(got / oracle - 1) < 0.05,
        `${room.name} alpha ${alpha}: T30 ${got.toFixed(3)} vs exact ${oracle.toFixed(3)}`,
      );
    }
  }
});

test('the exact solution is not Eyring: the oracle check rejects an Eyring-shaped tracer', () => {
  // Free-path variance puts the true decay between Eyring and Sabine; at alpha 0.5 the gap to
  // Eyring (8 %) exceeds the 5 % bound used above, so a tracer with fixed path lengths fails it.
  const L = [10, 10, 10];
  const V = 1000;
  const S = 600;
  const oracle = diffuseDecayT60(boxChords(L, 200000, 7), 0.5);
  assert.ok(oracle > eyring(V, S, 0.5) * 1.08, `${oracle} vs Eyring ${eyring(V, S, 0.5)}`);
  assert.ok(oracle < sabine(V, S, 0.5));
});

test('the oracle check rejects half the absorption', () => {
  const chords = boxChords([20, 10, 5], 200000, 7);
  const oracle = diffuseDecayT60(chords, 0.2);
  const got = meanT30(shoebox(), SRC, MIC, { maxTime: 3, materials: uniformMaterials(0.1, 1) }, [1]);
  assert.ok(Math.abs(got / oracle - 1) > 0.3, `${got} vs ${oracle}`);
});

test('rotated rectangle and cylinder match the exact solution for their shape', () => {
  const ang = Math.PI / 6;
  const rot = caveFromPredicate({
    width: 50,
    height: 50,
    cell: 0.5,
    ceiling: 8,
    inside: (x, y) => {
      const u = (x - 25) * Math.cos(ang) + (y - 25) * Math.sin(ang);
      const v = -(x - 25) * Math.sin(ang) + (y - 25) * Math.cos(ang);
      return Math.abs(u) < 12 && Math.abs(v) < 7;
    },
  });
  const cyl = caveFromPredicate({
    width: 40,
    height: 40,
    cell: 0.5,
    ceiling: 6,
    inside: (x, y) => Math.hypot(x - 20, y - 20) < 14,
  });
  const alpha = 0.2;
  const cases = [
    { name: 'rotated', cave: rot, V: 24 * 14 * 8, S: 2 * 24 * 14 + 2 * (24 + 14) * 8, chords: boxChords([24, 14, 8], 200000, 3), src: { x: 20, y: 20, z: 1.7 }, mic: { x: 28, y: 29, z: 1.5 } },
    { name: 'cylinder', cave: cyl, V: Math.PI * 196 * 6, S: 2 * Math.PI * 196 + 2 * Math.PI * 14 * 6, chords: cylinderChords(14, 6, 200000, 3), src: { x: 15, y: 20, z: 1.7 }, mic: { x: 25, y: 22, z: 1.5 } },
  ];
  for (const c of cases) {
    assert.ok(Math.abs(volume(c.cave) / c.V - 1) < 0.02, `${c.name} volume`);
    assert.ok(Math.abs(surfaceArea(c.cave) / c.S - 1) < 0.03, `${c.name} surface`);
    const oracle = diffuseDecayT60(c.chords, alpha);
    const trace = traceEnergy(c.cave, c.src, c.mic, {
      rays: 6000,
      maxTime: oracle * 2.2,
      materials: uniformMaterials(alpha, 1),
      air: false,
    });
    assert.equal(trace.stats.escaped, 0, `${c.name}: rays leaked`);
    const got = meanT30(c.cave, c.src, c.mic, { maxTime: oracle * 2.2, materials: uniformMaterials(alpha, 1) });
    assert.ok(Math.abs(got / oracle - 1) < 0.05, `${c.name}: T30 ${got.toFixed(3)} vs exact ${oracle.toFixed(3)}`);
  }
});

test('sinks: an end-wall sink catches the solid-angle fraction of first hits; all-wall sinks leave no reflections', () => {
  const L = [30, 6, 6];
  const cave = box(...L);
  const src = { x: 8, y: 8, z: 1.7 };
  const mic = { x: 22, y: 9, z: 1.5 };
  // Independent estimate of the fraction of isotropic rays whose first hit is the +x end wall,
  // or any vertical wall, by the slab method on the analytic box (source relative to the corner).
  const rng = mulberry32(11);
  const p0 = [src.x - 5, src.y - 5, src.z];
  let endHits = 0;
  let wallHits = 0;
  const N = 400000;
  for (let i = 0; i < N; i++) {
    const cz = 2 * rng() - 1;
    const ph = 2 * Math.PI * rng();
    const s = Math.sqrt(1 - cz * cz);
    const d = [s * Math.cos(ph), s * Math.sin(ph), cz];
    let tBest = Infinity;
    let axisBest = -1;
    for (let k = 0; k < 3; k++) {
      const t = d[k] > 0 ? (L[k] - p0[k]) / d[k] : -p0[k] / d[k];
      if (t > 0 && t < tBest) {
        tBest = t;
        axisBest = k;
      }
    }
    if (axisBest === 0 && d[0] > 0) endHits++;
    if (axisBest !== 2) wallHits++;
  }
  const expected = endHits / N;
  const rays = 20000;
  const base = { rays, maxTime: 0.5, maxBounces: 1, materials: uniformMaterials(0, 1), air: false };
  const t = traceEnergy(cave, src, mic, { ...base, sinks: [{ x0: 5 + L[0] - 0.01, x1: 100, y0: 0, y1: 100 }] });
  const got = t.stats.sunk / rays;
  const sigma = Math.sqrt((expected * (1 - expected)) / rays + (expected * (1 - expected)) / N);
  assert.ok(Math.abs(got - expected) < 4 * sigma, `sunk fraction ${got} vs solid angle ${expected} (sigma ${sigma})`);
  // Control: with no sink region nothing is removed.
  assert.equal(traceEnergy(cave, src, mic, base).stats.sunk, 0);
  // Sinks apply to wall hits only: with every wall sunk, the first-hit fraction on vertical walls
  // (not floor or ceiling) is removed.
  const all = traceEnergy(cave, src, mic, { ...base, sinks: [{ x0: -1, x1: 100, y0: -1, y1: 100 }] });
  const expectedAll = wallHits / N;
  const sigmaAll = Math.sqrt((expectedAll * (1 - expectedAll)) / rays + (expectedAll * (1 - expectedAll)) / N);
  assert.ok(
    Math.abs(all.stats.sunk / rays - expectedAll) < 4 * sigmaAll,
    `sunk ${all.stats.sunk / rays} vs vertical-wall fraction ${expectedAll}`,
  );
  assert.ok(Math.abs(expectedAll - expected) > 0.2, 'the two sink layouts must be distinguishable');
});

test('coupled chambers: a damped room opening into a live one decays with two slopes', () => {
  // Damped 6 x 6 m room (sand floor) and a live 20 x 16 m room, 4 m high, joined by a 1.5 m
  // gap through a 2 m rock wall. Source and receiver are in the damped room.
  const build = (open) => {
    const cave = caveFromPredicate({
      width: 38,
      height: 26,
      cell: 0.5,
      ceiling: 4,
      inside: (x, y) =>
        (x > 5 && x < 11 && y > 5 && y < 11) ||
        (x > 13 && x < 33 && y > 5 && y < 21) ||
        (open && x >= 11 && x <= 13 && y > 7.5 && y < 9),
    });
    for (let j = 0; j < cave.h; j++) {
      for (let i = 0; i < cave.w; i++) if ((i + 0.5) * cave.cell < 11) cave.floorMaterial[j * cave.w + i] = FLOOR_SAND;
    }
    return cave;
  };
  const rock = surface(0.03, 1);
  const materials = { wall: rock, ceiling: rock, floor: { 0: rock, [FLOOR_SAND]: surface(0.6, 1), 2: rock } };
  const slopes = (cave, src, mic) => {
    const t = traceEnergy(cave, src, mic, { rays: 6000, maxTime: 7, materials, air: false });
    assert.equal(t.stats.escaped, 0);
    const sr = 1 / t.binDt;
    const d = decayCurve(echogramPressure(t, BAND_1K), sr, { truncate: false, onset: t.direct.bin });
    return {
      early: decayTime(d.curveDb, sr, -1, -11),
      late: decayTime(d.curveDb, sr, -30, -45),
      t30: decayTime(d.curveDb, sr, -5, -35),
    };
  };
  const src = { x: 7, y: 7, z: 1.7 };
  const mic = { x: 9.5, y: 9.5, z: 1.5 };
  const coupled = slopes(build(true), src, mic);
  const closed = slopes(build(false), src, mic);
  const large = slopes(build(false), { x: 18, y: 9, z: 1.7 }, { x: 27, y: 16, z: 1.5 });

  // Closed, the damped room has one slope. Mean absorption (36 m2 at 0.6, 132 m2 at 0.03).
  const alphaSmall = (36 * 0.6 + 132 * 0.03) / 168;
  assert.ok(Math.abs(closed.late / closed.early - 1) < 0.3, `closed: early ${closed.early} late ${closed.late}`);
  assert.ok(Math.abs(closed.early / eyring(144, 168, alphaSmall) - 1) < 0.25, `closed early ${closed.early}`);
  // The live room alone follows its own exact solution.
  const exactLarge = diffuseDecayT60(boxChords([20, 16, 4], 200000, 9), 0.03);
  assert.ok(Math.abs(large.t30 / exactLarge - 1) < 0.08, `live room ${large.t30} vs ${exactLarge}`);
  // Coupled: the early decay is still the damped room's, and the late decay is the live room's,
  // bounded below by the live room with the gap treated as a perfect absorber.
  assert.ok(coupled.early < 1.4 * closed.early, `coupled early ${coupled.early} vs closed ${closed.early}`);
  assert.ok(coupled.late / coupled.early > 4, `coupled: early ${coupled.early} late ${coupled.late}`);
  const lower = eyring(1280, 928, (922 * 0.03 + 6) / 928);
  assert.ok(coupled.late > 0.9 * lower && coupled.late < 1.1 * exactLarge, `late ${coupled.late}, bounds ${lower}..${exactLarge}`);
  // Lundeby truncation reads the slow second slope as a noise floor and cuts it off, which is
  // why simulated echograms are analysed with truncate: false.
  const t = traceEnergy(build(true), src, mic, { rays: 6000, maxTime: 7, materials, air: false });
  const cut = decayCurve(echogramPressure(t, BAND_1K), 1 / t.binDt);
  assert.ok(cut.end < 0.5 * cut.energy.length, `truncated at ${cut.end} of ${cut.energy.length}`);
});

test('direct sound arrives at d/c and falls as 1/d^2', () => {
  const cave = shoebox();
  const opts = { rays: 10, maxTime: 0.2, materials: uniformMaterials(0.2, 1), air: false };
  const a = traceEnergy(cave, SRC, { x: 13, y: 8, z: 1.7 }, opts); // 5 m
  const b = traceEnergy(cave, SRC, { x: 18, y: 8, z: 1.7 }, opts); // 10 m
  assert.ok(a.direct.visible && b.direct.visible);
  const peakBin = (t) => t.hist[BAND_1K].indexOf(Math.max(...t.hist[BAND_1K]));
  assert.ok(Math.abs(peakBin(a) - Math.floor(5 / 343 / a.binDt)) <= 1);
  assert.ok(Math.abs(peakBin(b) - Math.floor(10 / 343 / b.binDt)) <= 1);
  const ratio = a.direct.energy[BAND_1K] / b.direct.energy[BAND_1K];
  assert.ok(Math.abs(ratio - 4) < 1e-9, `energy ratio ${ratio}`);
  // Control: cylindrical (2D) spreading would give a ratio of 2.
  assert.ok(Math.abs(ratio - 2) > 1);
  // Control: a wrong speed of sound moves the arrival by more than one bin.
  const slow = traceEnergy(cave, SRC, { x: 13, y: 8, z: 1.7 }, { ...opts, c: 300 });
  assert.ok(Math.abs(peakBin(slow) - peakBin(a)) > 1);
});

test('direct sound is blocked by a wall between source and receiver', () => {
  const split = caveFromPredicate({
    width: 30,
    height: 20,
    cell: 0.5,
    ceiling: 5,
    inside: (x, y) => x > 5 && x < 25 && y > 5 && y < 15 && !(x > 14.5 && x < 15.5 && y < 12),
  });
  const t = traceEnergy(split, { x: 8, y: 8, z: 1.7 }, { x: 22, y: 8, z: 1.7 }, { rays: 10, maxTime: 0.1 });
  assert.equal(t.direct.visible, false);
  const open = traceEnergy(split, { x: 8, y: 13.5, z: 1.7 }, { x: 22, y: 13.5, z: 1.7 }, { rays: 10, maxTime: 0.1 });
  assert.equal(open.direct.visible, true);
});

test('air absorption lowers the direct sound by exp(-m d) per band', () => {
  const cave = shoebox();
  const mic = { x: 22, y: 8, z: 1.7 };
  const on = traceEnergy(cave, SRC, mic, { rays: 10, maxTime: 0.2, materials: uniformMaterials(0.2, 1) });
  const off = traceEnergy(cave, SRC, mic, { rays: 10, maxTime: 0.2, materials: uniformMaterials(0.2, 1), air: false });
  const m = airEnergyCoefficients({ temperature: 20, humidity: 50 });
  for (let b = 0; b < 7; b++) {
    const got = on.direct.energy[b] / off.direct.energy[b];
    assert.ok(Math.abs(got / Math.exp(-m[b] * 14) - 1) < 1e-9, `band ${b}`);
  }
});

test('first-order reflections arrive at the image-source distances', () => {
  const cave = shoebox();
  const L = [20, 10, 5];
  const rel = (p) => ({ x: p.x - 5, y: p.y - 5, z: p.z });
  const times = (dims) => boxFirstOrderDistances(dims, rel(SRC), rel(MIC)).slice(1).map((d) => d / 343);
  const trace = traceEnergy(cave, SRC, MIC, {
    rays: 400000,
    maxTime: 0.12,
    micRadius: 0.3,
    maxBounces: 2,
    materials: uniformMaterials(0, 0),
    air: false,
  });
  const h = trace.hist[BAND_1K];
  const directBin = Math.floor(trace.direct.time / trace.binDt);
  const reflected = h.reduce((s, v, k) => s + (k === directBin ? 0 : v), 0);
  // Fraction of reflected energy not within a detection-sphere crossing time of any image time.
  const strayFraction = (ts) => {
    let stray = 0;
    for (let k = 0; k < h.length; k++) {
      if (k !== directBin && h[k] > 0 && !ts.some((t) => Math.abs((k + 0.5) * trace.binDt - t) <= 0.0016)) stray += h[k];
    }
    return stray / reflected;
  };
  const right = times(L);
  assert.ok(strayFraction(right) < 0.01, `stray ${strayFraction(right)}`);
  for (const t of right) {
    const k = Math.floor(t / trace.binDt);
    assert.ok(h[k - 1] + h[k] + h[k + 1] > 0, `no echo near ${(t * 1000).toFixed(1)} ms`);
  }
  // Control: image times of a box with every far wall moved must not describe this echogram.
  const wrong = strayFraction(times([26, 13, 7]));
  assert.ok(wrong > 0.1, `control stray ${wrong}`);
});

test('reciprocity: swapping source and receiver gives the same decay within 4%', () => {
  const opts = { maxTime: 3, materials: uniformMaterials(0.2, 1) };
  const seeds = [1, 2, 3, 4];
  const a = meanT30(shoebox(), SRC, MIC, opts, seeds);
  const b = meanT30(shoebox(), MIC, SRC, opts, seeds);
  assert.ok(Math.abs(a / b - 1) < 0.04, `${a} vs ${b}`);
});

test('same seed is bit-identical; doubling rays moves T30 under 3%', () => {
  const base = { rays: 4000, maxTime: 3, materials: uniformMaterials(0.2, 1), air: false };
  const a = traceEnergy(shoebox(), SRC, MIC, base);
  const b = traceEnergy(shoebox(), SRC, MIC, base);
  assert.deepEqual(a.hist, b.hist);
  const small = meanT30(shoebox(), SRC, MIC, { maxTime: 3, materials: uniformMaterials(0.2, 1) }, [1, 2, 3, 4]);
  const large = mean(
    [1, 2, 3, 4].map((seed) => t30Of(traceEnergy(shoebox(), SRC, MIC, { ...base, rays: 12000, seed }))),
  );
  assert.ok(Math.abs(large / small - 1) < 0.03, `${small} -> ${large}`);
});

test('air absorption dominates the 8 kHz decay as Eyring with the 4 m V term predicts', () => {
  const alpha = 0.02;
  const m = airEnergyCoefficients({ temperature: 20, humidity: 50 })[6];
  const T = eyring(1000, 700, alpha, m);
  const trace = traceEnergy(shoebox(), SRC, MIC, {
    rays: 5000,
    maxTime: 3,
    materials: uniformMaterials(alpha, 1),
  });
  const got = t30Of(trace, 6);
  assert.ok(Math.abs(got / T - 1) < 0.1, `8 kHz T30 ${got} vs ${T}`);
  // Control: ignoring air predicts several times the decay time.
  assert.ok(eyring(1000, 700, alpha) / got > 3);
});

test('rays stay inside the cave and positions in rock are rejected', () => {
  const cave = shoebox();
  assert.throws(() => traceEnergy(cave, { x: 1, y: 1, z: 1 }, MIC, { rays: 1 }), /source/);
  assert.throws(() => traceEnergy(cave, SRC, { x: 1, y: 1, z: 1 }, { rays: 1 }), /receiver/);
  const t = traceEnergy(cave, SRC, MIC, { rays: 3000, maxTime: 1, materials: uniformMaterials(0.2, 0.5) });
  assert.equal(t.stats.escaped, 0);
});
