import { mulberry32 } from './rng.mjs';

// Floor material ids; walls and ceiling are always rock.
export const FLOOR_ROCK = 0;
export const FLOOR_SAND = 1;
export const FLOOR_WATER = 2;

/**
 * Cave grid. Cell (i, j) is centred at ((i + 0.5) * cell, (j + 0.5) * cell) metres.
 * solid: 1 = rock. ceil: ceiling height in metres, defined on every cell so the
 * height field can be interpolated up to the wall. floorMaterial: FLOOR_* per cell.
 */
export function makeCave({ w, h, cell, solid, ceil, floorMaterial }) {
  return {
    w,
    h,
    cell,
    solid,
    ceil,
    floorMaterial: floorMaterial ?? new Uint8Array(w * h),
  };
}

/** Build a cave from a predicate `inside(x, y)` in metres with a constant ceiling. */
export function caveFromPredicate({ width, height, cell, inside, ceiling }) {
  const w = Math.ceil(width / cell);
  const h = Math.ceil(height / cell);
  const solid = new Uint8Array(w * h);
  const ceil = new Float32Array(w * h).fill(ceiling);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const edge = i === 0 || j === 0 || i === w - 1 || j === h - 1;
      solid[j * w + i] = edge || !inside((i + 0.5) * cell, (j + 0.5) * cell) ? 1 : 0;
    }
  }
  return makeCave({ w, h, cell, solid, ceil });
}

function boxBlur(src, w, h) {
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const x = i + di;
          const y = j + dj;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          s += src[y * w + x];
          n++;
        }
      }
      out[j * w + i] = s / n;
    }
  }
  return out;
}

function largestFloorComponent(solid, w, h) {
  const label = new Int32Array(w * h).fill(-1);
  let best = -1;
  let bestSize = 0;
  let next = 0;
  const stack = [];
  for (let start = 0; start < w * h; start++) {
    if (solid[start] || label[start] !== -1) continue;
    let size = 0;
    stack.push(start);
    label[start] = next;
    while (stack.length) {
      const c = stack.pop();
      size++;
      const x = c % w;
      const y = (c - x) / w;
      if (x > 0 && !solid[c - 1] && label[c - 1] === -1) (label[c - 1] = next), stack.push(c - 1);
      if (x < w - 1 && !solid[c + 1] && label[c + 1] === -1) (label[c + 1] = next), stack.push(c + 1);
      if (y > 0 && !solid[c - w] && label[c - w] === -1) (label[c - w] = next), stack.push(c - w);
      if (y < h - 1 && !solid[c + w] && label[c + w] === -1) (label[c + w] = next), stack.push(c + w);
    }
    if (size > bestSize) {
      bestSize = size;
      best = next;
    }
    next++;
  }
  for (let c = 0; c < w * h; c++) if (!solid[c] && label[c] !== best) solid[c] = 1;
  return bestSize;
}

/**
 * Remove features thinner than two cells so the smoothed wall contour and the grid agree:
 * floor cells outside any 2x2 floor block become rock, rock cells outside any 2x2 rock block
 * (the outside of the grid counts as rock) become floor. Repeats until stable.
 */
function removeThinFeatures(solid, w, h) {
  const rock = (i, j) => (i < 0 || j < 0 || i >= w || j >= h ? 1 : solid[j * w + i]);
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (const want of [0, 1]) {
      const keep = new Uint8Array(w * h);
      for (let j = -1; j < h; j++) {
        for (let i = -1; i < w; i++) {
          if (
            rock(i, j) === want &&
            rock(i + 1, j) === want &&
            rock(i, j + 1) === want &&
            rock(i + 1, j + 1) === want
          ) {
            for (const [x, y] of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]]) {
              if (x >= 0 && y >= 0 && x < w && y < h) keep[y * w + x] = 1;
            }
          }
        }
      }
      for (let c = 0; c < w * h; c++) {
        if (solid[c] === want && !keep[c]) {
          solid[c] = 1 - want;
          changed = true;
        }
      }
    }
    if (!changed) return;
  }
}

