import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCave,
  caveFromPredicate,
  assertOpen,
  isOpen,
  contour,
  rockDensity,
  perimeter,
  floorArea,
  volume,
  surfaceArea,
  FLOOR_WATER,
} from '../src/generate.mjs';

function componentCount(cave) {
  const { w, h, solid } = cave;
  const seen = new Uint8Array(w * h);
  let count = 0;
  for (let s = 0; s < w * h; s++) {
    if (solid[s] || seen[s]) continue;
    count++;
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const c = stack.pop();
      const x = c % w;
      for (const n of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) {
        if (n < 0 || n >= w * h || solid[n] || seen[n]) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
  }
  return count;
}

test('same seed gives an identical cave, different seeds differ', () => {
  const a = generateCave({ seed: 7 });
  const b = generateCave({ seed: 7 });
  const c = generateCave({ seed: 8 });
  assert.deepEqual(a.solid, b.solid);
  assert.deepEqual(a.ceil, b.ceil);
  assert.deepEqual(a.floorMaterial, b.floorMaterial);
  assert.notDeepEqual(a.solid, c.solid);
});

test('every seed yields one connected chamber system with a closed border', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const cave = generateCave({ seed });
    assert.equal(componentCount(cave), 1, `seed ${seed} has disconnected floor`);
    const { w, h, solid } = cave;
    for (let i = 0; i < w; i++) assert.equal(solid[i] + solid[(h - 1) * w + i], 2);
    for (let j = 0; j < h; j++) assert.equal(solid[j * w] + solid[j * w + w - 1], 2);
    assert.ok(floorArea(cave) > 0.05 * w * h * cave.cell * cave.cell);
  }
});

test('the smoothed contour agrees with the grid: open cells inside, rock cells outside', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const cave = generateCave({ seed });
    const { f, W } = rockDensity(cave);
    for (let j = 0; j < cave.h; j++) {
      for (let i = 0; i < cave.w; i++) {
        const v = f[(j + 1) * W + i + 1];
        if (cave.solid[j * cave.w + i]) assert.ok(v > 0.5 + 1e-6, `seed ${seed} rock cell ${i},${j} density ${v}`);
        else assert.ok(v < 0.5 - 1e-6, `seed ${seed} open cell ${i},${j} density ${v}`);
      }
    }
  }
});

test('seeds differ in scale, and fixing one option keeps the outline and the other traits', () => {
  const volumes = Array.from({ length: 20 }, (_, i) => volume(generateCave({ seed: i + 1 })));
  assert.ok(Math.max(...volumes) / Math.min(...volumes) > 5, `volumes ${volumes.map(Math.round)}`);
  const base = generateCave({ seed: 7 });
  const scaled = generateCave({ seed: 7, cell: 0.5 });
  assert.equal(scaled.cell, 0.5);
  assert.deepEqual(scaled.solid, base.solid);
  assert.deepEqual(scaled.floorMaterial, base.floorMaterial);
});

test('ceilings stay within bounds and pools exist', () => {
  const cave = generateCave({ seed: 3, minCeil: 2, maxCeil: 7 });
  for (const v of cave.ceil) assert.ok(v >= 2 - 1e-6 && v <= 7 + 1e-6);
  assert.ok(cave.floorMaterial.includes(FLOOR_WATER));
});

test('positions inside rock are rejected', () => {
  const cave = generateCave({ seed: 2 });
  assert.throws(() => assertOpen(cave, { x: 0.1, y: 0.1 }, 'source'), /source/);
  let open;
  for (let c = 0; c < cave.solid.length && !open; c++) {
    if (!cave.solid[c]) open = { x: ((c % cave.w) + 0.5) * cave.cell, y: (Math.floor(c / cave.w) + 0.5) * cave.cell };
  }
  assert.doesNotThrow(() => assertOpen(cave, open));
  assert.ok(isOpen(cave, open.x, open.y));
});

test('contour perimeter matches analytic shapes within 2%', () => {
  const rect = caveFromPredicate({
    width: 40,
    height: 30,
    cell: 0.25,
    ceiling: 4,
    inside: (x, y) => x > 5 && x < 35 && y > 5 && y < 25,
  });
  assert.ok(Math.abs(perimeter(rect) / (2 * (30 + 20)) - 1) < 0.02, 'axis-aligned rectangle');

  const disc = caveFromPredicate({
    width: 40,
    height: 40,
    cell: 0.25,
    ceiling: 4,
    inside: (x, y) => Math.hypot(x - 20, y - 20) < 14,
  });
  assert.ok(Math.abs(perimeter(disc) / (2 * Math.PI * 14) - 1) < 0.02, 'disc');

  // 30-degree rotated rectangle: a cell-face staircase would overshoot by up to 4/pi.
  const ang = Math.PI / 6;
  const rot = caveFromPredicate({
    width: 60,
    height: 60,
    cell: 0.25,
    ceiling: 4,
    inside: (x, y) => {
      const u = (x - 30) * Math.cos(ang) + (y - 30) * Math.sin(ang);
      const v = -(x - 30) * Math.sin(ang) + (y - 30) * Math.cos(ang);
      return Math.abs(u) < 12 && Math.abs(v) < 7;
    },
  });
  assert.ok(Math.abs(perimeter(rot) / (2 * (24 + 14)) - 1) < 0.02, 'rotated rectangle');
});

test('contour normals are unit length and point into open cave', () => {
  const cave = generateCave({ seed: 5 });
  const seg = contour(cave);
  assert.ok(seg.length > 0);
  for (let k = 0; k < seg.length; k += 6) {
    assert.ok(Math.abs(Math.hypot(seg[k + 4], seg[k + 5]) - 1) < 1e-9);
    const mx = (seg[k] + seg[k + 2]) / 2 + seg[k + 4] * cave.cell;
    const my = (seg[k + 1] + seg[k + 3]) / 2 + seg[k + 5] * cave.cell;
    const wx = (seg[k] + seg[k + 2]) / 2 - seg[k + 4] * cave.cell;
    const wy = (seg[k + 1] + seg[k + 3]) / 2 - seg[k + 5] * cave.cell;
    assert.ok(isOpen(cave, mx, my) || !isOpen(cave, wx, wy), `segment ${k / 6} normal points into rock`);
  }
});

test('volume and surface area of a box', () => {
  const box = caveFromPredicate({
    width: 30,
    height: 20,
    cell: 0.25,
    ceiling: 5,
    inside: (x, y) => x > 5 && x < 25 && y > 5 && y < 15,
  });
  assert.ok(Math.abs(volume(box) / (20 * 10 * 5) - 1) < 0.01);
  const expected = 2 * 20 * 10 + 2 * (20 + 10) * 5;
  assert.ok(Math.abs(surfaceArea(box) / expected - 1) < 0.03, `surface ${surfaceArea(box)} vs ${expected}`);
});
