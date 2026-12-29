import { mulberry32 } from './rng.mjs';
import { contour, ceilAt, assertOpen } from './generate.mjs';
import { insideMesh, intersectMesh } from './mesh.mjs';
import { OCTAVE_BANDS, airEnergyCoefficients, FLOOR_ROCK } from './materials.mjs';
import { DEFAULT_MATERIALS } from './materials.mjs';
import { analyseBand } from './metrics.mjs';

const NB = OCTAVE_BANDS.length;
const EPS = 1e-4;

/** Uniform grid of wall segments for fast nearest-hit queries in the horizontal plane. */
function buildAccel(cave) {
  const seg = contour(cave);
  const n = seg.length / 6;
  const { w, h, cell } = cave;
  const counts = new Uint32Array(w * h);
  const cellRange = (k) => {
    const x0 = Math.min(seg[k], seg[k + 2]);
    const x1 = Math.max(seg[k], seg[k + 2]);
    const y0 = Math.min(seg[k + 1], seg[k + 3]);
    const y1 = Math.max(seg[k + 1], seg[k + 3]);
    return [
      Math.max(0, Math.floor(x0 / cell)),
      Math.min(w - 1, Math.floor(x1 / cell)),
      Math.max(0, Math.floor(y0 / cell)),
      Math.min(h - 1, Math.floor(y1 / cell)),
    ];
  };
  for (let s = 0; s < n; s++) {
    const [i0, i1, j0, j1] = cellRange(s * 6);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) counts[j * w + i]++;
  }
  const offsets = new Uint32Array(w * h + 1);
  for (let c = 0; c < w * h; c++) offsets[c + 1] = offsets[c] + counts[c];
  const items = new Uint32Array(offsets[w * h]);
  const fill = new Uint32Array(w * h);
  for (let s = 0; s < n; s++) {
    const [i0, i1, j0, j1] = cellRange(s * 6);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = j * w + i;
        items[offsets[c] + fill[c]++] = s;
      }
    }
  }
  let minC = Infinity;
  let maxC = -Infinity;
  for (let c = 0; c < w * h; c++) {
    minC = Math.min(minC, cave.ceil[c]);
    maxC = Math.max(maxC, cave.ceil[c]);
  }
  return { seg, offsets, items, minC, maxC };
}

/** Distance along unit horizontal direction (ux, uy) to the nearest wall, or Infinity. Writes the segment index to hit.seg. */
function wallHit2D(cave, acc, px, py, ux, uy, hit) {
  const { w, h, cell } = cave;
  const { seg, offsets, items } = acc;
  let i = Math.floor(px / cell);
  let j = Math.floor(py / cell);
  if (i < 0 || j < 0 || i >= w || j >= h) return Infinity;
  const stepI = ux > 0 ? 1 : -1;
  const stepJ = uy > 0 ? 1 : -1;
  const tDeltaI = ux !== 0 ? Math.abs(cell / ux) : Infinity;
  const tDeltaJ = uy !== 0 ? Math.abs(cell / uy) : Infinity;
  let tMaxI = ux !== 0 ? ((ux > 0 ? (i + 1) * cell - px : px - i * cell)) / Math.abs(ux) : Infinity;
  let tMaxJ = uy !== 0 ? ((uy > 0 ? (j + 1) * cell - py : py - j * cell)) / Math.abs(uy) : Infinity;
  let best = Infinity;
  hit.seg = -1;
  for (;;) {
    const c = j * w + i;
    for (let k = offsets[c]; k < offsets[c + 1]; k++) {
      const s = items[k] * 6;
      const ax = seg[s];
      const ay = seg[s + 1];
      const ex = seg[s + 2] - ax;
      const ey = seg[s + 3] - ay;
      // Solve p + t u = a + v e.
      const den = ux * ey - uy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const qx = ax - px;
      const qy = ay - py;
      const t = (qx * ey - qy * ex) / den;
      const v = (qx * uy - qy * ux) / den;
      if (t > EPS && v >= -1e-9 && v <= 1 + 1e-9 && t < best) {
        best = t;
        hit.seg = items[k];
      }
    }
    if (best <= Math.min(tMaxI, tMaxJ)) return best;
    if (tMaxI < tMaxJ) {
      i += stepI;
      tMaxI += tDeltaI;
    } else {
      j += stepJ;
      tMaxJ += tDeltaJ;
    }
    if (i < 0 || j < 0 || i >= w || j >= h) return best;
  }
}

