import { makeCave } from './generate.mjs';

const LEAF = 4;
const STRIDE = 12; // corner, two edges, unit normal

/**
 * A closed triangle mesh to trace in place of a cave. `positions` holds x, y, z per vertex in
 * metres with z up; `indices` holds three vertices per triangle, or is omitted for a plain list
 * of triangles. Winding does not matter. Holes let sound out, like an open cave mouth.
 *
 * `surfaces` optionally names the surface of each triangle; `materials` for the trace is then
 * keyed by those names instead of by wall, ceiling and floor.
 */
export function makeMesh({ positions, indices, surfaces }) {
  const count = (indices ? indices.length : positions.length / 3) / 3;
  if (!Number.isInteger(count) || count === 0) throw new Error('a mesh needs whole triangles');
  if (surfaces && surfaces.length !== count) throw new Error(`${surfaces.length} surfaces for ${count} triangles`);
  const kept = [];
  const raw = new Float64Array(count * STRIDE);
  const box = new Float64Array(count * 6);
  let n = 0;
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => 3 * (indices ? indices[t * 3 + k] : t * 3 + k));
    const o = n * STRIDE;
    for (let k = 0; k < 3; k++) {
      raw[o + k] = positions[a + k];
      raw[o + 3 + k] = positions[b + k] - positions[a + k];
      raw[o + 6 + k] = positions[c + k] - positions[a + k];
      box[n * 6 + k] = Math.min(positions[a + k], positions[b + k], positions[c + k]);
      box[n * 6 + 3 + k] = Math.max(positions[a + k], positions[b + k], positions[c + k]);
    }
    const nx = raw[o + 4] * raw[o + 8] - raw[o + 5] * raw[o + 7];
    const ny = raw[o + 5] * raw[o + 6] - raw[o + 3] * raw[o + 8];
    const nz = raw[o + 3] * raw[o + 7] - raw[o + 4] * raw[o + 6];
    const len = Math.hypot(nx, ny, nz);
    if (!Number.isFinite(len)) throw new Error(`triangle ${t} has a missing or invalid vertex`);
    if (len === 0) continue; // no area, nothing to hit
    raw[o + 9] = nx / len;
    raw[o + 10] = ny / len;
    raw[o + 11] = nz / len;
    if (surfaces) kept.push(surfaces[t]);
    n++;
  }
  if (n === 0) throw new Error('every triangle in the mesh has zero area');

  // Bounding volume hierarchy, split at the median along the longest axis.
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  const bounds = new Float64Array(n * 2 * 6);
  const first = new Uint32Array(n * 2); // first triangle of a leaf, or first of two child nodes
  const size = new Uint32Array(n * 2); // triangles in a leaf, 0 for an inner node
  let nodes = 1;
  const build = (node, s, e) => {
    const b = bounds.subarray(node * 6, node * 6 + 6);
    b.fill(Infinity, 0, 3).fill(-Infinity, 3, 6);
    for (let i = s; i < e; i++) {
      for (let k = 0; k < 3; k++) {
        b[k] = Math.min(b[k], box[order[i] * 6 + k]);
        b[k + 3] = Math.max(b[k + 3], box[order[i] * 6 + 3 + k]);
      }
    }
    if (e - s <= LEAF) {
      first[node] = s;
      size[node] = e - s;
      return;
    }
    const ext = [b[3] - b[0], b[4] - b[1], b[5] - b[2]];
    const axis = ext.indexOf(Math.max(...ext));
    const mid2 = (t) => box[t * 6 + axis] + box[t * 6 + 3 + axis];
    order.subarray(s, e).sort((p, q) => mid2(p) - mid2(q));
    const child = nodes;
    nodes += 2;
    first[node] = child;
    const mid = (s + e) >> 1;
    build(child, s, mid);
    build(child + 1, mid, e);
  };
  build(0, 0, n);
  const tri = new Float64Array(n * STRIDE);
  for (let i = 0; i < n; i++) tri.set(raw.subarray(order[i] * STRIDE, (order[i] + 1) * STRIDE), i * STRIDE);
  return {
    tri,
    bounds: bounds.slice(0, nodes * 6),
    first: first.slice(0, nodes),
    size: size.slice(0, nodes),
    surfaces: surfaces && Array.from(order, (t) => kept[t]),
  };
}

