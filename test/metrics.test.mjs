import test from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32, gaussian } from '../src/rng.mjs';
import { analyse, analyseBand, octaveBand } from '../src/metrics.mjs';
import { decodeWav, encodeWav } from '../src/wav.mjs';

const SR = 48000;

// Gaussian noise under an exponential energy envelope with reverberation time T.
function noiseDecay({ T, seconds, noiseDb = -Infinity, seed = 1, sr = SR }) {
  const rng = mulberry32(seed);
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  const k = 13.815511 / T;
  const floorPower = Math.pow(10, noiseDb / 10);
  // Independent additive noise: powers add, so amplitude is sqrt(signal power + floor power).
  for (let i = 0; i < n; i++) {
    x[i] = gaussian(rng) * Math.sqrt(Math.exp((-k * i) / sr) + floorPower);
  }
  return x;
}

// Random-sign samples with an exactly exponential energy envelope: no statistical scatter.
function deterministicDecay({ T, seconds, sr = SR }) {
  const rng = mulberry32(9);
  const n = Math.round(seconds * sr);
  const x = new Float32Array(n);
  const k = 13.815511 / T;
  for (let i = 0; i < n; i++) x[i] = (rng() < 0.5 ? -1 : 1) * Math.exp((-k * i) / sr / 2);
  return x;
}

test('T30 and EDT recover a known exponential decay within 3%', () => {
  for (const T of [0.6, 1.0, 3.0]) {
    const m = analyseBand(noiseDecay({ T, seconds: T * 1.6 + 0.5 }), SR);
    assert.ok(Math.abs(m.t30 / T - 1) < 0.03, `T30 ${m.t30} vs ${T}`);
    assert.ok(Math.abs(m.t20 / T - 1) < 0.04, `T20 ${m.t20} vs ${T}`);
    assert.ok(Math.abs(m.edt / T - 1) < 0.08, `EDT ${m.edt} vs ${T}`);
  }
});

test('band analysis of broadband decaying noise returns T30 in every band', () => {
  const T = 1.5;
  const r = analyse(noiseDecay({ T, seconds: 3.5, seed: 4 }), SR);
  for (const fc of [250, 500, 1000, 2000, 4000]) {
    assert.ok(Math.abs(r.bands[fc].t30 / T - 1) < 0.08, `band ${fc}: ${r.bands[fc].t30}`);
  }
});

test('C80, C50, D50 and Ts match closed-form values for an exponential decay', () => {
  const T = 1.2;
  const m = analyseBand(deterministicDecay({ T, seconds: 4 }), SR);
  const k = 13.815511 / T;
  const c = (ms) => 10 * Math.log10(Math.exp(k * (ms / 1000)) - 1);
  assert.ok(Math.abs(m.c80 - c(80)) < 0.2, `C80 ${m.c80} vs ${c(80)}`);
  assert.ok(Math.abs(m.c50 - c(50)) < 0.2, `C50 ${m.c50} vs ${c(50)}`);
  assert.ok(Math.abs(m.d50 - (1 - Math.exp(-k * 0.05))) < 0.01);
  assert.ok(Math.abs(m.ts - 1 / k) < 0.003, `Ts ${m.ts} vs ${1 / k}`);
});

test('a -50 dB noise floor does not move T30 more than 3%', () => {
  const T = 1.0;
  const clean = analyseBand(noiseDecay({ T, seconds: 3, seed: 2 }), SR);
  const noisy = analyseBand(noiseDecay({ T, seconds: 3, seed: 2, noiseDb: -50 }), SR);
  assert.ok(Math.abs(noisy.t30 / clean.t30 - 1) < 0.03, `noisy ${noisy.t30} vs clean ${clean.t30}`);
});

test('noise subtraction keeps T20 within 1% at a -36 dB floor; without it the error exceeds 3%', () => {
  const T = 1.0;
  let withSub = 0;
  let without = 0;
  const seeds = [1, 2, 3, 4, 5, 6];
  for (const seed of seeds) {
    const clean = analyseBand(noiseDecay({ T, seconds: 3, seed }), SR).t20;
    const x = noiseDecay({ T, seconds: 3, seed, noiseDb: -36 });
    withSub += Math.abs(analyseBand(x, SR).t20 / clean - 1) / seeds.length;
    without += Math.abs(analyseBand(x, SR, { subtractNoise: false }).t20 / clean - 1) / seeds.length;
  }
  assert.ok(withSub < 0.01, `with subtraction mean error ${withSub}`);
  assert.ok(without > 0.03, `control should be biased, mean error ${without}`);
});

test('without truncation a -30 dB noise floor biases T30 high; with it the bias is small', () => {
  // Control: a plain Schroeder integral over the noisy tail overestimates T30 badly.
  const T = 1.0;
  const x = noiseDecay({ T, seconds: 3, seed: 2, noiseDb: -30 });
  const e = Float64Array.from(x, (v) => v * v);
  const curve = new Float64Array(e.length);
  let acc = 0;
  for (let i = e.length - 1; i >= 0; i--) curve[i] = acc += e[i];
  const db = Array.from(curve, (v) => 10 * Math.log10(v / curve[0]));
  const i5 = db.findIndex((v) => v <= -5);
  const i25 = db.findIndex((v) => v <= -25);
  const naiveT20 = (60 * (i25 - i5)) / (20 * SR);
  assert.ok(naiveT20 > 1.1 * T, `control should be biased, got ${naiveT20}`);
  const m = analyseBand(x, SR);
  assert.equal(m.t30, null, 'only 30 dB of range: T30 must be refused');
  assert.ok(Math.abs(m.t20 / T - 1) < 0.1 || m.t20 === null);
});

