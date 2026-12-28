// Floating editor for a live cave: drag to carve, Shift-drag or Fill to add rock, drag S and R.
// The title bar moves the panel; Rays and Energy show sound spreading from S in slow motion.
import { drawCave, drawMarks, drawRays, energyPixels, planTransform, simulate } from './view.mjs';

const WIDTH = 480;
const MARGIN = 16;
// Seconds one pass of the slow-motion views takes.
const LOOP = 6;
// Shortest time between simulations while the cave is being drawn, ms.
const RESIMULATE = 250;

const element = (tag, props = {}, style = {}) => {
  const el = Object.assign(document.createElement(tag), props);
  Object.assign(el.style, style);
  return el;
};

/** Open the panel for `live`. Returns { status, redraw, close }. */
export function openPanel(live, { title, materials, onClose }) {
  const ratio = globalThis.devicePixelRatio || 1;
  const height = Math.round((WIDTH * live.state.cave.h) / live.state.cave.w);
  const root = element('div', { id: `cave-panel-${title}` }, {
    position: 'fixed', right: `${MARGIN}px`, bottom: `${MARGIN}px`, zIndex: 10000, width: `${WIDTH}px`, padding: '0 10px 10px',
    boxSizing: 'content-box', background: '#141414', color: '#eee', font: '13px system-ui, sans-serif', borderRadius: '8px',
    boxShadow: '0 4px 24px rgba(0,0,0,.5)',
  });
  const canvas = element('canvas', { width: WIDTH * ratio, height: height * ratio }, {
    width: `${WIDTH}px`, height: `${height}px`, background: '#000', borderRadius: '4px', cursor: 'crosshair',
    touchAction: 'none', display: 'block',
  });
  canvas.setAttribute('aria-label', `Floor plan of ${title}`);
  const ctx = canvas.getContext('2d');
  const button = (parent, text, onclick, tip = '') => {
    const b = element('button', { textContent: text, type: 'button', onclick, title: tip }, {
      background: '#2a2a2a', color: '#eee', border: '1px solid #555', borderRadius: '4px', padding: '3px 9px', cursor: 'pointer',
    });
    parent.append(b);
    return b;
  };
  const press = (b, on) => {
    b.style.background = on ? '#7a4b1c' : '#2a2a2a';
    b.setAttribute('aria-pressed', String(on));
  };

  const header = element('div', { title: 'Drag to move' }, {
    display: 'flex', gap: '10px', alignItems: 'center', padding: '8px 0', cursor: 'move', touchAction: 'none', userSelect: 'none',
  });
  const name = element('strong');
  const text = element('span', { textContent: 'drag to carve, Shift-drag to fill' }, { flex: 1, textAlign: 'right', color: '#bbb' });
  text.setAttribute('role', 'status');
  header.append(name, text);

  const bar = element('div', {}, { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' });
  let filling = false;
  const mode = button(bar, 'Fill', () => press(mode, (filling = !filling)), 'Add rock instead of carving');
  press(mode, false);
  const size = element('input', { type: 'range', min: 1.5, max: 10, step: 0.5, value: 3, title: 'Brush size' }, { width: '70px' });
  size.setAttribute('aria-label', 'Brush size');
  bar.append(size);
  button(bar, 'Clear', () => (live.clear(), redraw()), 'Rock everywhere but around S and R');
  button(bar, 'Reset', () => (live.reset(), redraw()), 'Undo every edit to this cave');
  button(bar, 'Randomize', () => (live.randomize(), redraw()), 'Generate another cave');
  bar.append(element('span', {}, { flex: 1 }));

  // The plan without its overlay, repainted only when the cave changes.
  const plan = element('canvas', { width: canvas.width, height: canvas.height }).getContext('2d');
  const heat = element('canvas').getContext('2d');
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let view = null;
  let sim = null;
  let stale = false;
  let simulatedAt = -Infinity;
  let started = 0;
  let frame = 0;

  function show(now) {
    frame = 0;
    if (view && (!sim || (stale && now - simulatedAt > RESIMULATE))) {
      sim = simulate({ ...live.state, micRadius: live.micRadius }, { energy: view === 'energy', materials });
      stale = false;
      simulatedAt = now;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = view ? 0.45 : 1;
    ctx.drawImage(plan.canvas, 0, 0);
    ctx.globalAlpha = 1;
    if (!view) return;
    const t = still ? 0.3 : (((now - started) / 1000) % LOOP) / LOOP;
    if (view === 'rays') drawRays(ctx, live.state, sim, t);
    // The walls may have moved since the simulation, but the grid is the same until a new cave.
    else {
      const { w, h } = live.state.cave;
      const { scale, ox, oy } = planTransform(canvas, live.state.cave);
      Object.assign(heat.canvas, { width: w, height: h });
      heat.putImageData(new ImageData(energyPixels(live.state, sim, t), w, h), 0, 0);
      ctx.drawImage(heat.canvas, ox, oy, w * scale, h * scale);
    }
    drawMarks(ctx, live.state);
    ctx.fillStyle = '#fff';
    ctx.font = `${12 * ratio}px system-ui, sans-serif`;
    ctx.fillText(`${Math.round(t * sim.duration * 1000)} ms after a click at S`, 8 * ratio, canvas.height - 8 * ratio);
    if (!still || stale) frame = requestAnimationFrame(show);
  }
  const refresh = () => (frame ||= requestAnimationFrame(show));
  let shown = null;
  function redraw() {
    const { cave, seed } = live.state;
    // Another cave has another grid: the old simulation does not fit it.
    if (cave !== shown) sim = null;
    shown = cave;
    name.textContent = `cave, seed ${seed}`;
    drawCave(plan, live.state);
    stale = true;
    refresh();
  }
  const views = {};
  const setView = (next) => {
    view = view === next ? null : next;
    for (const [key, b] of Object.entries(views)) press(b, key === view);
    sim = null;
    started = performance.now();
    refresh();
  };
  views.rays = button(bar, 'Rays', () => setView('rays'), 'Follow rays of sound from S');
  views.energy = button(bar, 'Energy', () => setView('energy'), 'Loudness across the cave: dark is quiet, white is loud');
  for (const b of Object.values(views)) press(b, false);

  // Moving the panel. It stays inside the window, also when the window shrinks.
  const place = (left, top) => {
    const box = root.getBoundingClientRect();
    const fit = (v, room) => `${Math.max(0, Math.min(v, room))}px`;
    Object.assign(root.style, { left: fit(left, innerWidth - box.width), top: fit(top, innerHeight - box.height), right: 'auto', bottom: 'auto' });
  };
  const keepInside = () => {
    const box = root.getBoundingClientRect();
    place(box.left, box.top);
  };
  let grip = null;
  header.onpointerdown = (event) => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    header.setPointerCapture(event.pointerId);
    const box = root.getBoundingClientRect();
    grip = { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  header.onpointermove = (event) => grip && place(event.clientX - grip.x, event.clientY - grip.y);
  header.onpointerup = header.onpointercancel = () => (grip = null);
  addEventListener('resize', keepInside);

  const close = () => {
    cancelAnimationFrame(frame);
    removeEventListener('resize', keepInside);
    root.remove();
    onClose?.();
  };
  button(header, 'Close', close);
  root.append(header, canvas, bar);
  document.body.append(root);

  const at = (event) => {
    const box = canvas.getBoundingClientRect();
    const { cell } = live.state.cave;
    const { scale, ox, oy } = planTransform(box, live.state.cave);
    return { x: ((event.clientX - box.left - ox) / scale) * cell, y: ((event.clientY - box.top - oy) / scale) * cell };
  };
  let drag = null;
  const apply = (event) => {
    const p = at(event);
    if (drag.point) live.move(drag.point, p);
    else live.stroke(drag.last, p, { radius: size.value * live.state.cave.cell, open: !drag.fill });
    drag.last = p;
    redraw();
  };
  canvas.oncontextmenu = (event) => event.preventDefault();
  canvas.onpointerdown = (event) => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const p = at(event);
    const near = (q) => Math.hypot(p.x - q.x, p.y - q.y) < 2.5 * live.state.cave.cell;
    const point = near(live.state.source) ? 'source' : near(live.state.mic) ? 'mic' : null;
    drag = { point, last: p, fill: filling || event.shiftKey || event.button === 2 };
    if (!point) apply(event);
  };
  canvas.onpointermove = (event) => drag && apply(event);
  canvas.onpointerup = canvas.onpointercancel = () => (drag = null);
  redraw();
  return { status: (message) => (text.textContent = message), redraw, close };
}
