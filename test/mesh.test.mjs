import test from 'node:test';
import assert from 'node:assert/strict';
import { makeMesh, insideMesh, intersectMesh, flattenMesh } from '../src/mesh.mjs';
import { caveFromPredicate, volume } from '../src/generate.mjs';
import { traceEnergy, echogramMetrics } from '../src/trace.mjs';
import { surface, uniformMaterials } from '../src/materials.mjs';
import { mulberry32 } from '../src/rng.mjs';
import { boxChords, diffuseDecayT60 } from '../src/theory.mjs';

const near = (got, want, tol, what) => assert.ok(Math.abs(got / want - 1) < tol, `${what}: ${got} vs ${want}`);

/** Cross-section in (x, z), listed counter-clockwise and star-shaped from its first corner, drawn out along y. */
function prism(section, depth) {
  const n = section.length;
  const positions = [0, depth].flatMap((y) => section.flatMap(([x, z]) => [x, y, z]));
  const indices = [];
  for (let k = 1; k < n - 1; k++) indices.push(0, k, k + 1, n, n + k + 1, n + k);
  for (let k = 0; k < n; k++) {
    const l = (k + 1) % n;
    indices.push(k, n + k, n + l, k, n + l, l);
  }
  return makeMesh({ positions, indices });
}
const boxMesh = (X, Y, Z) => prism([[0, 0], [X, 0], [X, Z], [0, Z]], Y);

function sphere(R, rows = 48) {
  const cols = 2 * rows;
  const at = (i, j) => {
    const a = (Math.PI * i) / rows;
    const b = (2 * Math.PI * (j % cols)) / cols;
    return [R * Math.sin(a) * Math.cos(b), R * Math.sin(a) * Math.sin(b), R * Math.cos(a)];
  };
  const positions = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      positions.push(...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j), ...at(i + 1, j + 1), ...at(i, j + 1));
    }
  }
  return makeMesh({ positions });
}

const meanT30 = (space, src, mic, opts) => {
  const seeds = [1, 2, 3, 4, 5, 6];
  let sum = 0;
  for (const seed of seeds) {
    const trace = traceEnergy(space, src, mic, { rays: 6000, seed, air: false, ...opts });
    assert.ok(trace.stats.escaped <= 2, `${trace.stats.escaped} rays leaked out of a closed mesh`);
    sum += echogramMetrics(trace, 3).t30;
  }
  return sum / seeds.length;
};

test('nearest hits match a search over every triangle', () => {
  const r = mulberry32(3);
  const positions = [];
  const triangles = [];
  for (let t = 0; t < 400; t++) {
    const at = [r() * 10, r() * 10, r() * 10];
    const corners = [0, 1, 2].map(() => at.map((v) => v + 2 * r() - 1));
    positions.push(...corners.flat());
    triangles.push(makeMesh({ positions: corners.flat() }));
  }
  const all = makeMesh({ positions });
  let hits = 0;
  for (let k = 0; k < 2000; k++) {
    const p = [r() * 10, r() * 10, r() * 10];
    const v = [r() - 0.5, r() - 0.5, r() - 0.5];
    // Some rays run along an axis, where a slab test divides by zero.
    if (k % 10 === 0) v[k % 3] = v[(k + 1) % 3] = 0;
    const len = Math.hypot(...v);
    const d = v.map((x) => x / len);
    const want = Math.min(...triangles.map((m) => intersectMesh(m, p, d, {}).t));
    assert.equal(intersectMesh(all, p, d, {}).t, want);
    if (want < Infinity) hits++;
  }
  assert.ok(hits > 500 && hits < 2000, `${hits} hits`);
});

test('a box mesh decays like the exact solution for its shape', () => {
  const mesh = boxMesh(20, 10, 5);
  for (const alpha of [0.2, 0.5]) {
    const exact = diffuseDecayT60(boxChords([20, 10, 5], 200000, 7), alpha);
    const got = meanT30(mesh, { x: 3, y: 3, z: 1.7 }, { x: 12, y: 6, z: 1.5 }, { maxTime: Math.max(1.5, exact * 1.8), materials: uniformMaterials(alpha, 1) });
    near(got, exact, 0.05, `alpha ${alpha}`);
  }
});

test('a sphere mesh, curved in every direction, decays like the exact solution', () => {
  // Chords of a sphere from a cosine-weighted start have density l / (2 R^2) up to 2 R.
  const R = 6;
  const r = mulberry32(5);
  const chords = Float64Array.from({ length: 200000 }, () => 2 * R * Math.sqrt(r()));
  const exact = diffuseDecayT60(chords, 0.2);
  const got = meanT30(sphere(R), { x: 2, y: 1, z: -2 }, { x: -2, y: -1, z: 2 }, { maxTime: exact * 1.8, materials: uniformMaterials(0.2, 1) });
  near(got, exact, 0.05, 'sphere');
});

test('mirror-like walls give the same sound from a mesh and from the same cave', () => {
  const cave = caveFromPredicate({ width: 16, height: 14, cell: 0.25, ceiling: 4, inside: (x, y) => x > 2 && x < 14 && y > 2 && y < 12 });
  const opts = { maxTime: 2.5, materials: uniformMaterials(0.15, 0.3) };
  const a = meanT30(boxMesh(12, 10, 4), { x: 3, y: 3, z: 1.5 }, { x: 9, y: 7, z: 1.5 }, opts);
  const b = meanT30(cave, { x: 5, y: 5, z: 1.5 }, { x: 11, y: 9, z: 1.5 }, opts);
  near(a, b, 0.05, 'mesh against cave');
});

