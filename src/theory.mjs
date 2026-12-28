// Closed-form room-acoustic references used as validation oracles.

/** Sabine reverberation time (s): 0.161 V / (S alpha). */
export function sabine(V, S, alpha, airM = 0) {
  return (24 * Math.LN10 * V) / (343 * (S * alpha + 4 * airM * V));
}

/** Eyring reverberation time (s): 0.161 V / (-S ln(1 - alpha) + 4 m V). */
export function eyring(V, S, alpha, airM = 0) {
  return (24 * Math.LN10 * V) / (343 * (-S * Math.log(1 - alpha) + 4 * airM * V));
}

/** Mean free path of a diffuse field: 4 V / S. */
export function meanFreePath(V, S) {
  return (4 * V) / S;
}

import { mulberry32 } from './rng.mjs';

// Cosine-weighted direction about unit normal n.
function lambert(rng, n) {
  const u1 = rng();
  const u2 = 2 * Math.PI * rng();
  const r = Math.sqrt(u1);
  const lx = r * Math.cos(u2);
  const ly = r * Math.sin(u2);
  const lz = Math.sqrt(1 - u1);
  const a = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t = [a[1] * n[2] - a[2] * n[1], a[2] * n[0] - a[0] * n[2], a[0] * n[1] - a[1] * n[0]];
  const tl = Math.hypot(...t);
  t[0] /= tl;
  t[1] /= tl;
  t[2] /= tl;
  const b = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  return [0, 1, 2].map((i) => lx * t[i] + ly * b[i] + lz * n[i]);
}

/**
 * Free-path lengths (m) between Lambert reflections in a box [0,Lx] x [0,Ly] x [0,Lz]: start
 * uniformly on the surface, leave with cosine weighting, travel to the opposite wall.
 */
export function boxChords(L, n, seed = 1) {
  const rng = mulberry32(seed);
  const areas = [L[1] * L[2], L[0] * L[2], L[0] * L[1]];
  const total = 2 * (areas[0] + areas[1] + areas[2]);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let r = rng() * total;
    let axis = 0;
    while (axis < 2 && r >= 2 * areas[axis]) r -= 2 * areas[axis++];
    const far = r >= areas[axis];
    const p = [0, 1, 2].map((k) => rng() * L[k]);
    p[axis] = far ? L[axis] : 0;
    const nrm = [0, 0, 0];
    nrm[axis] = far ? -1 : 1;
    const d = lambert(rng, nrm);
    let t = Infinity;
    for (let k = 0; k < 3; k++) {
      if (d[k] > 1e-12) t = Math.min(t, (L[k] - p[k]) / d[k]);
      else if (d[k] < -1e-12) t = Math.min(t, -p[k] / d[k]);
    }
    out[i] = t;
  }
  return out;
}

/** Same for a vertical cylinder of radius R and height H. */
export function cylinderChords(R, H, n, seed = 1) {
  const rng = mulberry32(seed);
  const capA = Math.PI * R * R;
  const sideA = 2 * Math.PI * R * H;
  const total = 2 * capA + sideA;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = rng() * total;
    let p;
    let nrm;
    if (r < sideA) {
      const th = 2 * Math.PI * rng();
      p = [R * Math.cos(th), R * Math.sin(th), rng() * H];
      nrm = [-Math.cos(th), -Math.sin(th), 0];
    } else {
      const rad = R * Math.sqrt(rng());
      const th = 2 * Math.PI * rng();
      const top = r - sideA >= capA;
      p = [rad * Math.cos(th), rad * Math.sin(th), top ? H : 0];
      nrm = [0, 0, top ? -1 : 1];
    }
    const d = lambert(rng, nrm);
    let t = Infinity;
    if (d[2] > 1e-12) t = Math.min(t, (H - p[2]) / d[2]);
    else if (d[2] < -1e-12) t = Math.min(t, -p[2] / d[2]);
    const a = d[0] * d[0] + d[1] * d[1];
    if (a > 1e-12) {
      const b = p[0] * d[0] + p[1] * d[1];
      const c = p[0] * p[0] + p[1] * p[1] - R * R;
      t = Math.min(t, (-b + Math.sqrt(Math.max(0, b * b - a * c))) / a);
    }
    out[i] = t;
  }
  return out;
}

/**
 * Exact 60 dB decay time (s) of a closed enclosure with Lambert walls of uniform absorption.
 * Uniform radiosity is stationary, so energy decays as exp(-gamma t) with gamma solving
 * (1 - alpha) E[exp(gamma tau)] = 1 over the free-path times tau = chord / c.
 */
export function diffuseDecayT60(chords, alpha, c = 343) {
  const tau = Float64Array.from(chords, (l) => l / c);
  const g = (gamma) => {
    let s = 0;
    for (const t of tau) s += Math.exp(gamma * t);
    return (1 - alpha) * (s / tau.length) - 1;
  };
  let lo = 0;
  let hi = 1;
  while (g(hi) < 0) hi *= 2;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (g(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (6 * Math.LN10) / ((lo + hi) / 2);
}

/**
 * Image-source distances up to first order for an axis-aligned box [0,Lx] x [0,Ly] x [0,Lz].
 * Returns the direct distance followed by the six first-order reflection distances.
 */
export function boxFirstOrderDistances(L, src, mic) {
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const s = [src.x, src.y, src.z];
  const m = [mic.x, mic.y, mic.z];
  const out = [dist(s, m)];
  for (let axis = 0; axis < 3; axis++) {
    for (const wall of [0, L[axis]]) {
      const img = s.slice();
      img[axis] = 2 * wall - s[axis];
      out.push(dist(img, m));
    }
  }
  return out;
}
