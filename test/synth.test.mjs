import test from 'node:test';
import assert from 'node:assert/strict';
import { caveFromPredicate } from '../src/generate.mjs';
import { traceEnergy, echogramMetrics } from '../src/trace.mjs';
import { synthesizeIR, bandGainFir } from '../src/synth.mjs';
import { surface } from '../src/materials.mjs';
import { analyse, analyseBand, octaveBand, OCTAVE_BANDS } from '../src/metrics.mjs';
import { bandpass } from '../src/filters.mjs';

const cave = caveFromPredicate({
  width: 30,
  height: 20,
  cell: 0.5,
  ceiling: 5,
  inside: (x, y) => x > 5 && x < 25 && y > 5 && y < 15,
});
const SRC = { x: 8, y: 8, z: 1.7 };
const MIC = { x: 17, y: 11, z: 1.5 };

const SEEDS = [1, 2, 3, 4, 5, 6];
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const MID = [2, 3, 4, 5]; // 500 Hz to 4 kHz
const uniform = (alpha) => {
  const mat = surface(alpha, 1);
  return { wall: mat, ceiling: mat, floor: { 0: mat, 1: mat, 2: mat } };
};
const run = (materials) => {
  const trace = traceEnergy(cave, SRC, MIC, { rays: 12000, maxTime: 4, materials, air: false, seed: 2 });
  const irs = SEEDS.map((seed) => synthesizeIR(trace, { seed }));
  return { trace, irs, analysed: irs.map((ir) => analyse(ir.channels[0], ir.sampleRate, { truncate: false })) };
};

// Absorption rising smoothly with frequency, as rock and air do.
const materials = uniform([0.06, 0.08, 0.1, 0.12, 0.15, 0.19, 0.24]);
const { trace, irs, analysed } = run(materials);

// Largest difference over the mid bands between the mean of six responses and the echogram.
function worst(r) {
  const out = { t30: 0, edt: 0, c80: 0, ts: 0 };
  for (const b of MID) {
    const fc = OCTAVE_BANDS[b];
    const ref = echogramMetrics(r.trace, b, 'histL');
    const got = (k) => mean(r.analysed.map((a) => a.bands[fc][k]));
    out.t30 = Math.max(out.t30, Math.abs(got('t30') / ref.t30 - 1));
    out.edt = Math.max(out.edt, Math.abs(got('edt') / ref.edt - 1));
    out.c80 = Math.max(out.c80, Math.abs(got('c80') - ref.c80));
    out.ts = Math.max(out.ts, Math.abs(got('ts') - ref.ts));
  }
  return out;
}

test('with flat absorption the impulse response reproduces the echogram\'s decay, clarity and centre time', () => {
  const w = worst(run(uniform(0.15)));
  assert.ok(w.t30 < 0.02, `T30 ${w.t30}`);
  assert.ok(w.edt < 0.05, `EDT ${w.edt}`);
  assert.ok(w.c80 < 0.5, `C80 ${w.c80} dB`);
  assert.ok(w.ts < 0.006, `Ts ${w.ts} s`);
});

test('with absorption rising with frequency the mid bands stay within one JND of the echogram', () => {
  // Third-octave interpolation shifts each octave slightly toward its neighbours, and an octave
  // filter over a falling decay time reads the slower, lower part of the band.
  const w = worst({ trace, analysed });
  assert.ok(w.t30 < 0.05, `T30 ${w.t30}`);
  assert.ok(w.edt < 0.05, `EDT ${w.edt}`);
  assert.ok(w.c80 < 1, `C80 ${w.c80} dB`);
  assert.ok(w.ts < 0.01, `Ts ${w.ts} s`);
});

test('decay time changes gradually between octave centres, not in a step at the band edge', () => {
  // 1 kHz decays twice as fast as 500 Hz. Third-octave bands at 630 and 794 Hz lie between the
  // two centres: 630 Hz is inside the 500 Hz octave and 794 Hz inside the 1 kHz octave, so an
  // octave-stepped response would give them the decay times of those centres.
  const r = run(uniform([0.06, 0.06, 0.06, 0.12, 0.12, 0.12, 0.12]));
  const t30 = (fc) =>
    mean(r.irs.map((ir) => analyseBand(bandpass(ir.channels[0], ir.sampleRate, fc / 2 ** (1 / 6), fc * 2 ** (1 / 6)), ir.sampleRate, { truncate: false }).t30));
  const slow = echogramMetrics(r.trace, 2, 'histL').t30;
  const fast = echogramMetrics(r.trace, 3, 'histL').t30;
  assert.ok(slow / fast > 1.7, `echogram T30 ${slow} and ${fast}`);
  const at630 = t30(630);
  const at794 = t30(794);
  assert.ok(at630 < 0.9 * slow && at630 > 1.1 * fast, `630 Hz T30 ${at630}, between ${fast} and ${slow}`);
  assert.ok(at794 < 0.9 * slow && at794 > 1.1 * fast, `794 Hz T30 ${at794}, between ${fast} and ${slow}`);
  assert.ok(at630 > at794);
});

