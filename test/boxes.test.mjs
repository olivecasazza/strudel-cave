import test from 'node:test';
import assert from 'node:assert/strict';
import { caveFromPredicate } from '../src/generate.mjs';
import { traceEnergy, echogramMetrics } from '../src/trace.mjs';
import { surface } from '../src/materials.mjs';

const room = (x1) => caveFromPredicate({ width: 14, height: 8, cell: 0.1, ceiling: 4, inside: (x, y) => x > 1 && x < x1 && y > 1 && y < 7 });
const s = surface([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1], 1);
const materials = { wall: s, ceiling: s, floor: { 0: s, 1: s, 2: s } };
const run = (cave, mic, boxes = []) => traceEnergy(cave, { x: 3, y: 3, z: 1.5 }, mic, { rays: 20000, maxTime: 2, air: false, materials, boxes });
const t30 = (trace) => echogramMetrics(trace, 3).t30;
const near = { x: 4.5, y: 5, z: 1.4 };
const wall = { x: 6.5, y: 4, hx: 0.5, hy: 4, z0: -1, z1: 5, material: s };

test('a box across a room acts as the wall it replaces, and shields what is behind it', () => {
  const small = t30(run(room(6), near));
  assert.ok(Math.abs(t30(run(room(13), near, [wall])) / small - 1) < 0.04);
  assert.ok(t30(run(room(13), near)) > 1.1 * small, 'without the box the room is larger');
  // The same wall, described turned by 90 degrees.
  const turned = { ...wall, hx: 4, hy: 0.5, angle: Math.PI / 2 };
  assert.ok(Math.abs(t30(run(room(13), near, [turned])) / small - 1) < 0.04);
  const behind = run(room(13), { x: 10, y: 4, z: 1.5 }, [wall]);
  assert.equal(behind.direct.visible, false);
  const total = (trace) => trace.hist[3].reduce((a, b) => a + b, 0);
  // A ray stepping off a wall right at the box can land inside it; such leaks must stay negligible.
  const leak = total(behind) / total(run(room(13), { x: 10, y: 4, z: 1.5 }));
  assert.ok(leak < 1e-4, `leak ${leak}`);
});

test('a low absorbing box shortens the decay by the absorption it adds', () => {
  const soft = surface([1, 1, 1, 1, 1, 1, 1], 1);
  const mic = { x: 11, y: 5.5, z: 1.4 };
  const box = { x: 7, y: 4, hx: 1, hy: 1, z0: -0.5, z1: 1, material: soft };
  // Eyring, for 12 x 6 x 4 m: the box covers 4 m2 of floor and shows 12 m2 of faces.
  const eyring = (V, S, A) => (0.161 * V) / (-S * Math.log(1 - A / S));
  const expected = eyring(284, 296, 0.1 * 284 + 12) / eyring(288, 288, 28.8);
  const got = t30(run(room(13), mic, [box])) / t30(run(room(13), mic));
  assert.ok(Math.abs(got / expected - 1) < 0.08, `ratio ${got}, expected ${expected}`);
});
