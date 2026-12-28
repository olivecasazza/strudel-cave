// Geometry and transducer positions of the recorded spaces, built from the published
// descriptions cited in datasets.json.
import { makeCave, caveFromPredicate } from '../src/generate.mjs';

const MARGIN = 1;

/** Maes Howe: 4.6 m cube, source at the centre, receiver 2 m away toward the back wall. */
export function maesHowe() {
  const side = 4.6;
  const cell = 0.1;
  const cave = caveFromPredicate({
    width: side + 2 * MARGIN,
    height: side + 2 * MARGIN,
    cell,
    ceiling: side,
    inside: (x, y) => x > MARGIN && x < MARGIN + side && y > MARGIN && y < MARGIN + side,
  });
  const c = MARGIN + side / 2;
  return {
    cave,
    temperature: 10,
    micRadius: 0.25,
    sinks: [],
    positions: { mh: { src: { x: c, y: c, z: 1.5 }, mic: { x: c + 2, y: c, z: 1.5 } } },
  };
}

/**
 * Innocent Railway Tunnel: 517 m long, arched section 6 m wide and 4.5 m high. The arch is a
 * superellipse of exponent 4, which gives the published 13 000 m3; a half-ellipse gives 11 000.
 * x runs from the south-east portal. Both portals absorb everything unless `portals` is false.
 * `height` is the transducer height, 0.5 m in the diagrams and 1.5 m in the Read Me.
 */
export function tunnel({ portals = true, height = 0.5 } = {}) {
  const length = 517;
  const width = 6;
  const rise = 4.5;
  const cell = 0.25;
  const w = Math.round((length + 2 * MARGIN) / cell);
  const h = Math.round((width + 2 * MARGIN) / cell);
  const solid = new Uint8Array(w * h);
  const ceil = new Float32Array(w * h);
  const yc = MARGIN + width / 2;
  for (let j = 0; j < h; j++) {
    const y = (j + 0.5) * cell;
    // Rock cells take the height of the nearest open cell so interpolation stays flat at the wall.
    const off = Math.min(Math.abs(y - yc), width / 2 - cell / 2);
    const z = rise * (1 - (off / (width / 2)) ** 4) ** 0.25;
    for (let i = 0; i < w; i++) {
      const x = (i + 0.5) * cell;
      const open = x > MARGIN && x < MARGIN + length && y > MARGIN && y < MARGIN + width;
      solid[j * w + i] = open ? 0 : 1;
      ceil[j * w + i] = z;
    }
  }
  const cave = makeCave({ w, h, cell, solid, ceil });
  const side = MARGIN + 0.5;
  const at = (fromPortal) => ({ x: MARGIN + fromPortal, y: side, z: height });
  const all = { y0: -1, y1: width + 2 * MARGIN + 1 };
  return {
    cave,
    temperature: 17,
    micRadius: 0.4,
    sinks: portals
      ? [
          { x0: -1, x1: MARGIN + 0.3, ...all },
          { x0: MARGIN + length - 0.3, x1: length + 2 * MARGIN + 1, ...all },
        ]
      : [],
    positions: {
      f: { src: at(55), mic: at(50) },
      e: { src: at(7.5), mic: at(2.5) },
      middle: { src: at(253.5), mic: at(263.5) },
    },
  };
}