// Two-pass chamfer (3-4) distance, in cells, from each cell to the nearest rock cell.
function distanceToRock(solid, w, h) {
  const d = new Float32Array(w * h);
  const INF = 1e9;
  for (let c = 0; c < w * h; c++) d[c] = solid[c] ? 0 : INF;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const c = j * w + i;
      if (i > 0) d[c] = Math.min(d[c], d[c - 1] + 1);
      if (j > 0) {
        d[c] = Math.min(d[c], d[c - w] + 1);
        if (i > 0) d[c] = Math.min(d[c], d[c - w - 1] + 1.4142);
        if (i < w - 1) d[c] = Math.min(d[c], d[c - w + 1] + 1.4142);
      }
    }
  }
  for (let j = h - 1; j >= 0; j--) {
    for (let i = w - 1; i >= 0; i--) {
      const c = j * w + i;
      if (i < w - 1) d[c] = Math.min(d[c], d[c + 1] + 1);
      if (j < h - 1) {
        d[c] = Math.min(d[c], d[c + w] + 1);
        if (i < w - 1) d[c] = Math.min(d[c], d[c + w + 1] + 1.4142);
        if (i > 0) d[c] = Math.min(d[c], d[c + w - 1] + 1.4142);
      }
    }
  }
  return d;
}

/**
 * Size, ceiling and floor mix of the cave a seed stands for: from low galleries a few metres
 * wide to large chambers. Drawn from its own random stream, so fixing one of these options
 * leaves the others and the outline unchanged.
 */
export function caveCharacter(seed) {
  const rng = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  const between = (lo, hi) => lo + (hi - lo) * rng();
  const logBetween = (lo, hi) => lo * (hi / lo) ** rng();
  return {
    cell: logBetween(0.25, 0.65),
    maxCeil: logBetween(3, 12),
    ceilSlope: between(0.5, 1.3),
    // Centred on 0.12, the floor mix the default rock absorption was fitted with.
    poolFraction: between(0, 0.24),
    sandFraction: between(0, 0.24),
  };
}

/**
 * Cellular-automaton cave: random fill, `steps` smoothing passes (a cell becomes rock when
 * at least 5 of its 3x3 neighbourhood are rock), keep the largest connected chamber system.
 * Ceiling rises with distance from the nearest wall, plus smooth noise. Border is always rock.
 * Scale, ceiling and floor mix default to the seed's `caveCharacter`.
 */
export function generateCave(opts = {}) {
  const { seed = 1, fill = 0.45, steps = 5, minCeil = 1.8 } = opts;
  const character = caveCharacter(seed);
  const {
    cell = character.cell,
    maxCeil = character.maxCeil,
    ceilSlope = character.ceilSlope,
    poolFraction = character.poolFraction,
    sandFraction = character.sandFraction,
  } = opts;
  const { width = 120 * cell, height = 80 * cell } = opts;
  const rng = mulberry32(seed);
  // The tolerance keeps 120 * cell / cell at 120 cells when the division rounds up.
  const w = Math.ceil(width / cell - 1e-6);
  const h = Math.ceil(height / cell - 1e-6);
  let solid = new Uint8Array(w * h);
  const isBorder = (i, j) => i === 0 || j === 0 || i === w - 1 || j === h - 1;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) solid[j * w + i] = isBorder(i, j) || rng() < fill ? 1 : 0;
  }
  for (let s = 0; s < steps; s++) {
    const next = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        if (isBorder(i, j)) {
          next[j * w + i] = 1;
          continue;
        }
        let n = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) n += solid[(j + dj) * w + i + di];
        next[j * w + i] = n >= 5 ? 1 : 0;
      }
    }
    solid = next;
  }
  removeThinFeatures(solid, w, h);
  const floorCells = largestFloorComponent(solid, w, h);
  if (floorCells < 0.05 * w * h) {
    throw new Error(`degenerate cave for seed ${seed}: ${floorCells} floor cells; lower fill or change seed`);
  }

  const dist = distanceToRock(solid, w, h);
  let noise = new Float32Array(w * h);
  for (let c = 0; c < w * h; c++) noise[c] = rng();
  for (let p = 0; p < 8; p++) noise = boxBlur(noise, w, h);
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of noise) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
  const ceil = new Float32Array(w * h);
  const roughness = new Float32Array(w * h);
  for (let c = 0; c < w * h; c++) {
    const n = (noise[c] - lo) / (hi - lo || 1);
    roughness[c] = 2.0 * (n - 0.5);
    ceil[c] = Math.min(maxCeil, Math.max(minCeil, minCeil + ceilSlope * dist[c] * cell + 2.0 * (n - 0.5)));
  }

  // Pools in the lowest noise quantile, sand in the highest, among floor cells.
  const values = [];
  for (let c = 0; c < w * h; c++) if (!solid[c]) values.push(noise[c]);
  values.sort((a, b) => a - b);
  const poolBelow = values[Math.floor(poolFraction * (values.length - 1))];
  const sandAbove = values[Math.ceil((1 - sandFraction) * (values.length - 1))];
  const floorMaterial = new Uint8Array(w * h);
  for (let c = 0; c < w * h; c++) {
    if (solid[c]) continue;
    if (noise[c] <= poolBelow) floorMaterial[c] = FLOOR_WATER;
    else if (noise[c] >= sandAbove) floorMaterial[c] = FLOOR_SAND;
  }
  // What `refreshCeiling` needs to follow edited walls.
  const shape = { minCeil, maxCeil, ceilSlope, roughness };
  return { ...makeCave({ w, h, cell, solid, ceil, floorMaterial }), shape };
}

