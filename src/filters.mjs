// RBJ biquad sections cascaded into 8th-order Butterworth low-pass, high-pass and octave filters.

function biquad(type, f0, q, sr) {
  const w0 = (2 * Math.PI * f0) / sr;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lp') {
    b0 = (1 - cos) / 2;
    b1 = 1 - cos;
    b2 = (1 - cos) / 2;
  } else {
    b0 = (1 + cos) / 2;
    b1 = -(1 + cos);
    b2 = (1 + cos) / 2;
  }
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

function runBiquad(x, c) {
  const y = new Float64Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let n = 0; n < x.length; n++) {
    const v = c.b0 * x[n] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    y[n] = v;
    x2 = x1;
    x1 = x[n];
    y2 = y1;
    y1 = v;
  }
  return y;
}

// Butterworth 8th-order sections: Q_k = 1 / (2 cos((2k - 1) pi / 16)), k = 1..4.
const BUTTER8_Q = [0.5097956, 0.6013449, 0.8999762, 2.5629154];

export function lowpass(x, sr, f) {
  let y = Float64Array.from(x);
  for (const q of BUTTER8_Q) y = runBiquad(y, biquad('lp', Math.min(f, 0.45 * sr), q, sr));
  return y;
}

export function highpass(x, sr, f) {
  let y = Float64Array.from(x);
  for (const q of BUTTER8_Q) y = runBiquad(y, biquad('hp', f, q, sr));
  return y;
}

export function bandpass(x, sr, lo, hi) {
  return lowpass(highpass(x, sr, lo), sr, hi);
}

/** Causal octave-band filter with edges fc / sqrt(2) and fc * sqrt(2). */
export function octaveBand(x, sr, fc) {
  return bandpass(x, sr, fc / Math.SQRT2, fc * Math.SQRT2);
}
