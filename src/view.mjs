// Pictures of a live cave: the floor plan, and sound spreading from the source in slow motion.
import { FLOOR_SAND, FLOOR_WATER } from './generate.mjs';
import { traceEnergy } from './trace.mjs';

const BAND = 3; // 1 kHz
const FRAMES = 60;
const DRAWN_RAYS = 160;
// Length of the streak behind each ray, metres.
const TAIL = 6;
// Energy per cell shown from black to white, dB relative to all the sound spread evenly.
const DB_LOW = -25;
const DB_HIGH = 12;
const HEAT = [[0, 0, 0, 0], [70, 15, 110, 150], [200, 50, 70, 205], [250, 150, 40, 230], [255, 250, 200, 245]];

/** Where a cave lands on a canvas: `scale` pixels per cell, from (ox, oy). */
export function planTransform({ width, height }, { w, h }) {
  const scale = Math.min(width / w, height / h);
  return { scale, ox: (width - w * scale) / 2, oy: (height - h * scale) / 2 };
}

/** Paint the floor plan: ceiling height as brightness, pools blue, sand tan, S and R marked. */
export function drawCave(ctx, state) {
  const { w, h, solid, ceil, floorMaterial } = state.cave;
  const { scale, ox, oy } = planTransform(ctx.canvas, state.cave);
  let maxCeil = 0;
  for (let c = 0; c < ceil.length; c++) if (!solid[c]) maxCeil = Math.max(maxCeil, ceil[c]);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const c = j * w + i;
      if (solid[c]) continue;
      const light = 18 + 42 * (ceil[c] / maxCeil);
      const hue = floorMaterial[c] === FLOOR_WATER ? 205 : floorMaterial[c] === FLOOR_SAND ? 40 : 25;
      const sat = floorMaterial[c] === FLOOR_WATER ? 60 : floorMaterial[c] === FLOOR_SAND ? 45 : 8;
      ctx.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
      ctx.fillRect(ox + i * scale, oy + j * scale, Math.ceil(scale), Math.ceil(scale));
    }
  }
  drawMarks(ctx, state);
}

/** Mark the source S and the receiver R. */
export function drawMarks(ctx, { cave, source, mic }) {
  const { scale, ox, oy } = planTransform(ctx.canvas, cave);
  const mark = (p, color, label) => {
    const x = ox + (p.x / cave.cell) * scale;
    const y = oy + (p.y / cave.cell) * scale;
    ctx.fillStyle = color;
    // A dark outline keeps the marks visible on bright energy.
    ctx.strokeStyle = '#000';
    ctx.lineWidth = Math.max(2, scale * 0.5);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(x, y, Math.max(4, scale * 0.9), 0, 2 * Math.PI);
    ctx.stroke();
    ctx.fill();
    ctx.font = `bold ${Math.max(12, Math.round(scale * 2.2))}px sans-serif`;
    ctx.strokeText(label, x + scale * 1.4, y + scale * 0.8);
    ctx.fillText(label, x + scale * 1.4, y + scale * 0.8);
  };
  mark(source, '#ffd23f', 'S');
  mark(mic, '#ff5d8f', 'R');
}

/**
 * Follow a click from the source for long enough to cross the cave and come back. Returns
 * { duration, paths, field }:
 * - paths: for the first rays, straight pieces { x0, y0, x1, y1, d0, d1, energy }, with d the
 *   distance travelled in metres and energy the share of the ray's sound left (1 kHz);
 * - field: with `energy`, FRAMES maps of the sound energy over each cell (all of it = 1).
 */
export function simulate({ cave, source, mic, micRadius }, { energy = false, rays = energy ? 2000 : DRAWN_RAYS, materials } = {}) {
  const { w, h, cell } = cave;
  const c = 343;
  const duration = Math.min(0.5, Math.max(0.12, (1.5 * Math.hypot(w, h) * cell) / c));
  const reach = duration * c;
  const paths = Array.from({ length: Math.min(rays, DRAWN_RAYS) }, () => []);
  const field = energy ? Array.from({ length: FRAMES }, () => new Float32Array(w * h)) : null;
  traceEnergy(cave, source, mic, {
    rays, c, micRadius, maxTime: duration, ...(materials && { materials }),
    onSegment(r, p, d, d0, length, E) {
      const L = Math.min(length, reach - d0);
      if (L <= 0) return;
      if (r < paths.length) paths[r].push({ x0: p[0], y0: p[1], x1: p[0] + d[0] * L, y1: p[1] + d[1] * L, d0, d1: d0 + L, energy: E[BAND] * rays });
      if (!field) return;
      const steps = Math.ceil(L / (cell / 2));
      const share = (E[BAND] * L * FRAMES) / (steps * reach);
      for (let s = 0; s < steps; s++) {
        const t = ((s + 0.5) / steps) * L;
        const i = Math.floor((p[0] + d[0] * t) / cell);
        const j = Math.floor((p[1] + d[1] * t) / cell);
        field[Math.min(FRAMES - 1, Math.floor(((d0 + t) / reach) * FRAMES))][j * w + i] += share;
      }
    },
  });
  return { duration, paths, field };
}

/** Streaks of the rays at `t`, 0 to 1 through the simulation; fainter as the walls absorb them. */
export function drawRays(ctx, { cave }, { duration, paths }, t) {
  const { scale, ox, oy } = planTransform(ctx.canvas, cave);
  const px = scale / cave.cell;
  const head = t * duration * 343;
  const tail = Math.max(0, head - TAIL);
  ctx.lineWidth = Math.max(1, scale * 0.3);
  ctx.lineCap = 'round';
  for (const path of paths) {
    for (const s of path) {
      if (s.d1 < tail || s.d0 > head) continue;
      const at = (d) => (Math.min(s.d1, Math.max(s.d0, d)) - s.d0) / (s.d1 - s.d0);
      const [a, b] = [at(tail), at(head)];
      ctx.strokeStyle = `rgba(120, 225, 255, ${(0.15 + 0.85 * s.energy).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(ox + (s.x0 + (s.x1 - s.x0) * a) * px, oy + (s.y0 + (s.y1 - s.y0) * a) * px);
      ctx.lineTo(ox + (s.x0 + (s.x1 - s.x0) * b) * px, oy + (s.y0 + (s.y1 - s.y0) * b) * px);
      ctx.stroke();
    }
  }
}

/** RGBA pixels, one per cell, of the energy at `t` (0 to 1): dark is quiet, white is loud. */
export function energyPixels({ cave }, { field }, t) {
  const { w, h, solid } = cave;
  const map = field[Math.min(FRAMES - 1, Math.floor(t * FRAMES))];
  let open = 0;
  for (const s of solid) if (!s) open++;
  const out = new Uint8ClampedArray(4 * w * h);
  // The border is rock, so the 3 x 3 average that evens out the ray noise stays on the grid.
  for (let c = 0; c < w * h; c++) {
    if (solid[c]) continue;
    let sum = 0;
    let n = 0;
    for (const row of [c - w, c, c + w]) {
      for (let k = row - 1; k <= row + 1; k++) if (!solid[k]) (sum += map[k]), n++;
    }
    if (sum === 0) continue;
    const db = 10 * Math.log10((sum / n) * open);
    const v = Math.min(1, Math.max(0, (db - DB_LOW) / (DB_HIGH - DB_LOW))) * (HEAT.length - 1);
    const k = Math.min(HEAT.length - 2, Math.floor(v));
    for (let a = 0; a < 4; a++) out[4 * c + a] = HEAT[k][a] + (HEAT[k + 1][a] - HEAT[k][a]) * (v - k);
  }
  return out;
}
