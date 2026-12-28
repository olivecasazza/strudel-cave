// Comparisons between simulated and recorded responses, scored against thresholds.json.
// Reads only committed JSON; the recordings themselves are not needed.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maesHowe, tunnel } from './sites.mjs';
import { predict, meanError } from './predict.mjs';
import { buildProfile } from '../src/profile.mjs';
import { analyse } from '../src/metrics.mjs';
import { volume } from '../src/generate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const json = (name) => JSON.parse(readFileSync(join(here, name), 'utf8'));
export const reference = json('reference-metrics.json');
export const thresholds = json('thresholds.json');
export const calibration = json('calibration.json');
export const manifest = json('datasets.json');

const MID = thresholds.bands;
const bound = (metric, spread = 0) => Math.max(thresholds.holdout.jndFactor * thresholds.jnd[metric], spread);

function score(metrics, predicted, measured, spreadPair) {
  const out = {};
  for (const m of metrics) {
    const spread = spreadPair ? meanError(m, spreadPair[0], spreadPair[1], MID) : 0;
    const error = meanError(m, predicted, measured, MID);
    out[m] = { error, bound: bound(m, spread), spread, pass: error !== null && error <= bound(m, spread) };
  }
  return out;
}

/** Authors' published T30 against this package's analysis of the file their table matches. */
export function metricCodeCheck() {
  const rows = [];
  for (const [site, spec] of Object.entries(manifest.sites)) {
    const pub = spec.published?.t30;
    if (!pub) continue;
    for (const [fc, tol] of Object.entries(thresholds.metricCode.relTol)) {
      const ours = reference.sites[site][pub.file].bands[fc].t30;
      rows.push({ site, file: pub.file, band: Number(fc), ours, published: pub[fc], error: ours / pub[fc] - 1, tol });
    }
  }
  return rows;
}

export function siteVolumes() {
  return [
    { site: 'maes-howe', model: volume(maesHowe().cave), published: manifest.sites['maes-howe'].published.volumeM3 },
    {
      site: 'innocent-railway-tunnel',
      model: volume(tunnel().cave),
      published: manifest.sites['innocent-railway-tunnel'].published.volumeM3,
    },
  ];
}

/** Maes Howe: absorption fitted to T30 only; early-energy metrics are the prediction. */
export function evaluateMaesHowe() {
  const cal = calibration.sites['maes-howe'];
  const measured = reference.sites['maes-howe'].mh.bands;
  const predicted = predict(maesHowe(), 'mh', cal, { rays: 60000, maxTime: 1.5 }).bands;
  // Statistical null model: a single exponential decay at the measured T30.
  const exponential = {};
  for (const fc of MID) {
    const k = 13.815511 / measured[fc].t30;
    exponential[fc] = {
      edt: measured[fc].t30,
      c80: 10 * Math.log10(Math.exp(k * 0.08) - 1),
      d50: 1 - Math.exp(-k * 0.05),
      ts: 1 / k,
    };
  }
  const metrics = ['edt', 'c80', 'd50', 'ts'];
  return {
    predicted,
    measured,
    scores: score(metrics, predicted, measured),
    nullScores: score(metrics, exponential, measured),
    t30Fit: meanError('t30', predicted, measured, MID),
  };
}

/**
 * Tunnel: absorption and scattering fitted at position f; positions e (at the portal) and
 * middle are predictions. Includes the statistical null model and the two controls.
 */
export function evaluateTunnel({ height } = {}) {
  const cal = calibration.sites['innocent-railway-tunnel'];
  const ref = reference.sites['innocent-railway-tunnel'];
  const site = tunnel({ height });
  const metrics = ['t30', 'edt', 'c80', 'ts'];
  const out = { positions: {} };
  const predictions = {};
  for (const id of ['f', 'e', 'middle']) {
    predictions[id] = predict(site, id, cal).bands;
    const measured = ref[`${id}-4way`].bands;
    const pair = [ref[`${id}-1way`].bands, measured];
    out.positions[id] = {
      role: id === 'f' ? 'calibration' : 'hold-out',
      predicted: predictions[id],
      measured,
      scores: score(metrics, predictions[id], measured, pair),
      // A statistical model has no position dependence: it predicts the values at f.
      nullScores: id === 'f' ? null : score(metrics, ref['f-4way'].bands, measured, pair),
    };
  }
  const eMeasured = ref['e-4way'].bands;
  const ePair = [ref['e-1way'].bands, eMeasured];
  out.controls = {
    closedPortal: score(metrics, predict(tunnel({ portals: false, height }), 'e', cal).bands, eMeasured, ePair),
    swappedPositions: score(metrics, predictions.f, eMeasured, ePair),
  };
  return out;
}

const tilt = (bands) => (bands[250].t30 ?? bands[250].t20) / (bands[1000].t30 ?? bands[1000].t20);

/** Low-frequency decay tilt, T30(250 Hz) / T30(1 kHz), of recordings and of procedural caves. */
export function evaluatePopulation({ seeds = [1, 2, 3, 4, 5, 6] } = {}) {
  const byTier = {};
  for (const [site, spec] of Object.entries(manifest.sites)) {
    for (const file of spec.files) {
      (byTier[spec.tier] ??= []).push({ site, id: file.id, tilt: tilt(reference.sites[site][file.id].bands) });
    }
  }
  const rock = byTier.population.map((r) => r.tilt);
  const range = [Math.min(...rock) / 1.1, Math.max(...rock) * 1.1];
  const procedural = seeds.map((seed) => {
    const p = buildProfile({ seed, rays: 12000 });
    const m = analyse(p.ir.channels[0], p.ir.sampleRate, { truncate: false });
    return { seed, tilt: tilt(m.bands), t30: m.bands[1000].t30, volumeM3: p.summary.volumeM3 };
  });
  const inside = (v) => v >= range[0] && v <= range[1];
  return { range, byTier, procedural, inside };
}
