import test from 'node:test';
import assert from 'node:assert/strict';
import { airAbsorptionDbPerM, airEnergyCoefficients, surface, DEFAULT_MATERIALS } from '../src/materials.mjs';

const dbPerKm = (f, T, RH) => airAbsorptionDbPerM(f, T, RH) * 1000;
const near = (actual, expected, relTol, label) =>
  assert.ok(Math.abs(actual / expected - 1) <= relTol, `${label}: ${actual} vs ${expected}`);

// ISO 9613-1 Eq. (5) at nominal octave frequencies, 101.325 kPa. Two independent
// implementations agree on the 20 C / 50 % row (phonometry docs, dBCAD); 10 C / 70 % is dBCAD.
const NOMINAL = [125, 250, 500, 1000, 2000, 4000, 8000];
const EQ5_20C_50 = [0.44, 1.31, 2.728, 4.665, 9.887, 29.665, 105.29];
const EQ5_10C_70 = [0.406, 1.038, 1.924, 3.658, 9.701, 33.058, 118.38];

// ISO 9613-2 Table 2 as printed, at exact midbands 1000 * 10^(k/10). Printed to 0.1 dB/km.
const MIDBAND = [125.89, 251.19, 501.19, 1000, 1995.26, 3981.07, 7943.28];
const TABLE2_15C_80 = [0.3, 1.1, 2.4, 4.1, 8.3, 23.7, 82.8];
const TABLE2_10C_70 = [0.4, 1.0, 1.9, 3.7, 9.7, 32.8, 117.0];
const TABLE2_20C_70 = [0.3, 1.1, 2.8, 5.0, 9.0, 22.9, 76.6];
const TABLE2_15C_50 = [0.5, 1.2, 2.2, 4.2, 10.8, 36.2, 129.0];

test('air absorption matches ISO 9613-1 Eq. (5) evaluations at nominal frequencies', () => {
  NOMINAL.forEach((f, i) => {
    near(dbPerKm(f, 20, 50), EQ5_20C_50[i], 0.006, `20C/50% ${f} Hz`);
    near(dbPerKm(f, 10, 70), EQ5_10C_70[i], 0.006, `10C/70% ${f} Hz`);
  });
});

test('air absorption matches printed ISO 9613-2 Table 2 at exact midbands', () => {
  MIDBAND.forEach((f, i) => {
    for (const [T, RH, row] of [
      [15, 80, TABLE2_15C_80],
      [10, 70, TABLE2_10C_70],
      [20, 70, TABLE2_20C_70],
      [15, 50, TABLE2_15C_50],
    ]) {
      const got = dbPerKm(f, T, RH);
      // Printed values are rounded to 0.1 dB/km.
      assert.ok(Math.abs(got - row[i]) <= 0.06 + 0.005 * row[i], `${T}C/${RH}% ${f} Hz: ${got} vs ${row[i]}`);
    }
  });
});

test('humidity is load-bearing: the 4 kHz printed rows differ by 1.5x between 50 and 80 % RH', () => {
  const printedRatio = TABLE2_15C_50[5] / TABLE2_15C_80[5];
  assert.ok(printedRatio > 1.4, `table ratio ${printedRatio}`);
  const modelRatio = dbPerKm(MIDBAND[5], 15, 50) / dbPerKm(MIDBAND[5], 15, 80);
  assert.ok(Math.abs(modelRatio / printedRatio - 1) < 0.05, `model ratio ${modelRatio}`);
  // A humidity-independent model has ratio 1 and so fails the same pin.
  assert.ok(Math.abs(1 / printedRatio - 1) > 0.05);
});

test('energy coefficients are exp(-m d) rates from the dB/m values', () => {
  const m = airEnergyCoefficients({ temperature: 20, humidity: 50 });
  // 10 log10(e^(m d)) dB lost over d metres equals alpha d.
  NOMINAL.forEach((f, i) => near((m[i] * 10) / Math.LN10, airAbsorptionDbPerM(f, 20, 50), 1e-12, `band ${f}`));
});

test('surfaces reject out-of-range coefficients', () => {
  assert.throws(() => surface(1.2, 0.1), /absorption/);
  assert.throws(() => surface(0.1, 1.5), /scattering/);
  assert.throws(() => surface([0.1, 0.2], 0.1), /octave bands/);
});

test('default materials are physical: sand absorbs more than rock, water is nearly reflective', () => {
  const rock = DEFAULT_MATERIALS.floor[0].alpha;
  const sand = DEFAULT_MATERIALS.floor[1].alpha;
  const water = DEFAULT_MATERIALS.floor[2].alpha;
  for (let b = 0; b < 7; b++) {
    assert.ok(sand[b] > rock[b]);
    assert.ok(water[b] <= 0.02);
  }
});