/**
 * Nearest surface along a 3D unit direction. Returns the hit in `out`:
 * { t, kind: 'wall'|'floor'|'ceiling', nx, ny, nz, seg }. t = Infinity when the ray leaves the model.
 */
function intersect(cave, acc, p, d, out) {
  const hz = Math.hypot(d[0], d[1]);
  let tWall = Infinity;
  if (hz > 1e-12) {
    const s = wallHit2D(cave, acc, p[0], p[1], d[0] / hz, d[1] / hz, out);
    if (s < Infinity) tWall = s / hz;
  }
  let best = tWall;
  let kind = 'wall';
  if (d[2] < -1e-12) {
    const tf = -p[2] / d[2];
    if (tf > EPS && tf < best) {
      best = tf;
      kind = 'floor';
    }
  }
  // Ceiling height field. The ray can only meet the ceiling while minC <= z(t) <= maxC, which
  // bounds the search; a flat ceiling is solved in closed form.
  let found = -1;
  if (acc.minC === acc.maxC) {
    if (d[2] > 1e-12) found = (acc.minC - p[2]) / d[2];
  } else if (d[2] > 1e-12 || p[2] >= acc.minC) {
    const tLo = d[2] > 1e-12 ? Math.max(0, (acc.minC - p[2]) / d[2] - cave.cell) : 0;
    const tHi = d[2] > 1e-12 ? Math.min(best, (acc.maxC - p[2]) / d[2] + cave.cell) : Math.min(best, 1e4);
    const step = cave.cell;
    const g0 = (t) => p[2] + d[2] * t - ceilAt(cave, p[0] + d[0] * t, p[1] + d[1] * t);
    let tPrev = tLo;
    for (let t = Math.min(tLo + step, tHi); tPrev < tHi; t = Math.min(t + step, tHi)) {
      if (g0(t) >= 0) {
        let lo = tPrev;
        let hi = t;
        for (let it = 0; it < 24; it++) {
          const mid = (lo + hi) / 2;
          if (g0(mid) >= 0) hi = mid;
          else lo = mid;
        }
        found = hi;
        break;
      }
      tPrev = t;
      if (t >= tHi) break;
    }
  }
  if (found > EPS && found < best) {
    best = found;
    kind = 'ceiling';
  }
  out.t = best;
  out.kind = kind;
  if (kind === 'wall') {
    if (best === Infinity) return out;
    const s = out.seg * 6;
    out.nx = acc.seg[s + 4];
    out.ny = acc.seg[s + 5];
    out.nz = 0;
  } else if (kind === 'floor') {
    out.nx = 0;
    out.ny = 0;
    out.nz = 1;
  } else {
    const x = p[0] + d[0] * best;
    const y = p[1] + d[1] * best;
    const e = cave.cell * 0.5;
    const gx = (ceilAt(cave, x + e, y) - ceilAt(cave, x - e, y)) / (2 * e);
    const gy = (ceilAt(cave, x, y + e) - ceilAt(cave, x, y - e)) / (2 * e);
    const len = Math.sqrt(gx * gx + gy * gy + 1);
    out.nx = gx / len;
    out.ny = gy / len;
    out.nz = -1 / len;
  }
  return out;
}

// A sink is a rectangle that absorbs at walls, or a function (kind, x, y, z) => boolean for an
// opening of any shape, in the ceiling too.
function inSink(sinks, kind, x, y, z) {
  for (const s of sinks) {
    if (typeof s === 'function' ? s(kind, x, y, z) : kind === 'wall' && x >= s.x0 && x <= s.x1 && y >= s.y0 && y <= s.y1) return true;
  }
  return false;
}

/**
 * Nearest hit on obstacles: { x, y, hx, hy, angle, z0, z1, material }, a box centred at (x, y)
 * with half sizes hx and hy, turned by `angle` radians. Overwrites `out` when nearer than out.t.
 */
