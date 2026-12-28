import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProfile, placeTransducers } from '../src/profile.mjs';
import {
  generateCave,
  caveFromPredicate,
  isOpen,
  wallDistance,
  cellIndex,
  volume,
  surfaceArea,
} from '../src/generate.mjs';
import { decodeWav } from '../src/wav.mjs';
import { cave as strudelCave } from '../src/strudel.mjs';

const OPTS = { seed: 3, rays: 5000, maxTime: 5 };
const profile = buildProfile(OPTS);

test('transducers sit in open cave with clearance, about the requested distance apart', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const cave = generateCave({ seed });
    const { source, mic, micRadius } = placeTransducers(cave, { separation: 6 });
    const dist = wallDistance(cave);
    const c = cellIndex(cave, mic.x, mic.y);
    assert.ok(isOpen(cave, source.x, source.y) && isOpen(cave, mic.x, mic.y));
    // The detection sphere clears the wall, the floor and the ceiling.
    assert.ok(dist[c] - cave.cell / 2 > micRadius, `seed ${seed} wall clearance`);
    assert.ok(mic.z - micRadius > 0 && mic.z + micRadius < cave.ceil[c], `seed ${seed} vertical clearance`);
    assert.ok(Math.abs(Math.hypot(mic.x - source.x, mic.y - source.y) - 6) < 1, `seed ${seed} separation`);
  }
});

test('a receiver in a 1 m corridor gets a smaller detection sphere instead of failing', () => {
  // 4 x 4 m room with a 1 m wide corridor; 6 m from the room centre is inside the corridor.
  const tight = caveFromPredicate({
    width: 30,
    height: 14,
    cell: 0.25,
    ceiling: 3,
    inside: (x, y) => (x > 5 && x < 9 && y > 5 && y < 9) || (x >= 9 && x < 25 && y > 6.5 && y < 7.5),
  });
  const { source, mic, micRadius } = placeTransducers(tight);
  assert.ok(source.x < 9 && mic.x > 9, `source ${source.x}, receiver ${mic.x}`);
  assert.equal(micRadius, 0.2);
  assert.ok(buildProfile({ cave: tight, seed: 1, rays: 2000, maxTime: 2 }).seconds > 0.3);
});

test('the profile carries a stereo impulse response whose length the Strudel controls state', () => {
  assert.equal(profile.name, 'cave3');
  assert.equal(profile.ir.channels.length, 2);
  const wav = decodeWav(profile.wav);
  assert.equal(wav.sampleRate, 48000);
  assert.equal(wav.channels[0].length, Math.round(profile.seconds * 48000));
  // Strudel cuts a loaded impulse response to roomsize seconds, so the two must agree.
  assert.ok(Math.abs(profile.controls.roomsize - profile.seconds) < 0.001);
  assert.equal(profile.controls.ir, profile.name);
  // The last 20 ms fade to silence so the cut is not audible.
  const tail = wav.channels[0].slice(-10);
  assert.ok(tail.every((v) => Math.abs(v) < 1e-3));
});

test('the response is long enough for every band to decay 60 dB', () => {
  assert.equal(profile.complete, true);
  const longest = Math.max(...Object.values(profile.metrics).map((m) => m.t30));
  assert.ok(profile.seconds >= 0.9 * longest, `${profile.seconds} s for T30 ${longest} s`);
  assert.ok(profile.seconds < OPTS.maxTime);
});

test('decay time falls toward high frequencies, and the built-in reverb settings follow it', () => {
  const t = (fc) => profile.metrics[fc].t30;
  assert.ok(t(250) > t(1000) && t(1000) > t(4000) && t(4000) > t(8000));
  const n = profile.native;
  assert.ok(Math.abs(n.roomsize - (t(500) + t(1000)) / 2) < 0.01);
  // The low-pass ends in the band whose decay is 0.75 of the 1 kHz decay time.
  assert.ok(n.roomdim < n.roomlp, `dim ${n.roomdim} lp ${n.roomlp}`);
  const at = (f) => {
    const fcs = [1000, 2000, 4000, 8000];
    for (let i = 0; i < 3; i++) {
      if (f >= fcs[i] && f <= fcs[i + 1]) {
        const w = Math.log(f / fcs[i]) / Math.log(2);
        return t(fcs[i]) * (1 - w) + t(fcs[i + 1]) * w;
      }
    }
    return t(8000);
  };
  assert.ok(Math.abs(at(n.roomdim) / t(1000) - 0.75) < 0.03, `T30 at roomdim / T30(1k) = ${at(n.roomdim) / t(1000)}`);
  assert.ok(n.roomfade >= 0.01 && n.roomfade <= 0.2);
});

test('same seed is byte-identical', () => {
  assert.deepEqual(buildProfile(OPTS).wav, profile.wav);
});

test('scaling the cave by its cell size scales the decay with the mean free path', () => {
  // The same cave at twice the scale: chambers, and so the mean free path 4V/S, grow.
  const build = (cell) => buildProfile({ seed: 3, rays: 5000, maxTime: 8, cell, width: 120 * cell, height: 80 * cell, maxCeil: 30 });
  const mfp = (p) => (4 * volume(p.cave)) / surfaceArea(p.cave);
  const small = build(0.5);
  const large = build(1);
  const geometry = mfp(large) / mfp(small);
  const decay = large.metrics[1000].t30 / small.metrics[1000].t30;
  assert.ok(geometry > 1.4, `mean free path ratio ${geometry}`);
  // A profile that ignored the cave would give a decay ratio of 1.
  assert.ok(Math.abs(decay / geometry - 1) < 0.15, `decay ratio ${decay}, mean free path ratio ${geometry}`);
});

test('the Strudel adapter registers the response under the name the pattern controls use', async () => {
  const registered = {};
  const sounds = {};
  const scope = {
    samples: async (map) => Object.assign(sounds, map),
    register: (name, fn) => (registered[name] = fn),
  };
  const c = await strudelCave(OPTS, scope);
  assert.deepEqual(Object.keys(sounds), ['cave3']);
  const bytes = new Uint8Array(await (await fetch(sounds.cave3[0])).arrayBuffer());
  assert.deepEqual(bytes, profile.wav);
  // A stand-in pattern of one event.
  const pat = { withValue: (f) => f({ s: 'bd' }) };
  const { orbit, ...controls } = registered.cave(c, pat);
  assert.deepEqual(controls, { s: 'bd', ir: 'cave3', roomsize: c.seconds, room: 0.6 });
  assert.ok(orbit > 1, 'the reverb has an orbit of its own');
  assert.equal(await strudelCave(OPTS, scope), c, 'evaluating again keeps the cave');
  await assert.rejects(() => strudelCave(OPTS, {}), /scope\.samples is missing/);
});
