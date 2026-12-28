import { generateCave, wallDistance, volume, floorArea } from './generate.mjs';
import { traceEnergy, echogramMetrics, echogramPressure } from './trace.mjs';
import { synthesizeIR } from './synth.mjs';
import { decayCurve, OCTAVE_BANDS } from './metrics.mjs';
import { encodeWav } from './wav.mjs';

/**
 * Source in the widest part of the cave, receiver at the open cell whose distance from the
 * source is closest to `separation`. The receiver's detection sphere must fit between walls,
 * floor and ceiling; tight caves get a smaller sphere. Returns { source, mic, micRadius }.
 */
export function placeTransducers(cave, { separation = 6, z = 1.6 } = {}) {
  const dist = wallDistance(cave);
  const centre = (c) => ({ x: ((c % cave.w) + 0.5) * cave.cell, y: (Math.floor(c / cave.w) + 0.5) * cave.cell });
  let best = 0;
  for (let c = 1; c < dist.length; c++) if (dist[c] > dist[best]) best = c;
  const source = { ...centre(best), z };
  for (const micRadius of [0.5, 0.35, 0.2]) {
    // The wall lies half a cell inside the nearest rock cell centre.
    const clearance = micRadius + cave.cell / 2 + 0.05;
    let micCell = -1;
    let micScore = Infinity;
    for (let c = 0; c < dist.length; c++) {
      if (cave.solid[c] || dist[c] < clearance || cave.ceil[c] < z + micRadius + 0.05) continue;
      const p = centre(c);
      const score = Math.abs(Math.hypot(p.x - source.x, p.y - source.y) - separation);
      if (score < micScore) {
        micScore = score;
        micCell = c;
      }
    }
    if (micCell >= 0 && micScore < separation / 2) return { source, mic: { ...centre(micCell), z }, micRadius };
  }
  throw new Error('no receiver position with enough clearance; use a larger cave or less fill');
}

// Frequency (Hz) at which T30 falls to `fraction` of its 1 kHz value, by log-frequency
// interpolation between band centres; the top band centre when it never does.
function frequencyWhereT30Falls(t30, fraction) {
  const ref = t30[3] * fraction;
  for (let b = 3; b < OCTAVE_BANDS.length - 1; b++) {
    if (t30[b] >= ref && t30[b + 1] < ref) {
      const t = (t30[b] - ref) / (t30[b] - t30[b + 1]);
      return OCTAVE_BANDS[b] * Math.pow(OCTAVE_BANDS[b + 1] / OCTAVE_BANDS[b], t);
    }
  }
  return OCTAVE_BANDS[OCTAVE_BANDS.length - 1];
}

/**
 * Generate a cave, trace it and build its reverb profile.
 *
 * Options: every `generateCave` option, plus `cave` (use this cave instead), `source`, `mic`,
 * `separation` and `z` (source-receiver distance and their height, m), `rays`, `maxTime`,
 * `sampleRate`, `temperature`, `humidity`, `materials`, `room`.
 *
 * Returns { name, cave, source, mic, seconds, ir, wav, metrics, controls, native, summary }:
 * - controls: Strudel controls that play the traced impulse response;
 * - native: settings for Strudel's built-in generated reverb that approximate it without an IR.
 */
export function buildProfile(opts = {}) {
  const seed = opts.seed ?? 1;
  const cave = opts.cave ?? generateCave(opts);
  const placed =
    opts.source && opts.mic ? null : placeTransducers(cave, { separation: opts.separation, z: opts.z });
  const source = opts.source ?? placed.source;
  const mic = opts.mic ?? placed.mic;
  const micRadius = opts.micRadius ?? placed?.micRadius ?? 0.5;
  const maxTime = opts.maxTime ?? 6;
  const trace = traceEnergy(cave, source, mic, {
    rays: opts.rays ?? 12000,
    seed,
    maxTime,
    micRadius,
    ...(opts.temperature !== undefined && { temperature: opts.temperature }),
    ...(opts.humidity !== undefined && { humidity: opts.humidity }),
    ...(opts.materials && { materials: opts.materials }),
  });

  const metrics = {};
  let seconds = 0;
  let complete = true;
  OCTAVE_BANDS.forEach((fc, b) => {
    const m = echogramMetrics(trace, b);
    metrics[fc] = { t30: m.t30, edt: m.edt, c80: m.c80, ts: m.ts };
    // Length needed for this band to decay 60 dB.
    const d = decayCurve(echogramPressure(trace, b), 1 / trace.binDt, { truncate: false, onset: 0 });
    const k = d.curveDb.findIndex((v) => v <= -60);
    if (k < 0) complete = false;
    seconds = Math.max(seconds, k < 0 ? maxTime : (k + 1) * trace.binDt);
  });
  seconds = Math.min(maxTime, Math.max(0.3, seconds));

  const full = synthesizeIR(trace, { seed, sampleRate: opts.sampleRate ?? 48000 });
  const n = Math.round(seconds * full.sampleRate);
  const fade = Math.min(n, Math.round(0.02 * full.sampleRate));
  const channels = full.channels.map((ch) => {
    const out = ch.slice(0, n);
    for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade;
    return out;
  });
  const ir = { sampleRate: full.sampleRate, channels };

  const t30 = OCTAVE_BANDS.map((fc) => metrics[fc].t30 ?? metrics[fc].edt);
  const t30mid = (t30[2] + t30[3]) / 2;
  let firstReflection = 0;
  for (let k = trace.direct.bin + 1; k < trace.nbins; k++) {
    if (trace.hist[3][k] > 0) {
      firstReflection = (k - trace.direct.bin) * trace.binDt;
      break;
    }
  }
  const name = opts.name ?? `cave${seed}`;
  const room = opts.room ?? 0.6;
  // Strudel's generated reverb decays 60 dB in `roomsize` seconds while a low-pass glides from
  // `roomlp` to `roomdim`. The response starts white; by the end, the band whose T30 is 0.75 of
  // the 1 kHz value is 20 dB further down, which is where the low-pass should have arrived.
  const native = {
    room,
    roomsize: Number(t30mid.toFixed(2)),
    roomfade: Number(Math.min(0.2, Math.max(0.01, firstReflection)).toFixed(3)),
    roomlp: 15000,
    roomdim: Math.round(frequencyWhereT30Falls(t30, 0.75)),
  };
  return {
    name,
    cave,
    source,
    mic,
    micRadius,
    seconds,
    complete,
    ir,
    wav: encodeWav(ir, { bits: 24 }),
    metrics,
    controls: { ir: name, roomsize: Number(seconds.toFixed(3)), room },
    native,
    summary: {
      name,
      seed,
      volumeM3: Math.round(volume(cave)),
      floorAreaM2: Math.round(floorArea(cave)),
      source,
      mic,
      seconds: Number(seconds.toFixed(3)),
      validBandHz: [88, 11300],
      metrics,
      controls: { ir: name, roomsize: Number(seconds.toFixed(3)), room },
      native,
    },
  };
}
