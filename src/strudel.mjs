// Strudel adapter. Load it in the REPL with a dynamic import and call `cave()`:
//
//   const { cave } = await import('http://localhost:4173/src/strudel.mjs')
//   const c = await cave({ seed: 7 })
//   s("bd*2, ~ cp").cave(c)
//
// The module imports nothing from @strudel/*: it uses the functions the REPL puts on
// globalThis (`samples`, `register`, `getDrawContext`), or the `scope` passed in.
import { buildProfile } from './profile.mjs';
import { createLiveCave } from './live.mjs';
import { openPanel } from './panel.mjs';
import { drawCave } from './view.mjs';

export { drawCave };

const installed = new WeakSet();
// Caves by scope and options: evaluating the pattern again keeps what was drawn.
const caves = new WeakMap();

// Strudel replaces an orbit's reverb in place, which cuts its tail. Each edit therefore moves to
// the cave's next orbit while the previous ones ring out.
const ORBITS_PER_CAVE = 4;
const FIRST_ORBIT = 40;
const claimed = new WeakMap();

function claimOrbits(scope) {
  const first = claimed.get(scope) ?? FIRST_ORBIT;
  claimed.set(scope, first + ORBITS_PER_CAVE);
  return first;
}

function install(scope) {
  if (installed.has(scope)) return;
  // .cave(profile) plays the pattern through the cave's impulse response. roomsize is the IR
  // length: Strudel cuts a loaded IR to roomsize seconds. The controls are read per query, so a
  // playing pattern follows the edits.
  scope.register('cave', (profile, pat) => pat.withValue((value) => ({ ...value, ...profile.live })));
  installed.add(scope);
}

/**
 * Generate a cave, trace its reverb and register the impulse response as a Strudel sound.
 * Options are those of `buildProfile`. The same options return the same cave, drawn edits
 * included. Returns the profile with:
 * - `edit()`: open a panel to draw the cave; a playing pattern follows the edits;
 * - `fx(pattern)`: the pattern played through the cave (same as `pattern.cave(profile)`);
 * - `native(pattern)`: the pattern through Strudel's built-in reverb set to approximate the
 *   cave as generated;
 * - `draw(ctx?)`: paint the floor plan on a canvas (default: the REPL's draw canvas).
 */
export function cave(opts = {}, scope = globalThis) {
  for (const fn of ['samples', 'register']) {
    if (typeof scope[fn] !== 'function') {
      return Promise.reject(new Error(`cave(): scope.${fn} is missing; run inside the Strudel REPL or pass a scope`));
    }
  }
  install(scope);
  if (opts.cave) return create(opts, scope);
  if (!caves.has(scope)) caves.set(scope, new Map());
  const known = caves.get(scope);
  const key = JSON.stringify(opts);
  if (!known.has(key)) {
    const made = create(opts, scope);
    known.set(key, made);
    made.catch(() => known.delete(key));
  }
  return known.get(key);
}

async function create(opts, scope) {
  const built = buildProfile(opts);
  const room = built.controls.room;
  const firstOrbit = claimOrbits(scope);
  let edits = 0;
  const url = await load(scope, built.name, built.wav);

  const profile = {
    ...built,
    room,
    url,
    live: { ir: built.name, roomsize: built.seconds, room, orbit: firstOrbit },
    fx: (pat) => pat.withValue((value) => ({ ...value, ...profile.live })),
    native: (pat) =>
      pat
        .room(built.native.room)
        .roomsize(built.native.roomsize)
        .roomfade(built.native.roomfade)
        .roomlp(built.native.roomlp)
        .roomdim(built.native.roomdim),
    nativeSettings: built.native,
    draw: (ctx = scope.getDrawContext()) => drawCave(ctx, editor.state),
    edit() {
      panel ??= openPanel(editor, { title: built.name, materials: opts.materials, onClose: () => (panel = null) });
      return profile;
    },
  };

  let panel = null;
  const editor = createLiveCave(built, opts, {
    status: (text) => panel?.status(text),
    async publish(result) {
      const orbit = firstOrbit + (++edits % ORBITS_PER_CAVE);
      if (!result) {
        // Rock between source and receiver: no reverb reaches it.
        profile.live = { ...profile.live, room: 0 };
        panel?.status('S and R are walled off');
        return;
      }
      const name = `${built.name}_${edits}`;
      await load(scope, name, result.wav);
      profile.live = { ir: name, roomsize: result.seconds, room, orbit };
      const mid = result.metrics[1000];
      panel?.status(`${(mid.t30 ?? mid.edt).toFixed(1)} s decay${result.full ? '' : ', refining'}`);
    },
  });
  profile.editor = editor;
  return profile;
}

/** Register a wav as a sound, decoded ahead of its first use where the scope allows. */
async function load(scope, name, wav) {
  const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
  await scope.samples({ [name]: [url] });
  if (scope.loadBuffer && scope.getAudioContext) await scope.loadBuffer(url, scope.getAudioContext(), name);
  return url;
}