/** Distance in metres from each cell centre to the nearest rock cell (chamfer metric). */
export function wallDistance(cave) {
  const d = distanceToRock(cave.solid, cave.w, cave.h);
  for (let c = 0; c < d.length; c++) d[c] *= cave.cell;
  return d;
}

export function cellIndex(cave, x, y) {
  const i = Math.floor(x / cave.cell);
  const j = Math.floor(y / cave.cell);
  if (i < 0 || j < 0 || i >= cave.w || j >= cave.h) return -1;
  return j * cave.w + i;
}

export function isOpen(cave, x, y) {
  const c = cellIndex(cave, x, y);
  return c >= 0 && cave.solid[c] === 0;
}

/** Throws when a source or receiver position is inside rock or outside the grid. */
export function assertOpen(cave, p, label = 'position') {
  if (!isOpen(cave, p.x, p.y)) throw new Error(`${label} (${p.x}, ${p.y}) is inside rock or outside the cave`);
}

/** Bilinear ceiling height at (x, y) metres, interpolated between cell centres. */
export function ceilAt(cave, x, y) {
  const { w, h, cell, ceil } = cave;
  const fx = Math.min(Math.max(x / cell - 0.5, 0), w - 1.000001);
  const fy = Math.min(Math.max(y / cell - 0.5, 0), h - 1.000001);
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const tx = fx - i;
  const ty = fy - j;
  const a = ceil[j * w + i];
  const b = ceil[j * w + i + 1];
  const c = ceil[(j + 1) * w + i];
  const d = ceil[(j + 1) * w + i + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

function blurField(src, w, h) {
  const k = [1, 2, 1];
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let d = -1; d <= 1; d++) {
        const x = Math.min(w - 1, Math.max(0, i + d));
        s += src[j * w + x] * k[d + 1];
        n += k[d + 1];
      }
      tmp[j * w + i] = s / n;
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let s = 0;
      let n = 0;
      for (let d = -1; d <= 1; d++) {
        const y = Math.min(h - 1, Math.max(0, j + d));
        s += tmp[y * w + i] * k[d + 1];
        n += k[d + 1];
      }
      out[j * w + i] = s / n;
    }
  }
  return out;
}

/**
 * Rock density field the wall contour is cut from: the rock indicator padded with one rock
 * cell and (optionally) blurred. Returns { f, W, H }; cell (i, j) is at f[(j + 1) * W + i + 1].
 */
export function rockDensity(cave, { smooth = true } = {}) {
  const { w, h, solid } = cave;
  const W = w + 2;
  const H = h + 2;
  let f = new Float32Array(W * H).fill(1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) f[(j + 1) * W + i + 1] = solid[j * w + i];
  if (smooth) f = blurField(f, W, H);
  return { f, W, H };
}

/**
 * Wall contour by marching squares at 0.5 on the rock density. Returns Float64Array rows
 * [ax, ay, bx, by, nx, ny] in metres; (nx, ny) is the unit normal pointing into the open cave.
 */
