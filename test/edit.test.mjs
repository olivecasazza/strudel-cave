import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProfile } from '../src/profile.mjs';
import { generateCave, isOpen, wallDistance } from '../src/generate.mjs';
import { brush, clearance, connected, copyCave, fillAll, refreshCeiling } from '../src/edit.mjs';
import { createLiveCave } from '../src/live.mjs';
import { cave as strudelCave } from '../src/strudel.mjs';
import { simulate } from '../src/view.mjs';

const OPTS = { seed: 9, rays: 800, maxTime: 6 };
const built = buildProfile(OPTS);
const t1k = (p) => p.metrics[1000].t30;

const scopeOf = (sounds = {}) => ({ samples: async (map) => void Object.assign(sounds, map), register() {} });
const event = (c) => c.fx({ withValue: (f) => f({}) });

test('the brush opens and fills rock, never the border or the ground under S and R', () => {
  const cave = copyCave(built.cave);
  const all = { x: 0, y: 0, radius: 1000, micRadius: built.micRadius };
  assert.ok(brush(cave, { ...all, open: true }));
  assert.equal(cave.solid.filter((s) => s).length, 2 * cave.w + 2 * cave.h - 4, 'only the border is rock');
  assert.ok(brush(cave, { ...all, open: false, keep: [built.source, built.mic] }));
  const d = wallDistance(cave);
  for (const p of [built.source, built.mic]) {
    assert.ok(isOpen(cave, p.x, p.y));
    assert.ok(d[Math.floor(p.y / cave.cell) * cave.w + Math.floor(p.x / cave.cell)] >= clearance(cave, built.micRadius) - 1.5 * cave.cell);
  }
  assert.equal(brush(cave, { ...all, open: false, keep: [built.source, built.mic] }), false, 'nothing left to fill');
});

test('refreshing the ceiling of an unedited cave changes nothing; a wider chamber gets taller', () => {
  const cave = generateCave({ seed: 9 });
  const before = cave.ceil.slice();
  refreshCeiling(cave);
  assert.ok(cave.ceil.every((v, c) => Math.abs(v - before[c]) < 1e-4));
  brush(cave, { ...built.source, radius: 8, open: true });
  refreshCeiling(cave);
  const c = Math.floor(built.source.y / cave.cell) * cave.w + Math.floor(built.source.x / cave.cell);
  assert.ok(cave.ceil[c] >= before[c]);
  assert.ok(cave.ceil.some((v, k) => v > before[k] + 0.5));
});

test('a playing pattern follows the edits: each edit plays on another orbit', async () => {
  const sounds = {};
  const c = await strudelCave(OPTS, scopeOf(sounds));
  const before = event(c);
  await c.editor.clear();
  const small = event(c);
  const { w, h, cell } = c.editor.state.cave;
  await c.editor.dot({ x: (w * cell) / 2, y: (h * cell) / 2 }, { radius: 1000, open: true });
  const large = event(c);
  c.editor.stop();
  assert.equal(new Set([before, small, large].map((e) => e.orbit)).size, 3);
  for (const e of [before, small, large]) assert.ok(sounds[e.ir], `${e.ir} is registered`);
});

test('walling the receiver off silences the reverb, and opening it again brings it back', async () => {
  const c = await strudelCave(OPTS, scopeOf());
  const { source, mic, cave } = c.editor.state;
  const wall = { x: (source.x + mic.x) / 2, y: (source.y + mic.y) / 2 };
  fillAll(cave, source, mic, 1);
  assert.ok(connected(cave, source, mic));
  await c.editor.dot(wall, { radius: 1.2, open: false });
  assert.equal(connected(cave, source, mic), false);
  assert.equal(event(c).room, 0);
  await c.editor.dot(wall, { radius: 1.2, open: true });
  assert.equal(event(c).room, 0.6);
  c.editor.stop();
});