function intersectBoxes(boxes, p, d, out) {
  for (const box of boxes) {
    const c = Math.cos(box.angle ?? 0);
    const s = Math.sin(box.angle ?? 0);
    const px = p[0] - box.x;
    const py = p[1] - box.y;
    const zMid = (box.z0 + box.z1) / 2;
    const o = [px * c + py * s, py * c - px * s, p[2] - zMid];
    const v = [d[0] * c + d[1] * s, d[1] * c - d[0] * s, d[2]];
    const half = [box.hx, box.hy, (box.z1 - box.z0) / 2];
    let near = -Infinity;
    let far = Infinity;
    let axis = 0;
    for (let a = 0; a < 3; a++) {
      // A ray parallel to a pair of faces gives infinities of the right sign, or misses.
      if (v[a] === 0) {
        if (Math.abs(o[a]) > half[a]) far = -Infinity;
        continue;
      }
      const t0 = (-Math.sign(v[a]) * half[a] - o[a]) / v[a];
      const t1 = (Math.sign(v[a]) * half[a] - o[a]) / v[a];
      if (t0 > near) (near = t0), (axis = a);
      far = Math.min(far, t1);
    }
    if (near > far || near < 0 || near >= out.t) continue;
    const n = -Math.sign(v[axis]);
    out.t = near;
    out.kind = 'box';
    out.box = box;
    out.nx = axis === 0 ? n * c : axis === 1 ? -n * s : 0;
    out.ny = axis === 0 ? n * s : axis === 1 ? n * c : 0;
    out.nz = axis === 2 ? n : 0;
  }
  return out;
}

/**
 * Monte Carlo energy-decay trace from an impulsive omni source to an omni receiver, in a cave
 * or in a mesh from `makeMesh`.
 *
 * Rays carry per-octave-band energy, lose it to surface absorption and air absorption, and
 * reflect specularly or (with the surface's scattering probability) diffusely. Reflected
 * energy is counted by chord length through a detection sphere around the receiver; the direct
 * sound is added analytically as Q / (4 pi d^2 c), with a line-of-sight check.
 *
 * `onSegment(ray, position, direction, distance, length, energies)` is called for each straight
 * piece of a ray; its arrays are reused, so copy what you keep.
 *
 * Returns histograms in units of energy * s / m^3 per time bin: hist[band][bin] (omni) and
 * left/right virtual-cardioid weighted copies for the stereo image.
 */
