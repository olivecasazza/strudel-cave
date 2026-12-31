# strudel-cave

Procedural 2D caves and ray-traced reverb for [Strudel](https://strudel.cc). A cave is a floor
plan with a ceiling height per cell; the tracer follows sound through it in 3D and produces a
stereo impulse response that Strudel's `ir` control plays.

Plain ES modules, no dependencies and no build step. Node 22 or later for the local server.

[![strudel-cave demo](https://github.com/olivecasazza/strudel-cave/raw/demo-assets/strudel-cave-demo.gif)](https://github.com/olivecasazza/strudel-cave/raw/demo-assets/strudel-cave-demo.mp4)

https://github.com/olivecasazza/strudel-cave/raw/demo-assets/strudel-cave-demo.mp4

The GIF is silent; the link above is the video with sound. CI records both on every change to `src/` or `demo/`. `nix run .#demo -- demo.mp4` records it locally.

## Quick start

In the Strudel REPL at https://strudel.cc:

```js
const { cave } = await import('https://cdn.jsdelivr.net/gh/olivecasazza/strudel-cave@v0.1.0/src/strudel.mjs')
const c = await cave({ seed: 7 })

c.edit()                     // draw the cave while it plays
s("bd*2, ~ cp").cave(c)      // through the traced impulse response
c.native(s("bd*2"))          // Strudel's built-in reverb set to approximate it
c.draw()                     // floor plan on the REPL canvas
```

Building a default cave takes about 4 s.

### Load it in every session

Set the REPL's prebake script to the contents of [examples/prebake.strudel](examples/prebake.strudel).
It puts `cave` on `globalThis`, because declarations in a prebake script are not visible to
patterns. Patterns can then call `await cave({ seed: 7 })` directly.

### Run it locally

```
nix run github:olivecasazza/strudel-cave     # serves http://localhost:4173/src/strudel.mjs
npm run serve                                # the same, from a checkout; PORT overrides 4173
```

Import `http://localhost:4173/src/strudel.mjs` instead of the CDN URL. The server sends CORS
headers. The import needs an `http://` REPL (for example `pnpm dev` in a Strudel checkout):
Safari blocks `http://localhost` from `https://strudel.cc`.

## Options

`cave(options)`:

| Option | Default | Effect |
|:--|:--|:--|
| `seed` | 1 | Cave shape, positions and noise. The same seed gives the same bytes within one JavaScript engine; between engines (Safari and Node, for example) the traced rays and noise differ slightly. |
| `cell` | by seed, 0.25 to 0.65 | Metres per grid cell. The main control of reverb length: doubling it doubles the chamber size and the decay time. |
| `width`, `height` | 120, 80 cells | Map size in metres. Little effect on decay. |
| `fill`, `steps` | 0.45, 5 | Rock density and smoothing passes. |
| `minCeil`, `maxCeil` | 1.8, by seed 3 to 12 | Ceiling height limits in metres. |
| `ceilSlope` | by seed, 0.5 to 1.3 | Metres the ceiling rises per metre from the nearest wall. |
| `poolFraction`, `sandFraction` | by seed, 0 to 0.24 | Share of the floor that is water or sand. |
| `separation`, `z` | 6, 1.6 | Source to receiver distance and their height, metres. |
| `temperature`, `humidity` | 20, 50 | Air, in degrees C and percent. |
| `rays`, `maxTime` | 12000, 6 | Tracing effort and longest response in seconds. |
| `room` | 0.6 | Wet level. |

### Drawing a cave while it plays

`c.edit()` opens a panel. Drag to carve, Shift-drag or **Fill** to add rock, drag `S` and `R` to
move the source and the receiver. **Clear** leaves a small gallery around them; **Reset** undoes
every edit. **Randomize** generates another cave and shows its seed, for `cave({ seed })`. A chamber
drawn wider also gets a higher ceiling. Drag the title bar to move the panel.

**Rays** and **Energy** loop the first moments after a click at `S`, in slow motion. Rays fade as the
walls absorb them. Energy shows loudness at 1 kHz, from dark (quiet) to white (loud).

A pattern using `.cave(c)` follows the edits. A rough trace (1500 rays, first 2.5 s) plays while
you draw, and the full one replaces it when the pointer rests. Rock between `S` and `R` silences
the reverb. `c.native` keeps the settings of the generated cave.

Each cave uses four orbits, from 40 up, so the old tail rings out when an edit replaces the
response. Evaluating the code again keeps the drawing; reloading the page discards it. Every
trace stays in Strudel's sample cache until then, about 1 to 2 MB each.

The profile also carries `metrics` (T30, EDT, C80, Ts per octave band), `seconds`, `wav`,
`controls` and `nativeSettings`.

## Use from JavaScript

`strudel-cave/core` exports the generator, tracer and synthesiser without the Strudel adapter
(`src/index.mjs`). The package is not published on npm; depend on it from GitHub:

```json
{ "dependencies": { "strudel-cave": "github:olivecasazza/strudel-cave#v0.1.0" } }
```

```js
import { buildProfile } from 'strudel-cave/core'
```

### Trace a 3D scan

`traceEnergy` also takes a closed triangle mesh, in metres with z up, for shapes a floor plan
cannot hold. `flattenMesh` turns the same mesh into a cave, to compare the two. After `v0.1.0`.

```js
import { makeMesh, flattenMesh, traceEnergy } from 'strudel-cave/core'

const mesh = makeMesh({ positions, indices })
const trace = traceEnergy(mesh, source, mic)
const { cave, kept, place } = flattenMesh(mesh) // kept: share of the volume that survives
const flat = traceEnergy(cave, place(source), place(mic))
```

## Nix flake input

```nix
{
  inputs.strudel-cave.url = "github:olivecasazza/strudel-cave";
  # packages.default installs $out/share/strudel-cave and $out/bin/strudel-cave;
  # overlays.default adds the package to nixpkgs.
}
```

`processComposeModules.default` is a
[process-compose-flake](https://github.com/Platonic-Systems/process-compose-flake) module that adds
a `strudel-cave` process serving the package. `strudel-cave.port` sets the port (default 4173). It
builds from the consumer's `pkgs`; set `inputs.nixpkgs.follows` so the stack and this flake share
one build.

## Accuracy

The reverb is physically based: the solver agrees with exact solutions and the metric code agrees
with an independent analysis of the same recordings. The hold-out accuracy criteria are not all met.
T30 matches the published values within 6 % at four sites, but position-dependent prediction fails:
in the Innocent Railway Tunnel the T30 error is 44 % at the portal, against a bound of 26 %, and 68
% mid-tunnel, against a bound of 10 %. The Maes Howe EDT error is 13 % against a bound of 10 %. Of
five spaces with published geometry and nothing fitted, one met its error bounds (BRAS seminar
room) and four did not (BRAS coupled rooms, Munich underground station, and two halls traced as
meshes, where C80 was met but T20 and EDT were not). Default procedural caves
fall inside the recorded low-frequency decay tilt range for 5 of 6 seeds, not all. See
[docs/validation.md](docs/validation.md) for every criterion and [docs/model.md](docs/model.md) for
the model and material data.

## Tests

```
npm test                  # generator, metrics, materials, tracer, synthesiser, profile
npm run test:validation   # the validation harness and the comparisons that hold
npm run validate          # every pre-registered criterion; exits 1 while any is unmet
```

Details are in [docs/validation.md](docs/validation.md#tests).

## Licence

MIT, Copyright (c) 2026 Olive Casazza; see [LICENSE](LICENSE). Data files in `validation/`
derived from recordings keep their source's licence, listed in
[docs/validation.md](docs/validation.md#data-licences).
