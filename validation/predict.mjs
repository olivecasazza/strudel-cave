// Simulate a recorded position and analyse the result with the same code as the recordings.
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';
import { analyse, OCTAVE_BANDS } from '../src/metrics.mjs';
import { surface } from '../src/materials.mjs';

export const METRICS = ['t30', 'edt', 'c80', 'd50', 'ts'];

/**
 * predict(site, positionId, { alpha, scatter }, opts) -> { bands: { [fc]: metrics }, trace }.
 * One surface description is used for every wall, floor and ceiling. Metrics are the mean over
 * `synthSeeds` omnidirectional impulse responses synthesised from one trace.
 */
export function predict(site, positionId, { alpha, scatter }, { rays = 20000, maxTime = 7, seed = 1, synthSeeds = [1, 2, 3] } = {}) {
  const { src, mic } = site.positions[positionId];
  const s = surface(alpha, scatter);
  const trace = traceEnergy(site.cave, src, mic, {
    rays,
    seed,
    maxTime,
    micRadius: site.micRadius,
    sinks: site.sinks,
    temperature: site.temperature,
    materials: { wall: s, ceiling: s, floor: { 0: s, 1: s, 2: s } },
  });
  const runs = synthSeeds.map((k) => {
    const ir = synthesizeIR(trace, { seed: k, mono: true });
    return analyse(ir.channels[0], ir.sampleRate, { truncate: false });
  });
  const bands = {};
  for (const fc of OCTAVE_BANDS) {
    bands[fc] = {};
    for (const m of METRICS) {
      const values = runs.map((r) => r.bands[fc][m]).filter((v) => v !== null);
      bands[fc][m] = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
    }
  }
  return { bands, trace };
}

/**
 * Fit absorption per band to the T30 of one recording. Decay rate is close to proportional to
 * absorption, so each band is scaled by its T30 ratio. Bands below `validFromHz` (under the
 * room's Schroeder frequency, where geometric acoustics does not hold) are not fitted: they
 * take the absorption of the lowest fitted band.
 */
export function fitAlpha(site, positionId, target, scatter, opts, validFromHz = 0) {
  const first = OCTAVE_BANDS.findIndex((fc) => fc >= validFromHz);
  const measured = (fc) => target[fc].t30 ?? target[fc].t20;
  let alpha = OCTAVE_BANDS.map(() => 0.05);
  let result;
  for (let iter = 0; iter < 6; iter++) {
    result = predict(site, positionId, { alpha, scatter }, opts);
    alpha = alpha.map((a, b) =>
      b < first ? a : Math.min(0.9, Math.max(0.001, a * (result.bands[OCTAVE_BANDS[b]].t30 / measured(OCTAVE_BANDS[b])))),
    );
    for (let b = 0; b < first; b++) alpha[b] = alpha[first];
  }
  result = predict(site, positionId, { alpha, scatter }, opts);
  const residual = OCTAVE_BANDS.map((fc, b) => (b < first ? null : result.bands[fc].t30 / measured(fc) - 1));
  return { alpha: alpha.map((a) => Number(a.toFixed(4))), residual, result };
}

const RELATIVE = new Set(['t30', 'edt']);

/** Mean over `bands` of |a - b|: relative for t30 and edt; absolute for c80, d50 and ts. */
export function meanError(metric, a, b, bands) {
  let sum = 0;
  for (const fc of bands) {
    const x = a[fc][metric];
    const y = b[fc][metric];
    if (x === null || y === null) return null;
    sum += RELATIVE.has(metric) ? Math.abs(x / y - 1) : Math.abs(x - y);
  }
  return sum / bands.length;
}