export function traceEnergy(cave, src, mic, opts = {}) {
  const o = {
    rays: 20000,
    seed: 1,
    c: 343,
    maxTime: 3,
    binMs: 1,
    micRadius: 0.5,
    temperature: 20,
    humidity: 50,
    materials: DEFAULT_MATERIALS,
    sinks: [],
    boxes: [],
    air: true,
    micHeading: 0,
    energyFloor: 1e-7,
    maxBounces: 4000,
    ...opts,
  };
  const isMesh = cave.tri !== undefined;
  for (const [label, p] of [['source', src], ['receiver', mic]]) {
    if (!isMesh) assertOpen(cave, p, label);
    else if (!insideMesh(cave, p)) throw new Error(`${label} (${p.x}, ${p.y}, ${p.z}) is outside the mesh`);
  }
  for (const name of new Set(cave.surfaces)) if (!o.materials[name]) throw new Error(`no material for surface ${name}`);
  const rng = mulberry32(o.seed);
  const acc = isMesh ? null : buildAccel(cave);
  const nearest = (p, d, out) => (isMesh ? intersectMesh(cave, p, d, out) : intersect(cave, acc, p, d, out));
  const binDt = o.binMs / 1000;
  const nbins = Math.ceil(o.maxTime / binDt);
  const mk = () => Array.from({ length: NB }, () => new Float64Array(nbins));
  const hist = mk();
  const histL = mk();
  const histR = mk();
  const airM = o.air ? airEnergyCoefficients(o) : new Array(NB).fill(0);
  const Vd = (4 / 3) * Math.PI * o.micRadius ** 3;
  const m = [mic.x, mic.y, mic.z];
  const r2 = o.micRadius * o.micRadius;
  const stats = { terminated: 0, sunk: 0, escaped: 0, bounces: 0 };

  // Direct sound.
  const dx = mic.x - src.x;
  const dy = mic.y - src.y;
  const dz = mic.z - src.z;
  const dist = Math.hypot(dx, dy, dz);
  const direct = {
    distance: dist,
    time: dist / o.c,
    bin: Math.floor(dist / o.c / binDt),
    visible: false,
    energy: new Float64Array(NB),
    left: 0,
    right: 0,
  };
  {
    const hit = {};
    const dir = [dx / dist, dy / dist, dz / dist];
    const t = intersectBoxes(o.boxes, [src.x, src.y, src.z], dir, nearest([src.x, src.y, src.z], dir, hit)).t;
    direct.visible = t >= dist - 1e-6;
    if (direct.visible) {
      const k = Math.floor(direct.time / binDt);
      const az = Math.atan2(-dir[1], -dir[0]) - o.micHeading;
      const wl = ((1 + Math.cos(az - Math.PI / 2)) / 2) ** 2;
      const wr = ((1 + Math.cos(az + Math.PI / 2)) / 2) ** 2;
      direct.left = wl;
      direct.right = wr;
      for (let b = 0; b < NB; b++) {
        const e = (1 / (4 * Math.PI * dist * dist * o.c)) * Math.exp(-airM[b] * dist);
        direct.energy[b] = e;
        if (k < nbins) {
          hist[b][k] += e;
          histL[b][k] += e * wl;
          histR[b][k] += e * wr;
        }
      }
    }
  }

  // Walls, ceiling or floor may be a function (x, y, z) giving surfaces that differ by place.
  const surfaceOf = (kind, x, y, z) => {
    const m = o.materials[kind];
    if (typeof m === 'function') return m(x, y, z);
    if (kind !== 'floor' || cave.surfaces) return m;
    if (isMesh) return m[FLOOR_ROCK];
    const cx = Math.floor(x / cave.cell);
    const cy = Math.floor(y / cave.cell);
    const id = cave.floorMaterial[cy * cave.w + cx] ?? FLOOR_ROCK;
    return m[id] ?? m[FLOOR_ROCK];
  };

  const hit = {};
  const E = new Float64Array(NB);
  const pos = [0, 0, 0];
  const dir = [0, 0, 0];
  const maxPath = o.maxTime * o.c;
  for (let r = 0; r < o.rays; r++) {
    // Uniform direction on the sphere.
    const cz = 2 * rng() - 1;
    const phi = 2 * Math.PI * rng();
    const sz = Math.sqrt(1 - cz * cz);
    dir[0] = sz * Math.cos(phi);
    dir[1] = sz * Math.sin(phi);
    dir[2] = cz;
    pos[0] = src.x;
    pos[1] = src.y;
    pos[2] = src.z;
    E.fill(1 / o.rays);
    let path = 0;
    let bounces = 0;
    const e0 = 1 / o.rays;
    for (;;) {
      nearest(pos, dir, hit);
      if (o.boxes.length) intersectBoxes(o.boxes, pos, dir, hit);
      const L = hit.t;
      if (L === Infinity) {
        stats.escaped++;
        break;
      }
      o.onSegment?.(r, pos, dir, path, L, E);
      // Detection sphere crossing for reflected rays only (bounces > 0).
      if (bounces > 0) {
        const wx = m[0] - pos[0];
        const wy = m[1] - pos[1];
        const wz = m[2] - pos[2];
        const tp = wx * dir[0] + wy * dir[1] + wz * dir[2];
        const q2 = wx * wx + wy * wy + wz * wz - tp * tp;
        if (q2 < r2) {
          const half = Math.sqrt(r2 - q2);
          const s1 = Math.max(0, tp - half);
          const s2 = Math.min(L, tp + half);
          if (s2 > s1) {
            const t1 = (path + s1) / o.c;
            const t2 = (path + s2) / o.c;
            const k1 = Math.floor(t1 / binDt);
            const k2 = Math.floor(t2 / binDt);
            const az = Math.atan2(-dir[1], -dir[0]) - o.micHeading;
            const wl = ((1 + Math.cos(az - Math.PI / 2)) / 2) ** 2;
            const wr = ((1 + Math.cos(az + Math.PI / 2)) / 2) ** 2;
            for (let k = k1; k <= k2 && k < nbins; k++) {
              const ov = Math.min(t2, (k + 1) * binDt) - Math.max(t1, k * binDt);
              if (ov <= 0) continue;
              for (let b = 0; b < NB; b++) {
                const e = (E[b] * Math.exp(-airM[b] * (s1 + s2) * 0.5) * ov) / Vd;
                hist[b][k] += e;
                histL[b][k] += e * wl;
                histR[b][k] += e * wr;
              }
            }
          }
        }
      }
      path += L;
      if (path > maxPath) break;
      for (let b = 0; b < NB; b++) E[b] *= Math.exp(-airM[b] * L);
      pos[0] += dir[0] * L;
      pos[1] += dir[1] * L;
      pos[2] += dir[2] * L;
      if (o.sinks.length && inSink(o.sinks, hit.kind, pos[0], pos[1], pos[2])) {
        stats.sunk++;
        break;
      }
      const mat = hit.kind === 'box' ? hit.box.material : surfaceOf(hit.kind, pos[0], pos[1], pos[2]);
      let alive = 0;
      for (let b = 0; b < NB; b++) {
        E[b] *= 1 - mat.alpha[b];
        if (E[b] > e0 * o.energyFloor) alive = 1;
      }
      bounces++;
      stats.bounces++;
      if (!alive || bounces >= o.maxBounces) {
        stats.terminated++;
        break;
      }
      // Reflect.
      const nx = hit.nx;
      const ny = hit.ny;
      const nz = hit.nz;
      if (rng() < mat.scatter) {
        // Lambert: cosine-weighted hemisphere about the normal.
        const u1 = rng();
        const u2 = 2 * Math.PI * rng();
        const rr = Math.sqrt(u1);
        const lx = rr * Math.cos(u2);
        const ly = rr * Math.sin(u2);
        const lz = Math.sqrt(1 - u1);
        // Tangent frame.
        const ax = Math.abs(nx) < 0.9 ? 1 : 0;
        const ay = ax ? 0 : 1;
        let tx = ay * nz - 0 * ny;
        let ty = 0 * nx - ax * nz;
        let tz = ax * ny - ay * nx;
        const tl = Math.hypot(tx, ty, tz);
        tx /= tl;
        ty /= tl;
        tz /= tl;
        const bx = ny * tz - nz * ty;
        const by = nz * tx - nx * tz;
        const bz = nx * ty - ny * tx;
        dir[0] = lx * tx + ly * bx + lz * nx;
        dir[1] = lx * ty + ly * by + lz * ny;
        dir[2] = lx * tz + ly * bz + lz * nz;
      } else {
        const dn = dir[0] * nx + dir[1] * ny + dir[2] * nz;
        dir[0] -= 2 * dn * nx;
        dir[1] -= 2 * dn * ny;
        dir[2] -= 2 * dn * nz;
      }
      const dl = Math.hypot(dir[0], dir[1], dir[2]);
      dir[0] /= dl;
      dir[1] /= dl;
      dir[2] /= dl;
      // Step off the surface. A ray that leaks leaves the grid and is counted in the next
      // iteration as escaped.
      pos[0] += nx * EPS;
      pos[1] += ny * EPS;
      pos[2] += nz * EPS;
    }
  }
  return { binDt, nbins, bands: OCTAVE_BANDS, hist, histL, histR, direct, stats, options: o };
}

/** ISO 3382 metrics of one echogram band. The echogram is noise-free, so nothing is truncated. */
export function echogramMetrics(trace, band, channel = 'hist') {
  return analyseBand(echogramPressure(trace, band, channel), 1 / trace.binDt, { truncate: false, onset: trace.direct.visible ? trace.direct.bin : undefined });
}

/** Echogram of one band as pseudo-pressure samples at rate 1/binDt, ready for `analyseBand`. */
export function echogramPressure(trace, band, channel = 'hist') {
  const h = trace[channel][band];
  const x = new Float64Array(h.length);
  for (let i = 0; i < h.length; i++) x[i] = Math.sqrt(h[i] / trace.binDt);
  return x;
}