test('bands are shaped independently: 250 Hz outlasts 4 kHz by the echogram\'s ratio', () => {
  const t30 = (fc) => mean(analysed.map((a) => a.bands[fc].t30));
  const ratio = t30(250) / t30(4000);
  const expected = echogramMetrics(trace, 1, 'histL').t30 / echogramMetrics(trace, 5, 'histL').t30;
  assert.ok(expected > 2, `echogram ratio ${expected}`);
  // One shared envelope for all bands would give a ratio of 1.
  assert.ok(Math.abs(ratio / expected - 1) < 0.1, `IR ratio ${ratio} vs echogram ${expected}`);
});

test('band energies follow the white-impulse convention: echogram energy times bandwidth share', () => {
  const delta = new Float64Array(4800);
  delta[0] = 1;
  for (const b of MID) {
    const fc = OCTAVE_BANDS[b];
    // Energy an ideal impulse puts into this analysis band.
    const share = octaveBand(delta, 48000, fc).reduce((s, v) => s + v * v, 0);
    const errs = irs.map((ir) => {
      let e = 0;
      for (const v of octaveBand(ir.channels[0], ir.sampleRate, fc)) e += v * v;
      const ref = trace.histL[b].reduce((s, v) => s + v, 0) * ir.gain * ir.gain * share;
      return 10 * Math.log10(e / ref);
    });
    assert.ok(Math.abs(mean(errs)) < 1, `${fc} Hz: ${mean(errs)} dB`);
    // Without the bandwidth share the level would be off by 10 log10(share): 12 dB or more.
    assert.ok(Math.abs(10 * Math.log10(share)) > 8);
  }
});

test('the direct sound is the peak, lands at d/c, and is normalised to 1', () => {
  const ir = irs[0];
  let peak = 0;
  let at = 0;
  for (let i = 0; i < ir.channels[0].length; i++) {
    for (const ch of ir.channels) {
      if (Math.abs(ch[i]) > peak) {
        peak = Math.abs(ch[i]);
        at = i;
      }
    }
  }
  assert.ok(Math.abs(peak - 1) < 1e-6);
  assert.ok(Math.abs(at - (trace.direct.distance / 343) * ir.sampleRate) <= 1, `peak at ${at}`);
});

test('the direct-sound filter reproduces its band gains and is a pure impulse when they are equal', () => {
  const flat = bandGainFir([1, 1, 1, 1, 1, 1, 1], 48000);
  const mid = (flat.length - 1) / 2;
  assert.ok(Math.abs(flat[mid] - 1) < 1e-3);
  assert.ok(flat.every((v, i) => i === mid || Math.abs(v) < 1e-3));
  // -6 dB at 8 kHz relative to 1 kHz and below.
  const tilt = bandGainFir([1, 1, 1, 1, 0.84, 0.67, 0.5], 48000);
  const gainAt = (f) => {
    let re = 0;
    let im = 0;
    tilt.forEach((v, n) => {
      re += v * Math.cos((2 * Math.PI * f * n) / 48000);
      im -= v * Math.sin((2 * Math.PI * f * n) / 48000);
    });
    return Math.hypot(re, im);
  };
  assert.ok(Math.abs(gainAt(1000) - 1) < 0.03, `1 kHz gain ${gainAt(1000)}`);
  assert.ok(Math.abs(gainAt(8000) - 0.5) < 0.03, `8 kHz gain ${gainAt(8000)}`);
});

test('same seed is bit-identical; the late tail is decorrelated between ears', () => {
  const again = synthesizeIR(trace, { seed: 1 });
  assert.deepEqual(again.channels[0], irs[0].channels[0]);
  assert.notDeepEqual(irs[1].channels[0], irs[0].channels[0]);
  const ir = irs[0];
  const from = Math.round(0.3 * ir.sampleRate);
  const to = Math.round(1.0 * ir.sampleRate);
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = from; i < to; i++) {
    ll += ir.channels[0][i] ** 2;
    rr += ir.channels[1][i] ** 2;
    lr += ir.channels[0][i] * ir.channels[1][i];
  }
  assert.ok(Math.abs(lr / Math.sqrt(ll * rr)) < 0.1, `interaural correlation ${lr / Math.sqrt(ll * rr)}`);
});

test('a source to the left of the listener is louder in the left channel', () => {
  // Receiver faces +x (heading 0); +y is to its left.
  const t = traceEnergy(cave, { x: 15, y: 13, z: 1.6 }, { x: 15, y: 8, z: 1.6 }, {
    rays: 2000,
    maxTime: 0.5,
    materials,
    air: false,
  });
  assert.ok(t.direct.left > 0.99 && t.direct.right < 0.01, `weights ${t.direct.left} ${t.direct.right}`);
  const out = synthesizeIR(t, { seed: 1 });
  const k = Math.round(t.direct.time * out.sampleRate);
  const energy = (ch) => ch.slice(k - 8, k + 9).reduce((s, v) => s + v * v, 0);
  assert.ok(energy(out.channels[0]) > 10 * energy(out.channels[1]));
});
