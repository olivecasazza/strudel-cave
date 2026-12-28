// Parpallo cave, main chamber, digitised from the plan (Fig. 4.3) and long section (Fig. 3.2) of
// the thesis cited in parpallo.json. x runs east and y south, metres. The side gallery and the
// rock ledge at its entrance, 5 m above the floor, are treated as solid rock.
import { makeCave } from '../src/generate.mjs';

const PX = 39.6; // plan pixels per metre, from the scale bar
const at = ([x, y]) => ({ x: (x - 690) / PX, y: (y - 280) / PX });
const OUTLINE = [
  [800, 322], [870, 318], [890, 300], [915, 400], [925, 450], [927, 520], [950, 580], [990, 650], [992, 720], [985, 770],
  [985, 820], [1010, 850], [915, 900], [865, 865], [820, 800], [800, 770], [803, 710], [765, 680], [725, 640], [712, 590],
  [735, 510], [780, 500], [808, 455], [812, 400],
].map(at);
// Edge of the roof; the chamber is open to the sky south of it.
const DRIP = [[760, 830], [820, 790], [865, 720], [992, 680], [1040, 665]].map(at);
const MARKS = { R1: [860, 472], R2: [837, 650], R3: [878, 768], S1: [750, 588], S2: [925, 671] };
// Section: roof height against distance north of the drip line at the middle of the chamber.
const ROOF = [[0, 16.6], [3, 16.4], [5, 17.2], [7, 16], [9.5, 14], [11, 11], [12, 10], [20, 10]];
const PARAPET = 4.7; // height of the rock step below the mouth

const inside = (poly, x, y) => {
  let odd = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
  }
  return odd;
};
const lerp = (table, v) => {
  for (let i = 1; i < table.length; i++) {
    const [a, za] = table[i - 1];
    const [b, zb] = table[i];
    if (v <= b) return za + ((zb - za) * Math.max(0, v - a)) / (b - a);
  }
  return table.at(-1)[1];
};
const dripY = (x) => lerp(DRIP.map((p) => [p.x, p.y]), x);

/** `shift` moves every transducer (m); `mouth` moves the drip line south (m); `height` is theirs. */
export function parpallo({ height = 1.5, shift = { x: 0, y: 0 }, mouth = 0 } = {}) {
  const cell = 0.2;
  const w = Math.ceil(9 / cell);
  const h = Math.ceil(16.5 / cell);
  const solid = new Uint8Array(w * h);
  const ceil = new Float32Array(w * h);
  const middle = at([870, 0]).x;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) * cell;
      const y = (j + 0.5) * cell;
      const edge = i === 0 || j === 0 || i === w - 1 || j === h - 1;
      solid[j * w + i] = !edge && inside(OUTLINE, x, y) ? 0 : 1;
      ceil[j * w + i] = lerp(ROOF, dripY(middle) - y);
    }
  }
  const open = (kind, x, y, z) => y > dripY(x) + mouth && (kind === 'ceiling' || (kind === 'wall' && z > PARAPET));
  const mark = (name) => {
    const p = at(MARKS[name]);
    return { x: p.x + shift.x, y: p.y + shift.y, z: height };
  };
  const positions = {};
  for (const s of ['S1', 'S2']) for (const r of ['R1', 'R2', 'R3']) positions[s + r] = { src: mark(s), mic: mark(r) };
  return { cave: makeCave({ w, h, cell, solid, ceil }), temperature: 15, micRadius: 0.4, sinks: [open], positions };
}