test('an empty 10 ms window inside a noise-free echogram is not mistaken for the noise floor', () => {
  // Shape of a sparse simulated echogram at 1 kHz: arrivals stop for 25 ms at 150 ms, the
  // decay continues, and exact zeros follow once every ray has died.
  const sr = 1000;
  const T = 1.6;
  for (const seed of [1, 2, 3]) {
    const rng = mulberry32(seed);
    const x = new Float64Array(3400);
    const k = 13.815511 / T;
    for (let i = 1; i < 2100; i++) x[i] = 0.2 * gaussian(rng) * Math.exp((-k * i) / sr / 2);
    x[0] = 1;
    x.fill(0, 150, 175);
    const m = analyseBand(x, sr);
    assert.ok(m.t30 !== null, `seed ${seed}: T30 refused`);
    assert.ok(Math.abs(m.t30 / T - 1) < 0.08, `seed ${seed}: T30 ${m.t30} vs ${T}`);
  }
});

test('octave filter passes its own band and rejects an octave away', () => {
  const n = SR;
  const tone = (f) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * f * i) / SR));
  const rms = (a) => Math.sqrt(a.slice(n / 2).reduce((s, v) => s + v * v, 0) / (n / 2));
  const inBand = rms(octaveBand(tone(1000), SR, 1000));
  const lower = rms(octaveBand(tone(500), SR, 1000));
  const upper = rms(octaveBand(tone(2000), SR, 1000));
  assert.ok(inBand > 0.7 && inBand < 0.71, `in-band rms ${inBand}`);
  // ISO 61260 class 1 requires >= 18 dB at half/double the centre frequency.
  assert.ok(20 * Math.log10(inBand / lower) > 18);
  assert.ok(20 * Math.log10(inBand / upper) > 18);
});

test('WAV round trips preserve samples', () => {
  const rng = mulberry32(3);
  const a = Float32Array.from({ length: 500 }, () => rng() * 1.8 - 0.9);
  const b = Float32Array.from({ length: 500 }, () => rng() * 1.8 - 0.9);
  for (const opt of [{ bits: 16 }, { bits: 24 }, { bits: 32, float: true }]) {
    const wav = decodeWav(encodeWav({ sampleRate: 44100, channels: [a, b] }, opt));
    assert.equal(wav.sampleRate, 44100);
    assert.equal(wav.channels.length, 2);
    const tol = opt.bits === 16 ? 1 / 32768 : opt.bits === 24 ? 1 / 8388608 : 0;
    for (let i = 0; i < a.length; i++) {
      assert.ok(Math.abs(wav.channels[0][i] - a[i]) <= tol + 1e-7);
      assert.ok(Math.abs(wav.channels[1][i] - b[i]) <= tol + 1e-7);
    }
  }
});

test('WAV decoder skips odd-sized chunks and reads WAVE_FORMAT_EXTENSIBLE', () => {
  const pcm = encodeWav({ sampleRate: 48000, channels: [Float32Array.from([0.5, -0.5, 0.25])] }, { bits: 16 });
  const dataBody = pcm.slice(44);
  const list = new Uint8Array([...'LIST'].map((c) => c.charCodeAt(0)).concat([3, 0, 0, 0, 1, 2, 3, 0]));
  const fmt = new Uint8Array(8 + 40);
  const dv = new DataView(fmt.buffer);
  [...'fmt '].forEach((c, i) => (fmt[i] = c.charCodeAt(0)));
  dv.setUint32(4, 40, true);
  dv.setUint16(8, 0xfffe, true);
  dv.setUint16(10, 1, true);
  dv.setUint32(12, 48000, true);
  dv.setUint32(16, 96000, true);
  dv.setUint16(20, 2, true);
  dv.setUint16(22, 16, true);
  dv.setUint16(24, 22, true);
  dv.setUint16(32, 1, true); // sub-format PCM
  const dataHdr = new Uint8Array(8);
  [...'data'].forEach((c, i) => (dataHdr[i] = c.charCodeAt(0)));
  new DataView(dataHdr.buffer).setUint32(4, dataBody.length, true);
  const riff = new Uint8Array(12);
  [...'RIFF'].forEach((c, i) => (riff[i] = c.charCodeAt(0)));
  [...'WAVE'].forEach((c, i) => (riff[8 + i] = c.charCodeAt(0)));
  const file = Uint8Array.from([...riff, ...list, ...fmt, ...dataHdr, ...dataBody]);
  const wav = decodeWav(file);
  assert.equal(wav.sampleRate, 48000);
  assert.ok(Math.abs(wav.channels[0][0] - 0.5) < 1e-4);
  assert.ok(Math.abs(wav.channels[0][1] + 0.5) < 1e-4);
});
