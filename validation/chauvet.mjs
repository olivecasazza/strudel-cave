// Compare procedural caves with the Chauvet Open IRs under the rules in thresholds.json.
// The licence forbids redistributing the recordings or works derived from them, so they are
// read from validation/data/chauvet/ (not committed) and per-recording values are only printed.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { decodeWav } from '../src/wav.mjs';
import { analyse } from '../src/metrics.mjs';
import { generateCave } from '../src/generate.mjs';
import { placeTransducers } from '../src/profile.mjs';
import { traceEnergy } from '../src/trace.mjs';
import { synthesizeIR } from '../src/synth.mjs';

const DIR = new URL('./data/chauvet/ChauvetOpenIRs/', import.meta.url);
const { bands: MID } = JSON.parse(readFileSync(new URL('./thresholds.json', import.meta.url)));
const C = 343;
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const decay = (m) => m.t30 ?? m.t20;

/**
 * C80 at r2 minus the value Barron's revised theory gives from C80 and T at r1. Direct energy
 * falls as 1/r^2; reverberant energy falls as exp(-13.8 r / (c T)).
 */
export function distanceResidual(near, far, r1, r2) {
  return mean(
    MID.map((fc) => {
      const T = decay(near[fc]);
      const k = 13.8155 / T;
      const q = Math.exp(-k * 0.08);
      const direct = Math.max(0, 10 ** (near[fc].c80 / 10) * q - (1 - q));
      const x = direct * (r1 / r2) ** 2 * Math.exp((k * (r2 - r1)) / C);
      return far[fc].c80 - 10 * Math.log10((x + 1 - q) / q);
    }),
  );
}

export function recordedPairs() {
  const load = (sub) =>
    readdirSync(new URL(`${sub}/`, DIR))
      .filter((f) => f.endsWith('.wav') && !f.startsWith('.'))
      .map((f) => {
        const [, zone, metres, centi] = f.match(/^IR1-(.+?)-(\d+)m(\d+)?-/);
        const w = decodeWav(readFileSync(new URL(`${sub}/${f}`, DIR)));
        return { zone, r: Number(`${metres}.${centi ?? 0}`), bands: analyse(w.channels[0], w.sampleRate).bands };
      });
  const far = new Map(load('5m').map((x) => [x.zone, x]));
  const near = load('1m');
  return { near, far: [...far.values()], pairs: near.filter((n) => far.has(n.zone)).map((n) => ({ zone: n.zone, near: n, far: far.get(n.zone) })) };
}

export function proceduralPair(seed) {
  const cave = generateCave({ seed });
  const { source, mic, micRadius } = placeTransducers(cave, { separation: 5 });
  const r2 = Math.hypot(mic.x - source.x, mic.y - source.y);
  const at1 = { ...source, x: source.x + (mic.x - source.x) / r2, y: source.y + (mic.y - source.y) / r2 };
  const run = (m, radius) => {
    const trace = traceEnergy(cave, source, m, { rays: 12000, maxTime: 6, seed, micRadius: radius });
    const ir = synthesizeIR(trace, { seed, mono: true });
    return { visible: trace.direct.visible, bands: analyse(ir.channels[0], ir.sampleRate, { truncate: false }).bands };
  };
  const far = run(mic, micRadius);
  if (!far.visible) return null;
  return { seed, near: run(at1, Math.min(micRadius, 0.4)), far, r2 };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (!existsSync(DIR)) {
    console.error('Unzip https://ccrma.stanford.edu/chauvet/OpenIRs/ChauvetOpenIRs.zip into validation/data/chauvet/ (research and non-commercial use only).');
    process.exit(2);
  }
  const tilt = (b) => decay(b[250]) / decay(b[1000]);
  const rec = recordedPairs();
  const proc = [];
  for (let seed = 1; proc.length < 12 && seed <= 40; seed++) {
    const p = proceduralPair(seed);
    if (p) proc.push(p);
  }
  for (const x of [...rec.near, ...rec.far]) console.log(`  ${x.zone.padEnd(7)} ${x.r.toFixed(2)} m  T30 ${MID.map((f) => decay(x.bands[f])?.toFixed(2)).join('/')}  C80 ${MID.map((f) => x.bands[f].c80.toFixed(1)).join('/')}  tilt ${tilt(x.bands).toFixed(2)}`);
  const recTilt = [...rec.near, ...rec.far].map((x) => tilt(x.bands));
  const lo = Math.min(...recTilt) * 0.9;
  const hi = Math.max(...recTilt) * 1.1;
  const { buildProfile } = await import('../src/profile.mjs');
  const procTilt = [1, 2, 3, 4, 5, 6].map((seed) => {
    const p = buildProfile({ seed, rays: 12000 });
    return tilt(analyse(p.ir.channels[0], p.ir.sampleRate, { truncate: false }).bands);
  });
  const tiltMet = procTilt.every((t) => t >= lo && t <= hi);
  console.log(`tilt: recorded range ${lo.toFixed(2)} .. ${hi.toFixed(2)} (median ${median(recTilt).toFixed(2)}), procedural ${procTilt.map((t) => t.toFixed(2)).join(' ')}: ${tiltMet ? 'MET' : 'NOT MET'}`);
  const real = rec.pairs.map((p) => distanceResidual(p.near.bands, p.far.bands, p.near.r, p.far.r));
  const sim = proc.map((p) => distanceResidual(p.near.bands, p.far.bands, 1, p.r2));
  const inside = real.filter((v) => v >= Math.min(...sim) - 1 && v <= Math.max(...sim) + 1).length;
  const gap = median(real) - median(sim);
  const distMet = Math.abs(gap) <= 2 && inside >= 7;
  console.log(`distance: recorded residuals ${real.map((v) => v.toFixed(1)).join(' ')} dB (n ${real.length}, median ${median(real).toFixed(1)})`);
  console.log(`          procedural ${sim.map((v) => v.toFixed(1)).join(' ')} dB (n ${sim.length}, median ${median(sim).toFixed(1)}); ${inside} inside, median gap ${gap.toFixed(1)} dB: ${distMet ? 'MET' : 'NOT MET'}`);
  process.exit(tiltMet && distMet ? 0 : 1);
}
