import { mulberry32 } from './rng.mjs';
import { lowpass, highpass, bandpass } from './filters.mjs';
import { OCTAVE_BANDS } from './metrics.mjs';

// Synthesis bands: third octaves from 100 Hz to 10 kHz, plus everything below and above so the
// response has no spectral holes. `pos` is the band's place on the octave-band axis (0 = 125 Hz,
// 6 = 8 kHz); outside 88 Hz - 11.3 kHz the decay is that of the outermost traced band.
const SIXTH = 2 ** (1 / 6);
const SYNTH_BANDS = (() => {
  const top = OCTAVE_BANDS.length - 1;
  const bands = [];
  for (let k = -10; k <= 10; k++) {
    const fc = 1000 * 2 ** (k / 3);
    bands.push({ lo: fc / SIXTH, hi: fc * SIXTH, pos: Math.min(top, Math.max(0, Math.log2(fc / OCTAVE_BANDS[0]))) });
  }
  return [{ lo: 0, hi: bands[0].lo, pos: 0 }, ...bands, { lo: bands[bands.length - 1].hi, hi: Infinity, pos: top }];
})();

function bandFilter(x, sr, { lo, hi }) {
  if (lo === 0) return lowpass(x, sr, hi);
  if (hi === Infinity) return highpass(x, sr, lo);
  return bandpass(x, sr, lo, hi);
}

/**
 * Linear-phase FIR whose magnitude follows `gain[b]` at the octave-band centres, interpolated
 * linearly in gain over log frequency and held flat beyond the outer bands. Odd length, centre
 * tap at (taps - 1) / 2.
 */
export function bandGainFir(gain, sr, taps = 255) {
  const N = taps + 1;
  const mag = new Float64Array(N / 2 + 1);
  for (let k = 0; k <= N / 2; k++) {
    const f = (k * sr) / N;
    let g;
    if (f <= OCTAVE_BANDS[0]) g = gain[0];
    else if (f >= OCTAVE_BANDS[OCTAVE_BANDS.length - 1]) g = gain[gain.length - 1];
    else {
      let b = 0;
      while (OCTAVE_BANDS[b + 1] < f) b++;
      const t = Math.log(f / OCTAVE_BANDS[b]) / Math.log(OCTAVE_BANDS[b + 1] / OCTAVE_BANDS[b]);
      g = gain[b] * (1 - t) + gain[b + 1] * t;
    }
    mag[k] = g;
  }
  const h = new Float64Array(taps);
  const mid = (taps - 1) / 2;
  for (let n = 0; n < taps; n++) {
    const m = n - mid;
    let s = mag[0] + mag[N / 2] * Math.cos(Math.PI * m);
    for (let k = 1; k < N / 2; k++) s += 2 * mag[k] * Math.cos((2 * Math.PI * k * m) / N);
    // Hann window to suppress truncation ripple.
    h[n] = (s / N) * (0.5 + 0.5 * Math.cos((Math.PI * m) / (mid + 1)));
  }
  return h;
}

/**
 * Turn a traced echogram into a stereo impulse response.
 *
 * The trace carries unit source energy in every octave band; an impulse has energy proportional
 * to bandwidth, so white Gaussian noise is split into third-octave bands (each keeping its
 * bandwidth share of the variance) and each band is multiplied by sqrt(energy per sample).
 * A third-octave band's energy is the geometric interpolation, over log frequency, of the two
 * traced octave bands around it, so decay rate varies smoothly with frequency instead of in
 * octave steps. The direct sound is one impulse through a linear-phase filter matched to its
 * band energies. Left and right use independent noise and the trace's directional weights.
 *
 * Returns { sampleRate, channels: [Float32Array, Float32Array], gain } with peak 1; `gain` is
 * the factor applied to reach it. `mono: true` returns one omnidirectional channel instead.
 */
export function synthesizeIR(trace, { sampleRate = 48000, seed = 1, normalize = true, mono = false } = {}) {
  const sr = sampleRate;
  const nb = OCTAVE_BANDS.length;
  const perBin = Math.round(trace.binDt * sr);
  if (Math.abs(perBin - trace.binDt * sr) > 1e-9) throw new Error('sampleRate * binDt must be an integer');
  const n = trace.nbins * perBin;
  const rng = mulberry32(seed);
  const left = new Float64Array(n);
  const right = new Float64Array(n);
  const d = trace.direct;

  const wl = mono ? 1 : d.left;
  const wr = mono ? 1 : d.right;
  const outputs = mono
    ? [[left, trace.hist, 1]]
    : [
        [left, trace.histL, wl],
        [right, trace.histR, wr],
      ];
  for (const [out, hist, weight] of outputs) {
    // Reverberant energy per sample in each traced band: bin energy without the direct sound.
    const reverb = hist.map((h, b) => {
      const e = Float64Array.from(h, (v) => v / perBin);
      if (d.visible && d.bin < e.length) e[d.bin] = Math.max(0, e[d.bin] - (d.energy[b] * weight) / perBin);
      return e;
    });
    const noise = new Float64Array(n);
    const env = new Float64Array(trace.nbins + 1);
    for (const band of SYNTH_BANDS) {
      const b = Math.min(nb - 2, Math.floor(band.pos));
      const t = band.pos - b;
      // Every ray carries all bands, so the bands share their empty bins.
      for (let k = 0; k < trace.nbins; k++) env[k] = Math.pow(reverb[b][k], 1 - t) * Math.pow(reverb[b + 1][k], t);
      // Each band needs its own noise: one noise through overlapping filters partly cancels.
      // Unit-variance uniform noise; the narrow filter makes it Gaussian.
      for (let i = 0; i < n; i++) noise[i] = (rng() - 0.5) * 3.4641016151377544;
      const shaped = bandFilter(noise, sr, band);
      for (let i = 0; i < n; i++) {
        // Linear interpolation between bin centres.
        const pos = (i + 0.5) / perBin - 0.5;
        const k = Math.floor(pos);
        const f = pos - k;
        out[i] += shaped[i] * Math.sqrt((k < 0 ? 0 : env[k]) * (1 - f) + env[k + 1] * f);
      }
    }
  }

  if (d.visible) {
    const fir = bandGainFir(Array.from(d.energy, Math.sqrt), sr);
    const mid = (fir.length - 1) / 2;
    const at = Math.round(d.time * sr);
    for (let i = 0; i < fir.length; i++) {
      const k = at + i - mid;
      if (k < 0 || k >= n) continue;
      left[k] += fir[i] * Math.sqrt(wl);
      if (!mono) right[k] += fir[i] * Math.sqrt(wr);
    }
  }

  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  const gain = normalize && peak > 0 ? 1 / peak : 1;
  const scaled = (x) => Float32Array.from(x, (v) => v * gain);
  return { sampleRate: sr, gain, channels: mono ? [scaled(left)] : [scaled(left), scaled(right)] };
}