/** Distance at which a ray enters a node's box, or Infinity when it misses it before tMax. */
function enter(bounds, node, p, ix, iy, iz, tMax) {
  const o = node * 6;
  const x0 = (bounds[o] - p[0]) * ix;
  const x1 = (bounds[o + 3] - p[0]) * ix;
  const y0 = (bounds[o + 1] - p[1]) * iy;
  const y1 = (bounds[o + 4] - p[1]) * iy;
  const z0 = (bounds[o + 2] - p[2]) * iz;
  const z1 = (bounds[o + 5] - p[2]) * iz;
  const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), 0);
  const far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), tMax);
  // Slack keeps rounding from skipping a triangle lying in a face of its box.
  return near <= far + 1e-9 ? near : Infinity;
}

/** Distance to triangle i along the ray, or Infinity. Shared edges belong to both triangles. */
function hitTriangle(tri, i, p, d) {
  const o = i * STRIDE;
  const ax = tri[o + 3], ay = tri[o + 4], az = tri[o + 5];
  const bx = tri[o + 6], by = tri[o + 7], bz = tri[o + 8];
  const hx = d[1] * bz - d[2] * by;
  const hy = d[2] * bx - d[0] * bz;
  const hz = d[0] * by - d[1] * bx;
  const det = ax * hx + ay * hy + az * hz;
  if (det === 0) return Infinity;
  const sx = p[0] - tri[o], sy = p[1] - tri[o + 1], sz = p[2] - tri[o + 2];
  const u = (sx * hx + sy * hy + sz * hz) / det;
  if (!(u >= -1e-9 && u <= 1 + 1e-9)) return Infinity;
  const qx = sy * az - sz * ay;
  const qy = sz * ax - sx * az;
  const qz = sx * ay - sy * ax;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
  if (!(v >= -1e-9 && u + v <= 1 + 1e-9)) return Infinity;
  const t = (bx * qx + by * qy + bz * qz) / det;
  return t > 0 ? t : Infinity;
}

const stack = new Uint32Array(128);
const inverse = (x) => 1 / (x || 1e-300);

/**
 * Nearest triangle along a unit direction, written to `out` as { t, kind, nx, ny, nz } with the
 * normal facing the ray. `kind` is the triangle's surface name; without names, surfaces within
 * 45 degrees of level are floor or ceiling and others wall.
 */
export function intersectMesh(mesh, p, d, out) {
  const { tri, bounds, first, size } = mesh;
  const ix = inverse(d[0]), iy = inverse(d[1]), iz = inverse(d[2]);
  let best = Infinity;
  let hit = -1;
  let top = 0;
  stack[top++] = 0;
  while (top > 0) {
    const node = stack[--top];
    if (enter(bounds, node, p, ix, iy, iz, best) === Infinity) continue;
    const f = first[node];
    if (size[node]) {
      for (let i = f; i < f + size[node]; i++) {
        const t = hitTriangle(tri, i, p, d);
        if (t < best) (best = t), (hit = i);
      }
      continue;
    }
    // Nearer child on top of the stack.
    const swap = enter(bounds, f, p, ix, iy, iz, best) < enter(bounds, f + 1, p, ix, iy, iz, best) ? 1 : 0;
    stack[top++] = f + swap;
    stack[top++] = f + 1 - swap;
  }
  out.t = best;
  out.kind = 'wall';
  if (hit < 0) return out;
  const o = hit * STRIDE;
  const s = d[0] * tri[o + 9] + d[1] * tri[o + 10] + d[2] * tri[o + 11] > 0 ? -1 : 1;
  out.nx = s * tri[o + 9];
  out.ny = s * tri[o + 10];
  out.nz = s * tri[o + 11];
  if (mesh.surfaces) out.kind = mesh.surfaces[hit];
  else if (out.nz > Math.SQRT1_2) out.kind = 'floor';
  else if (out.nz < -Math.SQRT1_2) out.kind = 'ceiling';
  return out;
}

