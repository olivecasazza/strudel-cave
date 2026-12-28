# Model

## Model

- **Cave**: cellular automaton, largest connected chamber system, features thinner than two
  cells removed. Walls are the smoothed marching-squares contour.
- **Tracer**: Monte Carlo rays in seven octave bands (125 Hz to 8 kHz) with per-band surface
  absorption, specular or Lambert reflection by scattering coefficient, and ISO 9613-1 air
  absorption. The direct sound is added analytically.
- **Impulse response**: noise in third-octave bands shaped by the traced energy, decay rate
  interpolated between octave bands; the direct sound is a single filtered impulse.
- **Valid band**: geometric acoustics, 88 Hz to 11.3 kHz, and above the room's Schroeder
  frequency `2000 * sqrt(T / V)`. Below that the response is modal and is not modelled.

## Material data

Octave bands 125 Hz to 8 kHz.

| Surface | Absorption | Source |
|:--|:--|:--|
| Rock | 0.021 0.027 0.033 0.04 0.049 0.05 0.05 | Limestone wall, 0.04 at 1 kHz (Vorländer, *Auralization*, via the pyroomacoustics materials database); 125 Hz to 2 kHz follow the mean decay-rate spectrum of the eight cave and mine recordings |
| Dry sand | 0.15 0.35 0.40 0.50 0.55 0.80 0.80 | CATT `SAND1`, 100 mm, via the PTB absorption database, marked unverified there; 8 kHz repeats 4 kHz |
| Water | 0.01 0.01 0.01 0.01 0.02 0.02 0.02 | ODEON, via the PTB absorption database |

Scattering: 0.4 for rock walls and ceiling, because the contour does not resolve roughness
(ODEON manual, rough structures 0.3 to 0.5 m deep: 0.4 to 0.5); 0.3 rock floor, 0.2 sand,
0.02 water.

Air absorption: ISO 9613-1, checked against ISO 9613-2 Table 2. Just-noticeable differences:
ISO 3382-1 Table A.1 (5 % for EDT and T30, 1 dB for C80, 0.05 for D50, 10 ms for Ts).
