// Fit one absorption spectrum (and, for the tunnel, one scattering coefficient) per site to a
// single calibration recording, and write calibration.json. Hold-out recordings are not read.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OCTAVE_BANDS } from '../src/metrics.mjs';
import { maesHowe, tunnel } from './sites.mjs';
import { fitAlpha, meanError } from './predict.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const reference = JSON.parse(await readFile(join(here, 'reference-metrics.json'), 'utf8'));
const MID = JSON.parse(await readFile(join(here, 'thresholds.json'), 'utf8')).bands;

// 2000 sqrt(T / V): below this the response is modal.
const schroeder = (t, v) => 2000 * Math.sqrt(t / v);
const pct = (v) => (v === null ? null : Number(v.toFixed(3)));

const out = { note: 'Fitted to one recording per site; see calibrate.mjs.', sites: {} };

{
  const target = reference.sites['maes-howe'].mh.bands;
  const fs = schroeder(target[1000].t30, 100);
  const validFromHz = OCTAVE_BANDS.find((fc) => fc / Math.SQRT2 >= fs);
  const fit = fitAlpha(maesHowe(), 'mh', target, 0.5, { rays: 60000, maxTime: 1.5 }, validFromHz);
  out.sites['maes-howe'] = {
    calibratedOn: `mh, T30 from ${validFromHz} Hz up; Schroeder frequency ${Math.round(fs)} Hz`,
    validFromHz,
    scatter: 0.5,
    scatterSource: 'assumed, not fitted: rough stone slabs, ODEON rough-structure range 0.4-0.5',
    alpha: fit.alpha,
    t30Residual: fit.residual.map(pct),
  };
  console.log('maes-howe valid from', validFromHz, 'alpha', fit.alpha.join(' '), 'residual', fit.residual.map((v) => (v === null ? '-' : (v * 100).toFixed(1))).join(' '));
}

{
  const target = reference.sites['innocent-railway-tunnel']['f-4way'].bands;
  const site = tunnel();
  let best = null;
  for (const scatter of [0.02, 0.05, 0.1, 0.2, 0.4, 0.7]) {
    const fit = fitAlpha(site, 'f', target, scatter, { rays: 20000, maxTime: 7 });
    const edtError = meanError('edt', fit.result.bands, target, MID);
    const t30Error = Math.max(...fit.residual.map((v) => Math.abs(v ?? 0)));
    console.log(`tunnel scatter ${scatter}: alpha ${fit.alpha.join(' ')}  max |T30 residual| ${(t30Error * 100).toFixed(1)} %  EDT error ${(edtError * 100).toFixed(1)} %`);
    if (!best || edtError < best.edtError) best = { scatter, fit, edtError, t30Error };
  }
  out.sites['innocent-railway-tunnel'] = {
    calibratedOn: 'f-4way: T30 in all seven bands for alpha, mid-band EDT for scatter',
    validFromHz: 0,
    scatter: best.scatter,
    alpha: best.fit.alpha,
    t30Residual: best.fit.residual.map(pct),
    edtError: Number(best.edtError.toFixed(3)),
  };
}

await writeFile(join(here, 'calibration.json'), JSON.stringify(out, null, 2) + '\n');
console.log('wrote calibration.json');
