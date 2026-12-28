// Exploratory, not part of the pre-registered validation: how the tunnel predictions change
// with wall scattering when absorption is refitted at position f for each value.
import { tunnel } from './sites.mjs';
import { fitAlpha, predict, meanError } from './predict.mjs';
import { reference, thresholds } from './evaluate.mjs';

const ref = reference.sites['innocent-railway-tunnel'];
const MID = thresholds.bands;
const site = tunnel();
const pct = (v) => `${(v * 100).toFixed(0)} %`.padStart(6);
console.log('scatter | T30 error f, e, middle | EDT error f, e, middle | predicted T30 e/f at ' + MID.join('/'));
for (const scatter of [0.05, 0.2, 0.4, 0.7]) {
  const fit = fitAlpha(site, 'f', ref['f-4way'].bands, scatter, { rays: 20000, maxTime: 7 });
  const cal = { alpha: fit.alpha, scatter };
  const p = { f: fit.result.bands, e: predict(site, 'e', cal).bands, middle: predict(site, 'middle', cal).bands };
  const err = (m) => ['f', 'e', 'middle'].map((id) => pct(meanError(m, p[id], ref[`${id}-4way`].bands, MID))).join(' ');
  console.log(`${String(scatter).padEnd(7)} | ${err('t30')} | ${err('edt')} | ${MID.map((fc) => (p.e[fc].t30 / p.f[fc].t30).toFixed(2)).join(' / ')}`);
}
console.log('measured T30 e/f: ' + ['4way', '1way'].map((k) => `${k} ${MID.map((fc) => (ref[`e-${k}`].bands[fc].t30 / ref[`f-${k}`].bands[fc].t30).toFixed(2)).join(' / ')}`).join(', '));
