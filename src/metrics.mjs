// ISO 3382-1 room-acoustic parameters from an impulse response, per octave band.
// Decay curves use Schroeder backward integration truncated at a Lundeby-style noise
// crossing, with the extrapolated tail added back.

import { octaveBand } from './filters.mjs';

export { octaveBand };

export const OCTAVE_BANDS = [125, 250, 500, 1000, 2000, 4000, 8000];

function regress(xs, ys, from, to) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = from; i <= to; i++) {
    n++;
    sx += xs(i);
    sy += ys[i];
    sxx += xs(i) * xs(i);
    sxy += xs(i) * ys[i];
  }
  const den = n * sxx - sx * sx;
  if (n < 2 || den === 0) return null;
  const slope = (n * sxy - sx * sy) / den;
  return { slope, intercept: (sy - slope * sx) / n };
}

/** Index of the first sample whose magnitude reaches `frac` of the peak. */
export function onsetIndex(x, frac = 0.1) {
  let peak = 0;
  for (let n = 0; n < x.length; n++) peak = Math.max(peak, Math.abs(x[n]));
  const thr = peak * frac;
  for (let n = 0; n < x.length; n++) if (Math.abs(x[n]) >= thr) return n;
  return 0;
}

/**
 * Lundeby-style truncation. Returns { end, noiseDb, slopeDbPerS } where `end` is the sample
 * index where the fitted decay meets the noise floor, or the array length when the decay is
 * clean to the end. `e` is the squared impulse response starting at the onset.
 */
export function truncation(e, sr) {
  const n = e.length;
  const win = Math.max(1, Math.round(0.01 * sr));
  const nb = Math.floor(n / win);
  if (nb < 6) return { end: n, noiseDb: -Infinity, slopeDbPerS: null };
  const env = new Float64Array(nb);
  for (let k = 0; k < nb; k++) {
    let s = 0;
    for (let i = k * win; i < (k + 1) * win; i++) s += e[i];
    env[k] = 10 * Math.log10(s / win + 1e-300);
  }
  const tail = (from) => {
    let s = 0;
    for (let i = from; i < n; i++) s += e[i];
    return s / Math.max(1, n - from);
  };
  let noiseDb = 10 * Math.log10(tail(Math.floor(0.9 * n)) + 1e-300);
  let kmax = 0;
  for (let k = 1; k < nb; k++) if (env[k] > env[kmax]) kmax = k;
  // A tail more than 100 dB below the peak (including an exactly silent one, as in simulated
  // echograms) is noise-free: nothing to truncate, and -inf dB windows must not enter the fit.
  if (noiseDb < env[kmax] - 100) return { end: n, noiseDb: -Infinity, slopeDbPerS: null };
  const t = (k) => ((k + 0.5) * win) / sr;

  let fit = null;
  let endWin = nb;
  for (let iter = 0; iter < 10; iter++) {
    let kEnd = -1;
    for (let k = kmax + 1; k < nb; k++) {
      if (env[k] < noiseDb + 10) {
        kEnd = k;
        break;
      }
    }
    if (kEnd < 0) return { end: n, noiseDb, slopeDbPerS: fit ? fit.slope : null };
    kEnd = Math.max(kEnd, kmax + 3);
    fit = regress(t, env, kmax, Math.min(kEnd, nb - 1));
    if (!fit || fit.slope >= 0) return { end: n, noiseDb, slopeDbPerS: null };
    const tc = (noiseDb - fit.intercept) / fit.slope;
    const crossWin = Math.min(nb, Math.max(kmax + 3, Math.round((tc * sr) / win)));
    if (Math.abs(crossWin - endWin) <= 1) {
      endWin = crossWin;
      break;
    }
    endWin = crossWin;
    const from = Math.min(n - win, crossWin * win);
    noiseDb = 10 * Math.log10(tail(from) + 1e-300);
  }
  return { end: Math.min(n, endWin * win), noiseDb, slopeDbPerS: fit ? fit.slope : null };
}

/**
 * Schroeder decay of band-limited `x`. Returns { curveDb, onset, end, noiseDb, peakDb, tailEnergy }.
 * curveDb[i] is the normalised backward-integrated energy at sample onset + i, in dB.
 *
 * Options: `onset` fixes time zero (default: detected in `x`); `truncate: false` integrates to
 * the end, for simulated responses, where a slow second decay slope would otherwise be read as
 * a noise floor; `subtractNoise` removes the estimated noise power when truncating.
 */
