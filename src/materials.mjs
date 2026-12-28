import { OCTAVE_BANDS } from './metrics.mjs';
import { FLOOR_ROCK, FLOOR_SAND, FLOOR_WATER } from './generate.mjs';

export { OCTAVE_BANDS };

/**
 * ISO 9613-1 pure-tone atmospheric absorption coefficient in dB/m.
 * f in Hz, temperature in degrees C, relative humidity in percent, pressure in kPa.
 */
export function airAbsorptionDbPerM(f, temperatureC = 20, humidityPct = 50, pressureKpa = 101.325) {
  const T = temperatureC + 273.15;
  const T0 = 293.15;
  const T01 = 273.16;
  const pr = 101.325;
  const pa = pressureKpa;
  const C = -6.8346 * Math.pow(T01 / T, 1.261) + 4.6151;
  const h = humidityPct * Math.pow(10, C) * (pr / pa);
  const frO = (pa / pr) * (24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h));
  const frN =
    (pa / pr) * Math.pow(T / T0, -0.5) * (9 + 280 * h * Math.exp(-4.17 * (Math.pow(T / T0, -1 / 3) - 1)));
  return (
    8.686 *
    f *
    f *
    (1.84e-11 * (pr / pa) * Math.sqrt(T / T0) +
      Math.pow(T / T0, -2.5) *
        ((0.01275 * Math.exp(-2239.1 / T)) / (frO + (f * f) / frO) +
          (0.1068 * Math.exp(-3352 / T)) / (frN + (f * f) / frN)))
  );
}

/** Energy attenuation per metre, per octave band: exp(-m d) multiplies sound energy. */
export function airEnergyCoefficients({ temperature = 20, humidity = 50, pressure = 101.325 } = {}) {
  return OCTAVE_BANDS.map((f) => (airAbsorptionDbPerM(f, temperature, humidity, pressure) * Math.LN10) / 10);
}

/** A surface: energy absorption per octave band and a band-independent scattering coefficient. */
export function surface(alpha, scatter) {
  const a = Array.isArray(alpha) ? alpha.slice() : OCTAVE_BANDS.map(() => alpha);
  if (a.length !== OCTAVE_BANDS.length) throw new Error(`alpha needs ${OCTAVE_BANDS.length} octave bands`);
  for (const v of a) if (!(v >= 0 && v <= 1)) throw new Error(`absorption ${v} outside [0, 1]`);
  if (!(scatter >= 0 && scatter <= 1)) throw new Error(`scattering ${scatter} outside [0, 1]`);
  return { alpha: Float64Array.from(a), scatter };
}

/** The same surface on walls, ceiling and every floor type. */
export function uniformMaterials(alpha, scatter) {
  const s = surface(alpha, scatter);
  return { wall: s, ceiling: s, floor: { [FLOOR_ROCK]: s, [FLOOR_SAND]: s, [FLOOR_WATER]: s } };
}

// Octave-band absorption, 125 Hz to 8 kHz. Sources in docs/model.md.
// Cave rock: limestone-wall value at 1 kHz, with 125 Hz - 2 kHz following the mean decay-rate
// spectrum of eight cave and mine recordings; 4 and 8 kHz stay at the table value because air
// absorption, modelled separately, carries part of the measured high-frequency loss.
const LIMESTONE = [0.021, 0.027, 0.033, 0.04, 0.049, 0.05, 0.05];
const DRY_SAND = [0.15, 0.35, 0.4, 0.5, 0.55, 0.8, 0.8];
const WATER = [0.01, 0.01, 0.01, 0.01, 0.02, 0.02, 0.02];

/**
 * Cave defaults: limestone walls and ceiling, scattering 0.4 because the contour does not
 * resolve wall roughness; sand and water floors.
 */
export const DEFAULT_MATERIALS = {
  wall: surface(LIMESTONE, 0.4),
  ceiling: surface(LIMESTONE, 0.4),
  floor: {
    [FLOOR_ROCK]: surface(LIMESTONE, 0.3),
    [FLOOR_SAND]: surface(DRY_SAND, 0.2),
    [FLOOR_WATER]: surface(WATER, 0.02),
  },
};

export { FLOOR_ROCK, FLOOR_SAND, FLOOR_WATER };
