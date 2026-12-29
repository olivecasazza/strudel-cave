# Validation

## Tests

```
npm test                  # generator, metrics, materials, tracer, synthesiser, profile
npm run test:validation   # the validation harness and the comparisons that hold
npm run validate          # every pre-registered criterion; exits 1 while any is unmet
```

`npm test` checks the solver against closed-form physics. Each check is paired with a broken
variant that must fail it:

| Check | Reference |
|:--|:--|
| Decay time in boxes, a rotated box and a cylinder | Exact solution for Lambert walls (renewal equation over the free-path distribution), within 5 % |
| First reflections | Image-source arrival times |
| Direct sound | Arrival at d/c, 1/d² level, wall occlusion |
| Coupled chambers | Two decay slopes, late slope bounded by the live chamber's own decay |
| Air absorption | ISO 9613-1 values at four temperature and humidity conditions |
| Metrics | Known exponential decays, noise floors, closed-form C80, D50 and Ts |
| Synthesis | Band decay, clarity, centre time and level against the traced energy |

## Validation against recordings

Recordings are from the [OpenAIR](https://www.openair.hosted.york.ac.uk/) library, University
of York, CC BY 4.0, attributed to www.openairlib.net. `npm run fetch-data` downloads them to
`validation/data/` (not committed); `validation/reference-metrics.json` holds the derived
metrics. Thresholds were written in `validation/thresholds.json` before any site was simulated;
later changes are listed there under `amendments`.

Geometry-matched comparison uses two stone spaces and one natural cave, Parpalló, for which a plan,
a section, positions and measured metrics are published.

| Criterion | Status |
|:--|:--|
| T30 from this package matches the T30 the dataset authors published (16 band values, 4 sites) | Met, all within 6 % |
| Maes Howe chamber: absorption fitted to T30 only; EDT, C80, D50 and Ts predicted within 2 JND | Not met: EDT error 13 % against a 10 % bound; C80, D50 and Ts are within bound |
| Innocent Railway Tunnel, portal position predicted from a calibration 50 m inside | Not met: T30 error 44 %, bound 26 % |
| Innocent Railway Tunnel, portal: error at most half that of a position-blind model | Not met |
| Innocent Railway Tunnel, mid-tunnel position predicted from the same calibration | Not met: T30 error 68 %, bound 10 % |
| Innocent Railway Tunnel, mid-tunnel: error at most half that of a position-blind model | Not met |
| Controls rejected: sealed portal, prediction scored against the wrong position | Met |
| Low-frequency decay tilt: concert hall and auditorium fall outside the range of cave and mine recordings | Met |
| Low-frequency decay tilt: default procedural caves fall inside that range | Not met: 5 of 6 seeds, and 29 of the first 30; seed 6 is at 1.96 against a limit of 1.91 |

What this supports: the solver agrees with exact solutions, the metric code agrees with an
independent analysis of the same recordings, and in a single stone chamber C80, D50 and Ts
follow from a T30-only fit. EDT there is 21 % high at 500 Hz and 15 % low at 1 kHz. A plain
exponential decay predicts that chamber about as well, so it does not separate the tracer from
a statistical model.

What it does not support: position-dependent prediction. Moving to the tunnel portal shortens
the measured EDT by 35 to 44 % and the modelled EDT by about 20 %; the modelled T30 hardly
changes above 500 Hz with the fitted scattering of 0.05. `node validation/explore-scatter.mjs`
shows that scattering of 0.2 to 0.7 brings T30 at the portal inside the measurement spread, but
that choice was made after seeing the result and is not a confirmed prediction. No setting
reproduces the mid-tunnel recording, which decays faster than the recording 50 m from the
portal.

The mismatch is in the first second. At 1 and 2 kHz the recordings at both positions decay fast
at first (60 dB in about 1.1 to 1.5 s) and then slowly (2.2 to 3.4 s); the model's decay is
nearly straight. Background noise is not the cause: the mid-tunnel decay is clean for about
60 dB. These changes, each refitted 50 m from the portal, leave the mid-tunnel T30 error at 45 %
or more: scattering from 0 to 0.7, a semi-elliptical vault, angle-dependent absorption, a floor
0.2 or 4 times as absorbent as the walls, and mid-tunnel transducers on the centre line. In a
tunnel with the same walls throughout, open portals can only shorten the decay near the ends,
which is the opposite of what was recorded. The published data do not say what differs.

Loudspeaker direction explains part of the portal error but not the mid-tunnel one. With
assumed directional patterns (the dataset publishes none), each scored against its own
recordings, the single-loudspeaker EDT error at the portal falls from 78 % to 9 % at scattering
0.1. The mid-tunnel T30 error is 112 % with one loudspeaker and 49 to 58 % with four. The
package's source is omnidirectional.

The Maes Howe EDT miss is within chance for one recording. Repeated synthesis from the same
trace varies EDT by 6 to 11 % (one standard deviation), and 14 % of simulated single responses
score worse than the recording does. Scattering from 0.1 to 0.9 leaves the error at about 13 %.
The criterion stays not met: a single recording cannot settle a 10 % EDT bound.

### BRAS seminar room

A 145 m3 room from the [Benchmark for Room Acoustical Simulation](https://doi.org/10.14279/depositonce-6726.2)
(Aspöck et al., CC BY-SA 4.0), with exact geometry, positions and materials. The rules are in
`validation/bras.json`. Predictions for two loudspeaker and five microphone positions were saved
before any recording was read, using the published initial absorption estimates; nothing was fitted.

| Metric, mean over ten pairs at 500 Hz to 2 kHz | Error | Bound | Perfect model | Status |
|:--|--:|--:|--:|:--|
| Reverberation time (T20) | 3.8 % | 10 % | 1.4 % | Met |
| EDT | 5.4 % | 10 % | 3.5 % | Met |
| C80 | 0.42 dB | 2 dB | 0.45 dB | Met |

"Perfect model" is the score of one synthesised response against its own prediction.

With the benchmark's fitted absorption, T20 (18 %) and EDT (14 %) are not met. That set was adjusted
until Eyring's formula gave the measured reverberation time; the tracer decays more slowly than
Eyring in this room, so the adjustment does not carry over. The registered reading would call the
EDT miss a simulator fault, and did not foresee the initial set passing.

The room does not test position dependence: giving every pair the simulated mean scores almost the
same. Errors in the absorption estimates and the tracer could also cancel.

### BRAS coupled rooms

Scene 8 of the same benchmark: a furnished laboratory joined to a reverberation chamber by a door,
measured nearly closed and open, with the source in either room. Rules are in `validation/bras8.json`.

| Mean over 500 Hz to 2 kHz | T20 | EDT | C80 |
|:--|--:|--:|--:|
| Bound | 10 % | 10 % | 2 dB |
| Published initial absorption, eight cases, nothing fitted | 39 %, not met | 45 %, not met | 2.4 dB, not met |
| Same value given to every case | 86 % | 124 % | 4.9 dB |
| Absorption fitted with the door nearly closed, four open-door cases predicted | 11 %, not met | 12 %, not met | 0.9 dB, met |
| Closed-door values reused for the open door | 42 % | 17 % | 1.6 dB |

With nothing fitted, all three errors are at most half those of the position-blind model, so the tracer
follows the differences between places. The absolute values do not follow from the published
absorption: the fit needed 1.4 to 2.8 times the laboratory's and 0.3 times the chamber's. The
benchmark states that these values do not describe the real materials. The fitted comparison was
designed after the first result was seen, its rule was fixed before it ran, and it ran once. It
halves the closed-door error for T20 but not for EDT or C80.

### BRAS halls

Rooms CR3 (small hall of the Konzerthaus Berlin, 2350 m3 plus attic) and CR4 (Auditorium Maximum, TU
Berlin, 8650 m3) of [version 3](https://doi.org/10.14279/depositonce-6726.3) of the same benchmark,
traced as triangle meshes. Rules are in `validation/halls.json`; rules and predictions were committed
before any recording was read, and nothing was fitted. Two loudspeaker and five microphone positions
per hall, 500 Hz to 2 kHz.

| Published initial absorption | Bound | CR3 | CR4 |
|:--|--:|--:|--:|
| T20 | 10 % | 27.2 %, not met | 11.4 %, not met |
| EDT | 10 % | 14.6 %, not met | 12.6 %, not met |
| C80 | 2 dB | 1.16 dB, met | 1.44 dB, met |
| EDT closer than the same value at every seat | 14.5 %, 12.3 % | Not met | Not met |
| C80 closer than the same value at every seat | 1.17 dB, 1.59 dB | Met, by 0.01 dB | Met |

With the benchmark's fitted absorption T20 is 26 % and 17 % too long and EDT 16 % and 16 % too long,
so by the registered reading the tracer or its scattering is at fault, not only the materials. As in
the seminar room, that set was adjusted with Eyring's formula, which a hall with uneven absorption
need not follow, so it does not settle the cause. The largest single error is T20 at 500 Hz in CR3,
59 % with the initial set.

A comparison made after scoring points to the inputs instead. [Auralis](https://github.com/auralis-project/auralis),
a separate simulator, publishes results for the same halls, positions and materials. Means over ten
pairs, initial set, omnidirectional source, at 500 Hz, 1 kHz and 2 kHz:

| T20, s | CR3 | CR4 |
|:--|:--|:--|
| Recorded | 1.28, 1.34, 1.31 | 2.10, 2.11, 1.84 |
| This package | 2.03, 1.60, 1.31 | 2.34, 2.06, 1.49 |
| Auralis | 1.77, 1.38, 1.12 | 2.20, 2.04, 1.52 |
| Mean error of Auralis | 19.1 % | 9.4 % |

Its EDT errors are 17.0 % and 12.5 %. The two agree within 7 % in CR4; in CR3 this package gives 15 to
17 % longer T20 than Auralis, which is unexplained. Synthesis accounts for about 5 % of T20 at 500 Hz.
The registered result stands.

### York Minster Chapter House

An octagonal stone building, 5280 m3, with a [published](https://doi.org/10.3390/acoustics2010003) plan,
dimensions, surface areas, absorption and scattering, and
[18 recordings](https://doi.org/10.5281/zenodo.4040994) from two source positions (Alvarez-Morales, Lopez
and Alvarez-Corbacho). Rules, model and predictions were committed before the recordings they predict
were read; rules and assumptions are in `validation/york.json`.

| Mean error, 500 Hz to 2 kHz | Bound | Published absorption, 18 pairs | Fitted to T20 of one pair, other 17 predicted | Perfect model |
|:--|--:|--:|--:|--:|
| T20 | 10 % | 4.4 %, met | 2.4 %, met | 1.3 % |
| EDT | 10 % | 4.7 %, met | 4.7 %, met | 2.3 % |
| C80 | 2 dB | 0.94 dB, met | 0.95 dB, met | 0.72 dB |
| EDT closer than a position-blind model | | Not met (3.9 %) | Not met (2.9 %) | |
| C80 closer than a position-blind model | | Met (1.14 dB) | Met (1.28 dB) | |

The authors tuned the published absorption to the measured mean reverberation time with another
simulator, so T20 in the first column is not independent. The fit changed absorption by -13 %, -6 % and
-1 % at 500 Hz, 1 kHz and 2 kHz.

Decay times differ little between places in this room: reusing the fitted recording everywhere gives
1.9 % for T20 and 2.9 % for EDT, less than the tracer's errors. C80 does depend on place, and there the
tracer is closer. The result validates level and clarity in a simple stone room, not cave geometry or
cave materials.

### Munich underground station

A 120 m platform hall with published laser-calibrated geometry, two omnidirectional source positions
and five microphones ([Hladek and Seeber](https://doi.org/10.5281/zenodo.6025631), CC BY-NC 4.0).
Rules are in `validation/station.json`; they were written after reading the published average T30
and EDT, and before analysing a recording. Mean errors, 500 Hz to 2 kHz:

| | T20 | EDT | C80 |
|:--|--:|--:|--:|
| Bound | 10 % | 10 % | 2 dB |
| Published textbook absorption, scattering 0.1, ten pairs | 30 %, not met | 45 %, not met | 3.8 dB, not met |
| Measured mean given to every pair | 7 % | 22 % | 2.2 dB |
| Absorption fitted to the T20 of one pair, other nine predicted | 48 %, not met | 40 %, not met | 3.5 dB, not met |
| That one recording reused for the other nine | 12 % | 34 % | 4.1 dB |

The fit multiplied the published absorption by 0.42, 1.01 and 1.55 at 500, 1000 and 2000 Hz. T20 at
a single position is a poor target in a hall with parallel reflecting surfaces: matching it there
left the other positions no better predicted.

This is the second run of the fit. The first scaled only the scored bands, and sound from the
others leaked into them; it gave 46 %, 68 % and 7.9 dB. The rules did not change.

Found afterwards, so not a validation: half the published absorption with scattering 0.3 gives 8 %,
10 % and 0.65 dB over all ten pairs. Eyring's formula with the published absorption gives about
1.0 s at 1 kHz, against a measured T20 of 1.3 to 1.6 s, so those values absorb too much whatever
the simulator.

### FLAIR room

A nearly empty 5.0 by 4.8 by 2.7 m room at Lund University with a laser scan, two loudspeakers and
135 microphones ([Sundström et al.](https://doi.org/10.5281/zenodo.17037517), CC BY 4.0). Absorption
and scattering were fitted to T20, EDT and C80 together at three microphones, and the other 267
pairs predicted. The rules, in `validation/flair.json`, were written before a recording was analysed.

| Mean over 267 pairs, 500 Hz to 2 kHz | T20 | EDT | C80 |
|:--|--:|--:|--:|
| Bound | 10 % | 10 % | 2 dB |
| Predicted | 8.8 %, met | 17 %, not met | 1.2 dB, met |
| Mean of the three fitted recordings reused | 7.7 % | 18 % | 1.3 dB |

The position rule, at most half the error of reusing the fitted recordings, is not met for any
metric: the microphones cover one part of a small room, where sound differs little between places.

This is the second run. The first left the bands outside 500 Hz to 2 kHz without absorption, and
their sound leaked into the scored bands; it gave a 7 s T20 in a room measured at 0.3 s. The fitted
values and the rules did not change between the runs.

### Parpalló cave

A natural chamber open to the sky at one end, about 1000 m3. Geometry, positions and measured
values are read from [Jiménez, 2008](http://nojigon.webs.upv.es/pdf/2008-PFC-Jimenez-Cueva_del_Parpallo.pdf)
(Universitat Politècnica de València). The rules are in `validation/parpallo.json`. Absorption was
fitted to the reverberation time of one source-receiver pair, and predictions for the other five
were saved before their charts were opened. `node validation/parpallo-score.mjs` prints the result.

| Metric, mean over five pairs at 500 Hz to 2 kHz | Error | Bound | Position-blind model | Status |
|:--|--:|--:|--:|:--|
| Reverberation time (T20) | 17 % | 10 % | 24 % | Not met |
| EDT | 16 % | 10 % | 6 % | Not met |
| C50 | 2.6 dB | 2 dB | 2.2 dB | Not met |

No variant tried (positions moved 0.5 m, scattering 0.1 to 0.6, lower transducers, a smaller mouth)
meets a bound. For EDT and C50, assuming the fitted pair's values everywhere does better than the
tracer. The 2 kHz fit does not reach the measured time: with almost no absorption the model still
decays 15 % faster at the fitted pair. The site model treats the side gallery and the raised ledge
as solid rock and assumes transducer heights of 1.5 m.

### Chauvet Cave

`node validation/chauvet.mjs` compares procedural caves with the Chauvet Open IRs: pairs of
recordings about 1 m and 5 m from the source in nine places. Nothing in the model was fitted to
them, and both rules were written in `thresholds.json` before the recordings were analysed.

| Rule | Status |
|:--|:--|
| Low-frequency decay tilt of procedural caves falls inside the Chauvet range | Met; the range is wide, and the procedural caves sit in its upper half |
| Change of C80 with distance, relative to Barron's theory, matches | Not met: the medians agree within 0.5 dB, but 6 of 9 pairs fall inside the procedural range and 7 were required |

The recorded places vary more than the procedural caves do. Varying cave scale, ceiling and
floor mix by seed was tried for that reason and left the count at 6 of 9, so cave size is not
the cause; results after that change are not independent. This compares populations; it does
not predict any particular place in Chauvet.

Loudspeaker direction can account for the miss. The recordings used a directional loudspeaker and
the model's source is omnidirectional. With an assumed directional pattern, the count rises from
6 to 8 of 9 facing the receivers and to 7 of 9 facing random directions; the medians differ by
0.4 and 1.5 dB. Both would meet the rule, but they were run after the miss was seen and the
loudspeaker's real pattern and heading were not used, so the rule stays not met.

Impulse responses recorded at Chauvet Cave – Luna Valentin (Stanford CCRMA). The licence allows
research and non-commercial use and forbids redistributing the files or works derived from them,
so neither they nor their metrics are in this repository. The responses used by the CAVERN web
page are not open data; do not download them.

The two tunnel recordings at each position (one and four loudspeakers) differ by up to 30 % in
EDT, which bounds how closely any omnidirectional simulation can be scored.

Default rock absorption is fitted to the eight cave and mine recordings, so the last row is a
regression check on that fit, not independent evidence.

Geometry-matched validation in a natural cave needs one of:

- positions read from the maps in the Chauvet team's 2023 and 2024 reports, linked from
  https://ccrma.stanford.edu/chauvet, with an assumed ceiling: they give a scaled plan, speaker and
  microphone positions and the loudspeaker's directivity, but no ceiling heights;
- the survey plan and the S01-S03 / R01-R08 coordinates for the Es Culleram recordings
  ([Zenodo 10.5281/zenodo.22272277](https://doi.org/10.5281/zenodo.22272277), CC BY-NC-SA 4.0);
  the plan is in *La cueva santuario de es Culleram* (Universidad de Sevilla, 2022), chapter 2;
- the Songs of the Caves archive (Fazenda et al., JASA 142(3), 2017), which records plans and
  per-measurement positions for five Cantabrian caves.

A new site is a geometry function in `validation/sites.mjs`, an entry in
`validation/datasets.json`, and a call in `validation/evaluate.mjs`.


## Data licences

The MIT licence in `LICENSE` covers the code. Files in `validation/` that hold numbers derived
from recordings or published datasets keep the licence of their source. Licences are quoted from
the JSON files and from the sections above; where none is stated there, it says "not stated".

| File | Source | Licence |
|:--|:--|:--|
| `validation/datasets.json` | OpenAIR library, University of York (www.openairlib.net); index of the recordings used | CC BY 4.0, attribution www.openairlib.net |
| `validation/reference-metrics.json` | Metrics derived from the OpenAIR recordings | CC BY 4.0 (the OpenAIR licence) |
| `validation/calibration.json` | Absorption fitted to OpenAIR recordings of Maes Howe and the Innocent Railway Tunnel | CC BY 4.0 (the OpenAIR licence) |
| `validation/thresholds.json` | Written by the authors; the population range is derived from OpenAIR cave and mine recordings | CC BY 4.0 for the OpenAIR-derived values; not stated for the rest |
| `validation/bras.json`, `validation/bras-predictions.json` | BRAS scene 9, seminar room, Aspöck, Brinkmann, Ackermann, Weinzierl, Vorländer, https://doi.org/10.14279/depositonce-6726.2 | CC BY-SA 4.0 |
| `validation/halls.json`, `validation/halls-predictions.json` | BRAS rooms CR3 and CR4, same authors, https://doi.org/10.14279/depositonce-6726.3 | CC BY-SA 4.0 |
| `validation/bras8.json`, `validation/bras8-door-predictions.json`, `validation/bras8-predictions-*.json` | BRAS scene 8, laboratory room coupled to a reverberation chamber, same DOI | CC BY-SA 4.0 |
| `validation/york.json`, `validation/york.mjs`, `validation/york-predictions-*.json` | York Minster Chapter House, Alvarez-Morales, Lopez and Alvarez-Corbacho, https://doi.org/10.3390/acoustics2010003 and https://doi.org/10.5281/zenodo.4040994 | CC BY 4.0 (article); CC BY-NC-SA 4.0 in the recordings archive, CC BY 4.0 on its record page |
| `validation/station.json`, `validation/station-fitted.json`, `validation/station-predictions.json` | Hladek and Seeber, Underground station environment (Theresienstrasse, Munich), https://doi.org/10.5281/zenodo.6025631 | CC BY-NC 4.0 |
| `validation/flair.json`, `validation/flair-geometry.json`, `validation/flair-predictions.json` | Sundstrom, Elvander and Jakobsson, FLAIR (Lund University), https://doi.org/10.5281/zenodo.17037517 | CC BY 4.0 |
| `validation/parpallo.json`, `validation/parpallo-predictions.json` | J. Jimenez, Estudio de las Caracteristicas Acusticas de la Cueva del Parpallo, Universitat Politecnica de Valencia, 2008 | not stated |

The Chauvet Cave recordings and their metrics are not in this repository (see the Chauvet Cave
section above). The OpenAIR recordings fetched by `npm run fetch-data` go to `validation/data/`
and are not committed.