export function decayCurve(x, sr, { subtractNoise = true, truncate = true, onset = onsetIndex(x) } = {}) {
  const len = x.length - onset;
  const e = new Float64Array(len);
  for (let i = 0; i < len; i++) e[i] = x[onset + i] * x[onset + i];
  const { end, noiseDb, slopeDbPerS } = truncate
    ? truncation(e, sr)
    : { end: len, noiseDb: -Infinity, slopeDbPerS: null };
  // Remove the mean noise power so the floor does not add a ramp to the integral.
  if (subtractNoise && end < len && Number.isFinite(noiseDb)) {
    const noise = Math.pow(10, noiseDb / 10);
    for (let i = 0; i < end; i++) e[i] -= noise;
  }
  let tailEnergy = 0;
  if (end < len && slopeDbPerS !== null) {
    // Energy beyond the truncation point if the fitted decay continued.
    const level = Math.pow(10, noiseDb / 10);
    tailEnergy = (level * sr) / (0.23025851 * -slopeDbPerS);
  }
  const curve = new Float64Array(end);
  let acc = tailEnergy;
  for (let i = end - 1; i >= 0; i--) {
    // Noise subtraction can make samples negative; an exactly silent tail must not drive the
    // running sum below zero.
    acc = Math.max(0, acc + e[i]);
    curve[i] = acc;
  }
  const total = curve[0] || 1e-300;
  for (let i = 0; i < end; i++) curve[i] = 10 * Math.log10(curve[i] / total + 1e-300);
  // Mean level of the loudest 10 ms against the noise floor, for validity checks.
  const win = Math.max(1, Math.round(0.01 * sr));
  let peakE = 0;
  for (let i = 0; i + win <= len; i += win) {
    let s = 0;
    for (let k = i; k < i + win; k++) s += e[k];
    peakE = Math.max(peakE, s / win);
  }
  const peakDb = 10 * Math.log10(peakE + 1e-300);
  return { curveDb: curve, onset, end, noiseDb, peakDb, tailEnergy, energy: e };
}

/**
 * 60 dB decay time from a straight-line fit to a normalised Schroeder curve (dB) between
 * topDb and bottomDb. Null when the curve does not span the range.
 */
export function decayTime(curve, sr, topDb, bottomDb) {
  let i0 = -1;
  let i1 = -1;
  for (let i = 0; i < curve.length; i++) {
    if (i0 < 0 && curve[i] <= topDb) i0 = i;
    if (curve[i] <= bottomDb) {
      i1 = i;
      break;
    }
  }
  if (i0 < 0 || i1 < 0 || i1 - i0 < 3) return null;
  const fit = regress((i) => i / sr, curve, i0, i1);
  if (!fit || fit.slope >= 0) return null;
  return -60 / fit.slope;
}

/** Metrics of one band-limited impulse response. Values are null when the decay is too short. */
export function analyseBand(x, sr, opts) {
  const d = decayCurve(x, sr, opts);
  const range = d.peakDb - d.noiseDb;
  const { curveDb, energy, end } = d;

  // EDT fits 0 to -10 dB, so its curve starts at the top.
  const edt = decayTime(curveDb, sr, 0.0000001, -10);
  const t20 = range >= 35 ? decayTime(curveDb, sr, -5, -25) : null;
  const t30 = range >= 45 ? decayTime(curveDb, sr, -5, -35) : null;

  let total = d.tailEnergy;
  for (let i = 0; i < end; i++) total += energy[i];
  const early = (ms) => {
    const m = Math.min(end, Math.round((ms / 1000) * sr));
    let s = 0;
    for (let i = 0; i < m; i++) s += energy[i];
    return s;
  };
  const clarity = (ms) => {
    const eEarly = early(ms);
    return 10 * Math.log10(eEarly / Math.max(total - eEarly, 1e-300));
  };
  let moment = 0;
  for (let i = 0; i < end; i++) moment += (i / sr) * energy[i];
  return {
    edt,
    t20,
    t30,
    c50: clarity(50),
    c80: clarity(80),
    d50: early(50) / total,
    ts: moment / total,
    dynamicRangeDb: range,
  };
}

/**
 * analyse(ir, sr, { bands, truncate }) -> { onset, bands: { [fc]: metrics }, broadband: metrics }.
 * Time zero is the broadband direct-sound arrival for every band (ISO 3382-1).
 */
export function analyse(ir, sr, { bands = OCTAVE_BANDS, truncate = true } = {}) {
  const onset = onsetIndex(ir);
  const opts = { onset, truncate };
  const out = { onset, bands: {}, broadband: analyseBand(ir, sr, opts) };
  for (const fc of bands) {
    if (fc * Math.SQRT2 >= 0.5 * sr) continue;
    out.bands[fc] = analyseBand(octaveBand(ir, sr, fc), sr, opts);
  }
  return out;
}