test('floors, walls and ceilings use their own materials', () => {
  const hit = (d) => intersectMesh(boxMesh(4, 4, 4), [2, 2, 2], d, {});
  const down = hit([0, 0, -1]);
  assert.deepEqual([down.t, down.kind, down.nz], [2, 'floor', 1]);
  assert.equal(hit([0, 0, 1]).kind, 'ceiling');
  assert.equal(hit([1, 0, 0]).kind, 'wall');
});

test('named surfaces keep their own absorption when triangles are reordered', () => {
  // 64 triangles facing down over the plane z = 1, alternately absorbing everything and nothing.
  const positions = [];
  const surfaces = [];
  for (let i = 0; i < 64; i++) {
    const [x, y] = [(i % 8) * 2, Math.floor(i / 8) * 2];
    // A triangle without area, dropped on the way, must not shift the names.
    if (i === 10) positions.push(x, y, 1, x, y, 1, x, y, 1), surfaces.push('dropped');
    positions.push(x, y, 1, x + 1, y, 1, x, y + 1, 1);
    surfaces.push(i % 3 ? 'hard' : 'soft');
  }
  const mesh = makeMesh({ positions, surfaces });
  for (let i = 0; i < 64; i++) {
    const p = [(i % 8) * 2 + 0.2, Math.floor(i / 8) * 2 + 0.2, 0];
    assert.equal(intersectMesh(mesh, p, [0, 0, 1], {}).kind, i % 3 ? 'hard' : 'soft');
  }
  // A cube whose lid takes everything decays like one whose materials name the ceiling.
  const c = [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0, 0, 4], [4, 0, 4], [4, 4, 4], [0, 4, 4]];
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const names = indices.filter((_, k) => k % 3 === 0).map((_, t) => (t === 2 || t === 3 ? 'lid' : 'rest'));
  const [hard, soft] = [0.1, 0.9].map((a) => surface(new Array(7).fill(a), 1));
  const run = (surfaces, materials) => traceEnergy(makeMesh({ positions: c.flat(), indices, surfaces }), { x: 1, y: 1, z: 1 }, { x: 3, y: 3, z: 2 }, { rays: 2000, maxTime: 1, materials });
  assert.deepEqual(run(names, { lid: soft, rest: hard }).hist, run(undefined, { wall: hard, ceiling: soft, floor: { 0: hard } }).hist);
  assert.throws(() => run(names, { lid: soft }), /no material for surface rest/);
});

test('a hole lets sound out, and positions outside the mesh are refused', () => {
  const at = { x: 2, y: 2, z: 2 };
  assert.equal(insideMesh(boxMesh(4, 4, 4), at), true);
  assert.equal(insideMesh(boxMesh(4, 4, 4), { x: 5, y: 2, z: 2 }), false);
  assert.throws(() => traceEnergy(boxMesh(4, 4, 4), { x: 5, y: 2, z: 2 }, at, { rays: 1 }), /source/);
  // A triangle removed from the ceiling of a 4 m cube.
  const c = [[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 4, 0], [0, 0, 4], [4, 0, 4], [4, 4, 4], [0, 4, 4]];
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
  const open = makeMesh({ positions: c.flat(), indices });
  const trace = traceEnergy(open, { x: 1, y: 1, z: 1 }, at, { rays: 2000, maxTime: 2, materials: uniformMaterials(0.02, 1) });
  assert.ok(trace.stats.escaped > 1900, `${trace.stats.escaped} of 2000 left`);
});

test('flattening keeps volume over a sloping floor, and heights above that floor', () => {
  // Floor and ceiling climb 4 m over 12 m.
  const { cave, kept, place } = flattenMesh(prism([[0, 0], [12, 4], [12, 7], [0, 3]], 8), { cell: 0.25 });
  near(volume(cave), 12 * 8 * 3, 0.01, 'volume');
  near(kept, 1, 1e-9, 'kept');
  const p = place({ x: 9, y: 4, z: 4.5 });
  assert.ok(Math.abs(p.z - 1.5) < 0.05, `height ${p.z}`);
});

test('flattening drops the lower of two spaces and says how much was lost', () => {
  // A 12 m gallery, 3 m high, over a 1 m high crawlway of the same plan.
  const slab = (z0, z1) => [[0, z0], [12, z0], [12, z1], [0, z1]];
  const positions = [];
  const indices = [];
  for (const section of [slab(0, 1), slab(2, 5)]) {
    const base = positions.length / 3;
    for (const y of [0, 6]) for (const [x, z] of section) positions.push(x, y, z);
    for (const t of [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]) indices.push(base + t);
    for (let k = 0; k < 4; k++) {
      const l = (k + 1) % 4;
      indices.push(base + k, base + 4 + k, base + 4 + l, base + k, base + 4 + l, base + l);
    }
  }
  const { cave, kept, place } = flattenMesh(makeMesh({ positions, indices }));
  near(kept, 0.75, 1e-6, 'kept');
  near(volume(cave), 12 * 6 * 3, 0.01, 'volume');
  assert.throws(() => place({ x: 6, y: 3, z: 0.5 }), /outside/);
});