/** Sorted distances of every surface along a ray. */
function crossings(mesh, p, d) {
  const { tri, bounds, first, size } = mesh;
  const ix = inverse(d[0]), iy = inverse(d[1]), iz = inverse(d[2]);
  const ts = [];
  let top = 0;
  stack[top++] = 0;
  while (top > 0) {
    const node = stack[--top];
    if (enter(bounds, node, p, ix, iy, iz, Infinity) === Infinity) continue;
    const f = first[node];
    if (size[node]) {
      for (let i = f; i < f + size[node]; i++) {
        const t = hitTriangle(tri, i, p, d);
        if (t < Infinity) ts.push(t);
      }
    } else {
      stack[top++] = f;
      stack[top++] = f + 1;
    }
  }
  return ts.sort((a, b) => a - b);
}

// Oblique directions, so that no ray runs along the faces or edges of an axis-aligned model.
const PROBES = [[1, 0.313, 0.171], [-0.217, 1, 0.293], [0.359, -0.133, 1], [-1, -0.271, -0.387], [0.149, -0.419, -1]];

/** Whether a point is inside the mesh: a majority of rays, so a hole or two does not matter. */
export function insideMesh(mesh, p) {
  let odd = 0;
  for (const d of PROBES) odd += crossings(mesh, [p.x, p.y, p.z], d).length % 2;
  return odd > PROBES.length / 2;
}

/**
 * The cave this package would use for a mesh: a level floor with one ceiling height per cell.
 * Where open spaces lie above each other only the tallest is kept.
 *
 * Returns the cave; `kept`, the share of the mesh's volume that survived; and `place(p)`, which
 * moves a point into the cave at its height above the local floor.
 */
export function flattenMesh(mesh, { cell = 0.25 } = {}) {
  const b = mesh.bounds;
  const margin = 2;
  const x0 = b[0] - margin * cell;
  const y0 = b[1] - margin * cell;
  const w = Math.ceil((b[3] - b[0]) / cell - 1e-6) + 2 * margin;
  const h = Math.ceil((b[4] - b[1]) / cell - 1e-6) + 2 * margin;
  const solid = new Uint8Array(w * h).fill(1);
  const ceil = new Float32Array(w * h);
  const floor = new Float64Array(w * h);
  const below = b[2] - 1;
  let total = 0;
  let kept = 0;
  const queue = [];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      // Slightly off centre, to miss edges that run through cell centres.
      const at = [x0 + (i + 0.50013) * cell, y0 + (j + 0.50029) * cell, below];
      const ts = crossings(mesh, at, [0, 0, 1]);
      const c = j * w + i;
      for (let k = 0; k + 1 < ts.length; k += 2) {
        const height = ts[k + 1] - ts[k];
        total += height;
        if (height > ceil[c]) (ceil[c] = height), (floor[c] = below + ts[k]);
      }
      if (ceil[c] > 0) {
        kept += ceil[c];
        solid[c] = 0;
        queue.push(c);
      }
    }
  }
  if (!queue.length) throw new Error('no open space found: the mesh is not closed, or cells are too large');
  // Rock takes the height of the nearest open cell, so interpolation stays level at the walls.
  const seen = Uint8Array.from(solid, (s) => 1 - s);
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q];
    const i = c % w;
    for (const e of [i > 0 ? c - 1 : -1, i < w - 1 ? c + 1 : -1, c - w, c + w]) {
      if (e < 0 || e >= w * h || seen[e]) continue;
      seen[e] = 1;
      ceil[e] = ceil[c];
      queue.push(e);
    }
  }
  const place = (p) => {
    const x = p.x - x0;
    const y = p.y - y0;
    const c = Math.floor(y / cell) * w + Math.floor(x / cell);
    const z = p.z - floor[c];
    if (solid[c] !== 0 || !(z > 0 && z < ceil[c])) throw new Error(`(${p.x}, ${p.y}, ${p.z}) is outside the flattened cave`);
    return { x, y, z };
  };
  return { cave: makeCave({ w, h, cell, solid, ceil }), kept: kept / total, place };
}