export function contour(cave, opts = {}) {
  const { cell } = cave;
  const { f, W, H } = rockDensity(cave, opts);

  const rows = [];
  const lerp = (x0, y0, v0, x1, y1, v1) => {
    const t = (0.5 - v0) / (v1 - v0);
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
  };
  const sample = (x, y) => {
    const xi = Math.min(W - 2, Math.max(0, Math.floor(x)));
    const yi = Math.min(H - 2, Math.max(0, Math.floor(y)));
    const tx = Math.min(1, Math.max(0, x - xi));
    const ty = Math.min(1, Math.max(0, y - yi));
    const a = f[yi * W + xi];
    const b = f[yi * W + xi + 1];
    const c = f[(yi + 1) * W + xi];
    const d = f[(yi + 1) * W + xi + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };
  const emit = (p, q) => {
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) return;
    const mx = (p[0] + q[0]) / 2;
    const my = (p[1] + q[1]) / 2;
    let nx = -dy / len;
    let ny = dx / len;
    // Point the normal toward lower rock density, i.e. into the cave.
    if (sample(mx + nx * 0.25, my + ny * 0.25) > sample(mx - nx * 0.25, my - ny * 0.25)) {
      nx = -nx;
      ny = -ny;
    }
    // Lattice index space -> metres. Padding shifts indices by one cell.
    const m = (u, v) => [(u - 1 + 0.5) * cell, (v - 1 + 0.5) * cell];
    const a = m(p[0], p[1]);
    const b = m(q[0], q[1]);
    rows.push(a[0], a[1], b[0], b[1], nx, ny);
  };

  for (let y = 0; y < H - 1; y++) {
    for (let x = 0; x < W - 1; x++) {
      const tl = f[y * W + x];
      const tr = f[y * W + x + 1];
      const br = f[(y + 1) * W + x + 1];
      const bl = f[(y + 1) * W + x];
      const sTL = tl >= 0.5;
      const sTR = tr >= 0.5;
      const sBR = br >= 0.5;
      const sBL = bl >= 0.5;
      const code = (sTL ? 1 : 0) | (sTR ? 2 : 0) | (sBR ? 4 : 0) | (sBL ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const T = () => lerp(x, y, tl, x + 1, y, tr);
      const R = () => lerp(x + 1, y, tr, x + 1, y + 1, br);
      const B = () => lerp(x, y + 1, bl, x + 1, y + 1, br);
      const L = () => lerp(x, y, tl, x, y + 1, bl);
      switch (code) {
        case 1:
        case 14:
          emit(T(), L());
          break;
        case 2:
        case 13:
          emit(T(), R());
          break;
        case 3:
        case 12:
          emit(L(), R());
          break;
        case 4:
        case 11:
          emit(R(), B());
          break;
        case 6:
        case 9:
          emit(T(), B());
          break;
        case 7:
        case 8:
          emit(L(), B());
          break;
        case 5: {
          // TL and BR rock; TR and BL open.
          if ((tl + tr + br + bl) / 4 >= 0.5) {
            emit(T(), R());
            emit(B(), L());
          } else {
            emit(T(), L());
            emit(R(), B());
          }
          break;
        }
        case 10: {
          // TR and BL rock; TL and BR open.
          if ((tl + tr + br + bl) / 4 >= 0.5) {
            emit(T(), L());
            emit(R(), B());
          } else {
            emit(T(), R());
            emit(B(), L());
          }
          break;
        }
        default:
          break;
      }
    }
  }
  return Float64Array.from(rows);
}

export function floorArea(cave) {
  let n = 0;
  for (let c = 0; c < cave.solid.length; c++) if (!cave.solid[c]) n++;
  return n * cave.cell * cave.cell;
}

export function perimeter(cave, opts) {
  const seg = contour(cave, opts);
  let p = 0;
  for (let k = 0; k < seg.length; k += 6) p += Math.hypot(seg[k + 2] - seg[k], seg[k + 3] - seg[k + 1]);
  return p;
}

export function volume(cave) {
  let v = 0;
  for (let c = 0; c < cave.solid.length; c++) if (!cave.solid[c]) v += cave.ceil[c];
  return v * cave.cell * cave.cell;
}

/** Floor + ceiling (slope-corrected) + wall area (perimeter times local ceiling height). */
export function surfaceArea(cave, opts) {
  const { w, h, cell, solid, ceil } = cave;
  let ceilingArea = 0;
  for (let j = 1; j < h - 1; j++) {
    for (let i = 1; i < w - 1; i++) {
      const c = j * w + i;
      if (solid[c]) continue;
      const gx = (ceil[c + 1] - ceil[c - 1]) / (2 * cell);
      const gy = (ceil[c + w] - ceil[c - w]) / (2 * cell);
      ceilingArea += cell * cell * Math.sqrt(1 + gx * gx + gy * gy);
    }
  }
  const seg = contour(cave, opts);
  let wall = 0;
  for (let k = 0; k < seg.length; k += 6) {
    const len = Math.hypot(seg[k + 2] - seg[k], seg[k + 3] - seg[k + 1]);
    const mx = (seg[k] + seg[k + 2]) / 2 + seg[k + 4] * 0.25 * cell;
    const my = (seg[k + 1] + seg[k + 3]) / 2 + seg[k + 5] * 0.25 * cell;
    wall += len * ceilAt(cave, mx, my);
  }
  return floorArea(cave) + ceilingArea + wall;
}