test('edits during a trace are not lost, and a stale full trace never replaces a newer one', async () => {
  const seen = [];
  const pending = [];
  const tracer = () => ({ run: (opts) => new Promise((resolve) => pending.push({ opts, resolve })), stop() {} });
  const live = createLiveCave(built, OPTS, { publish: async (r) => void seen.push(r.tag), tracer });
  const answer = (tag) => pending.shift().resolve({ tag, seconds: 1, metrics: built.metrics });
  const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  live.clear();
  await tick(350);
  assert.equal(pending.length, 2, 'a preview and, after the pause, a full trace');
  live.reset();
  live.move('mic', live.state.mic);
  answer('preview 1');
  await tick();
  answer('stale full');
  await tick();
  answer('preview of the last edit');
  await tick();
  live.stop();
  assert.deepEqual(seen, ['preview 1', 'preview of the last edit']);
});

test('randomize swaps in the cave of another seed, and reset undoes the edits made to it', async () => {
  const sounds = {};
  const c = await strudelCave(OPTS, scopeOf(sounds));
  const before = event(c);
  await c.editor.randomize(23);
  const { state } = c.editor;
  const fresh = generateCave({ seed: state.seed });
  assert.equal(state.cave.cell, fresh.cell);
  assert.deepEqual(state.cave.solid, fresh.solid);
  assert.notEqual(event(c).ir, before.ir);
  assert.ok(sounds[event(c).ir]);
  await c.editor.clear();
  await c.editor.reset();
  assert.deepEqual(state.cave.solid, fresh.solid);
  c.editor.stop();
});

test('the energy view starts at the source, spreads, and only loses energy', () => {
  const { field, paths, duration } = simulate(built, { energy: true });
  const { w, cell, solid } = built.cave;
  const totals = field.map((f) => f.reduce((a, v) => a + v, 0));
  assert.ok(Math.abs(totals[0] - 1) < 0.1, `${totals[0]} at the start`);
  assert.ok(totals.every((v, k) => k === 0 || v <= 1.05 * totals[k - 1]));
  const reach = (duration * 343) / field.length + cell;
  const lit = (f) => [...f.keys()].filter((k) => f[k] > 0);
  for (const k of lit(field[0])) {
    assert.ok(Math.hypot(((k % w) + 0.5) * cell - built.source.x, (Math.floor(k / w) + 0.5) * cell - built.source.y) <= reach);
  }
  assert.ok(lit(field.at(-1)).length > 5 * lit(field[0]).length);
  assert.ok(paths.every((p) => p.every((s, i) => i === 0 || Math.abs(s.d0 - p[i - 1].d1) < 1e-6)));
  assert.ok(field.at(-1).reduce((a, v, k) => a + (solid[k] ? v : 0), 0) < 0.1 * totals.at(-1), 'the sound stays out of the rock');
});

test('the rough preview decays like the full trace', () => {
  const rough = buildProfile({ ...OPTS, rays: 1500, maxTime: 2.5 });
  const full = buildProfile({ ...OPTS, rays: 12000 });
  assert.ok(Math.abs(t1k(rough) / t1k(full) - 1) < 0.15, `${t1k(rough)} s against ${t1k(full)} s`);
});

test('after the pointer rests, the full trace gives an opened-up cave its longer tail', async () => {
  const seen = [];
  const live = createLiveCave(built, { seed: 9, rays: 3000 }, { publish: async (r) => void seen.push(r) });
  live.clear();
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const { w, h, cell } = live.state.cave;
  live.dot({ x: (w * cell) / 2, y: (h * cell) / 2 }, { radius: 1000, open: true });
  await new Promise((resolve) => setTimeout(resolve, 6000));
  live.stop();
  const [small, large] = seen.filter((r) => r.full);
  assert.ok(large.seconds > 1.5 * small.seconds, `${large.seconds} s opened up, ${small.seconds} s filled`);
  assert.ok(t1k(large) > 1.5 * t1k(small));
});
