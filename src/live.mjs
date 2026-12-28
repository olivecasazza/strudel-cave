import { buildProfile, placeTransducers } from './profile.mjs';
import { generateCave } from './generate.mjs';
import { brush, connected, copyCave, fillAll, fits, refreshCeiling, stroke } from './edit.mjs';

const PREVIEW_RAYS = 1500;
// A preview's tail stops here, seconds: tracing and synthesis cost grows with it, and the full
// trace restores the rest.
const PREVIEW_TIME = 2.5;
// Idle time after an edit before the full-quality trace, ms.
const SETTLE = 300;

/** Runs `buildProfile` in a module worker, or inline where there are none (Node). */
export function createTracer() {
  if (typeof Worker === 'undefined') {
    return { run: async (opts) => buildProfile(opts), stop() {} };
  }
  // A worker script must share the page's origin; a blob that imports the module does.
  const url = URL.createObjectURL(
    new Blob([`import ${JSON.stringify(new URL('./worker.mjs', import.meta.url).href)};`], { type: 'text/javascript' }),
  );
  const worker = new Worker(url, { type: 'module' });
  const waiting = new Map();
  let next = 0;
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) reject(new Error(data.error));
    else resolve(data);
  };
  worker.onerror = (event) => {
    for (const { reject } of waiting.values()) reject(new Error(event.message || 'the tracing worker failed to load'));
    waiting.clear();
  };
  return {
    run: (opts) =>
      new Promise((resolve, reject) => {
        waiting.set(++next, { resolve, reject });
        worker.postMessage({ id: next, opts });
      }),
    stop: () => worker.terminate(),
  };
}

/**
 * An editable cave. Each edit is traced twice: a rough pass while the pointer moves, a full one
 * once it rests. `publish({ wav, seconds, metrics, full })` receives the results in edit order;
 * `publish(null)` means no open path joins source and receiver. `status(text)` reports failures.
 */
export function createLiveCave(built, opts, { publish, status = () => {}, tracer = createTracer }) {
  const copy = ({ cave, source, mic, seed }) => ({ cave: copyCave(cave), source: { ...source }, mic: { ...mic }, seed });
  let original = copy({ ...built, seed: opts.seed ?? 1 });
  const state = copy(original);
  let micRadius = built.micRadius;
  let revision = 0;
  let previewing = false;
  let published = 0;
  let timer = null;
  let preview = null;
  let full = null;

  const job = (rays, maxTime) => ({
    ...opts,
    cave: { ...state.cave, shape: undefined },
    source: state.source,
    mic: state.mic,
    micRadius,
    seed: state.seed,
    rays,
    maxTime,
  });

  async function deliver(result, at, isFull) {
    // A full trace may finish after a newer edit was already previewed.
    if (at < published) return;
    published = at;
    await publish({ ...result, full: isFull });
  }

  async function runPreview() {
    if (previewing) return;
    previewing = true;
    try {
      while (published < revision) {
        const at = revision;
        if (!connected(state.cave, state.source, state.mic)) {
          published = at;
          await publish(null);
          continue;
        }
        preview ??= tracer();
        const maxTime = Math.min(opts.maxTime ?? 6, PREVIEW_TIME);
        await deliver(await preview.run(job(PREVIEW_RAYS, maxTime)), at, false);
      }
    } catch (error) {
      published = revision;
      status(`trace failed: ${error.message}`);
    } finally {
      previewing = false;
    }
  }

  async function runFull() {
    const at = revision;
    if (!connected(state.cave, state.source, state.mic)) return;
    full ??= tracer();
    try {
      const result = await full.run(job(opts.rays ?? 12000, opts.maxTime ?? 6));
      if (at === revision) await deliver(result, at, true);
    } catch (error) {
      status(`trace failed: ${error.message}`);
    }
  }

  function changed() {
    refreshCeiling(state.cave);
    revision++;
    clearTimeout(timer);
    timer = setTimeout(runFull, SETTLE);
    return runPreview();
  }

  const keep = () => [state.source, state.mic];
  return {
    state,
    get micRadius() {
      return micRadius;
    },
    /** Open or fill along a-b (metres). Returns the preview's promise, or null if nothing changed. */
    stroke: (a, b, { radius, open }) =>
      stroke(state.cave, a, b, { radius, open, keep: keep(), micRadius }) ? changed() : null,
    dot: (p, { radius, open }) =>
      brush(state.cave, { ...p, radius, open, keep: keep(), micRadius }) ? changed() : null,
    /** Move 'source' or 'mic' where it fits; otherwise it stays. */
    move(which, p) {
      const to = { ...state[which], x: p.x, y: p.y };
      if (!fits(state.cave, to, micRadius)) return null;
      state[which] = to;
      return changed();
    },
    clear() {
      fillAll(state.cave, state.source, state.mic, Math.max(1.5, 4 * state.cave.cell));
      return changed();
    },
    reset() {
      Object.assign(state, copy(original));
      return changed();
    },
    /**
     * Replace the cave with the one of another seed, keeping the other options; `reset` then
     * returns to it. Seeds that give no usable cave are skipped.
     */
    randomize(seed = Math.floor(Math.random() * 1e6)) {
      for (let tries = 0; ; tries++, seed++) {
        try {
          const cave = generateCave({ ...opts, seed });
          const placed = placeTransducers(cave, { separation: opts.separation, z: opts.z });
          micRadius = placed.micRadius;
          original = { cave, source: placed.source, mic: placed.mic, seed };
          break;
        } catch (error) {
          if (tries < 20) continue;
          status(`no cave found: ${error.message}`);
          return null;
        }
      }
      Object.assign(state, copy(original));
      return changed();
    },
    stop() {
      clearTimeout(timer);
      preview?.stop();
      full?.stop();
      preview = full = null;
    },
  };
}
