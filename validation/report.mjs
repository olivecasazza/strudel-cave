// Print the validation tables and the status of each pre-registered criterion.
// Exits 1 while any criterion is unmet. `node validation/report.mjs`
import {
  metricCodeCheck,
  siteVolumes,
  evaluateMaesHowe,
  evaluateTunnel,
  evaluatePopulation,
  thresholds,
  calibration,
} from './evaluate.mjs';

const MID = thresholds.bands;
const UNIT = { t30: '%', edt: '%', c80: ' dB', d50: '', ts: ' ms' };
const show = (metric, v) =>
  v === null ? 'n/a' : metric === 't30' || metric === 'edt' ? (v * 100).toFixed(1) : metric === 'ts' ? (v * 1000).toFixed(1) : v.toFixed(2);
const scoreLine = (scores) =>
  Object.entries(scores)
    .map(([m, s]) => `${m} ${show(m, s.error)}${UNIT[m]} (bound ${show(m, s.bound)}${UNIT[m]}) ${s.pass ? 'PASS' : 'FAIL'}`)
    .join(' | ');
const values = (bands, metric) =>
  MID.map((fc) => (metric === 'ts' ? (bands[fc][metric] * 1000).toFixed(0) : bands[fc][metric].toFixed(2))).join(' / ');

console.log('## Metric code vs authors\' published T30');
for (const r of metricCodeCheck()) {
  console.log(`  ${r.site.padEnd(26)} ${String(r.band).padStart(5)} Hz  ours ${r.ours.toFixed(2)}  published ${r.published.toFixed(2)}  ${(r.error * 100).toFixed(1)} % ${Math.abs(r.error) <= r.tol ? 'PASS' : 'FAIL'}`);
}

console.log('\n## Site model volume vs published');
for (const v of siteVolumes()) console.log(`  ${v.site.padEnd(26)} model ${v.model.toFixed(0)} m3  published ${v.published} m3  ${((v.model / v.published - 1) * 100).toFixed(1)} %`);

console.log('\n## Maes Howe (calibrated on T30; early-energy metrics predicted), bands ' + MID.join('/'));
const mh = evaluateMaesHowe();
console.log(`  calibration: alpha ${calibration.sites['maes-howe'].alpha.join(' ')}, T30 fit error ${(mh.t30Fit * 100).toFixed(1)} %`);
for (const m of ['edt', 'c80', 'd50', 'ts']) console.log(`  ${m.padEnd(4)} predicted ${values(mh.predicted, m)}   measured ${values(mh.measured, m)}`);
console.log('  tracer:      ' + scoreLine(mh.scores));
console.log('  exponential: ' + scoreLine(mh.nullScores));

console.log('\n## Innocent Railway Tunnel (calibrated at f; e and middle predicted), bands ' + MID.join('/'));
const tn = evaluateTunnel();
console.log(`  calibration: scatter ${calibration.sites['innocent-railway-tunnel'].scatter}, alpha ${calibration.sites['innocent-railway-tunnel'].alpha.join(' ')}`);
for (const [id, p] of Object.entries(tn.positions)) {
  console.log(`  -- position ${id} (${p.role})`);
  for (const m of ['t30', 'edt', 'c80', 'ts']) console.log(`     ${m.padEnd(4)} predicted ${values(p.predicted, m)}   measured ${values(p.measured, m)}`);
  console.log('     tracer: ' + scoreLine(p.scores));
  if (p.nullScores) console.log('     null:   ' + scoreLine(p.nullScores));
}
console.log('  -- controls at position e (each must FAIL)');
console.log('     portal sealed:     ' + scoreLine(tn.controls.closedPortal));
console.log('     scored against f:  ' + scoreLine(tn.controls.swappedPositions));

console.log('\n## Sensitivity: transducer height 1.5 m (Read Me) instead of 0.5 m (diagrams)');
const tall = evaluateTunnel({ height: 1.5 });
for (const [id, p] of Object.entries(tall.positions)) console.log(`  ${id.padEnd(7)} ` + scoreLine(p.scores));

console.log('\n## Population: T30(250 Hz) / T30(1 kHz)');
const pop = evaluatePopulation();
console.log(`  rock range (cave interior + mine, widened 10 %): ${pop.range.map((v) => v.toFixed(2)).join(' .. ')}`);
for (const [tier, rows] of Object.entries(pop.byTier)) {
  console.log(`  ${tier}: ` + rows.map((r) => `${r.site.split('-')[0]}/${r.id} ${r.tilt.toFixed(2)}${pop.inside(r.tilt) ? '' : '*'}`).join(', '));
}
console.log('  procedural: ' + pop.procedural.map((r) => `seed ${r.seed} ${r.tilt.toFixed(2)}${pop.inside(r.tilt) ? '' : '*'} (T30 ${r.t30.toFixed(2)} s, ${r.volumeM3} m3)`).join(', '));
console.log('  (* = outside the rock range)');

const allPass = (scores) => Object.values(scores).every((s) => s.pass);
const beatsNull = (p) =>
  ['t30', 'edt'].every((m) => p.scores[m].error <= thresholds.nullModel.maxFractionOfNullError * p.nullScores[m].error);
const criteria = [
  ['Metric code reproduces the published T30', metricCodeCheck().every((r) => Math.abs(r.error) <= r.tol)],
  ['Maes Howe: early-energy metrics within bound', allPass(mh.scores)],
  ['Tunnel portal position (e) within bound', allPass(tn.positions.e.scores)],
  ['Tunnel portal position (e): error at most half the position-blind model\'s', beatsNull(tn.positions.e)],
  ['Tunnel middle position within bound', allPass(tn.positions.middle.scores)],
  ['Tunnel middle position: error at most half the position-blind model\'s', beatsNull(tn.positions.middle)],
  ['Controls are rejected (sealed portal, swapped positions)', !tn.controls.closedPortal.t30.pass && !tn.controls.swappedPositions.t30.pass],
  ['Procedural caves inside the rock range (regression check on the fitted default)', pop.procedural.every((r) => pop.inside(r.tilt))],
  ['Concert hall and auditorium outside the rock range', pop.byTier.contrast.every((r) => !pop.inside(r.tilt))],
];
console.log('\n## Pre-registered criteria');
for (const [name, met] of criteria) console.log(`  ${met ? 'MET    ' : 'NOT MET'}  ${name}`);
const unmet = criteria.filter(([, met]) => !met).length;
console.log(`\n${criteria.length - unmet} of ${criteria.length} criteria met.`);
process.exitCode = unmet ? 1 : 0;
