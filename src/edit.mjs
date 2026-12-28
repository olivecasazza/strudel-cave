import { cellIndex, isOpen, wallDistance } from './generate.mjs';

// Room kept open around the source and receiver, beyond the receiver's detection sphere, metres.
const MARGIN = 0.1;

/** Deep copy of a cave, so edits leave the original unchanged. */
export function copyCave(cave) {
  return {
    ...cave,
    solid: cave.solid.slice(),
    ceil: cave.ceil.slice(),
    floorMaterial: cave.floorMaterial.slice(),
  };
}

/** Radius around a point that must stay open for a detection sphere of `micRadius`. */
export function clearance(cave, micRadius) {
  return micRadius + 1.5 * cave.cell + MARGIN;
}

/**
 * Open (`open`) or fill a disc of `radius` metres at (x, y). The border stays rock, and no cell
 * within `clearance` of a point in `keep` is filled. Returns whether any cell changed.
 */
export function brush(cave, { x, y, radius, open, keep = [], micRadius = 0.5 }) {
  const { w, h, cell, solid } = cave;
  const clear = clearance(cave, micRadius);
  const i0 = Math.max(1, Math.floor((x - radius) / cell));
  const i1 = Math.min(w - 2, Math.floor((x + radius) / cell));
  const j0 = Math.max(1, Math.floor((y - radius) / cell));
  const j1 = Math.min(h - 2, Math.floor((y + radius) / cell));
  let changed = false;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const cx = (i + 0.5) * cell;
      const cy = (j + 0.5) * cell;
      if (Math.hypot(cx - x, cy - y) > radius) continue;
      if (!open && keep.some((p) => Math.hypot(cx - p.x, cy - p.y) <= clear)) continue;
      const c = j * w + i;
      const want = open ? 0 : 1;
      if (solid[c] === want) continue;
      solid[c] = want;
      changed = true;
    }
  }
  return changed;
}

/** Brush along the segment a-b, so a fast pointer leaves no gaps. */
export function stroke(cave, a, b, opts) {
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (opts.radius / 2)));
  let changed = false;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    if (brush(cave, { ...opts, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) changed = true;
  }
  return changed;
}

/** Rock everywhere except a gallery `radius` metres either side of the line between two points. */
export function fillAll(cave, a, b, radius) {
  cave.solid.fill(1);
  stroke(cave, a, b, { radius, open: true });
}

/** Recompute the ceiling from the current walls, so a chamber drawn wider is also taller. */
export function refreshCeiling(cave) {
  const { shape, ceil } = cave;
  if (!shape) return;
  const dist = wallDistance(cave);
  for (let c = 0; c < ceil.length; c++) {
    ceil[c] = Math.min(
      shape.maxCeil,
      Math.max(shape.minCeil, shape.minCeil + shape.ceilSlope * dist[c] + shape.roughness[c]),
    );
  }
}

/** Whether a source or receiver fits at `p`: open floor, clear of the walls and the ceiling. */
export function fits(cave, p, micRadius) {
  const c = cellIndex(cave, p.x, p.y);
  if (c < 0 || cave.solid[c]) return false;
  return wallDistance(cave)[c] >= micRadius + cave.cell / 2 + 0.05 && cave.ceil[c] >= p.z + micRadius + 0.05;
}

/** Whether an open path joins two points. */
export function connected(cave, a, b) {
  if (!isOpen(cave, a.x, a.y) || !isOpen(cave, b.x, b.y)) return false;
  const { w, solid } = cave;
  const goal = cellIndex(cave, b.x, b.y);
  const seen = new Uint8Array(solid.length);
  const stack = [cellIndex(cave, a.x, a.y)];
  seen[stack[0]] = 1;
  while (stack.length) {
    const c = stack.pop();
    if (c === goal) return true;
    // The border is rock, so neighbours stay inside the grid.
    for (const n of [c - 1, c + 1, c - w, c + w]) {
      if (!solid[n] && !seen[n]) (seen[n] = 1), stack.push(n);
    }
  }
  return false;
}
