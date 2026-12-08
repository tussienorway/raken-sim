export interface AtmosphereState {
  temperatureK: number;
  pressurePa: number;
  densityKgM3: number;
  speedOfSoundMs: number;
}

const SEA_LEVEL_T = 288.15; // K
const SEA_LEVEL_P = 101325; // Pa
const LAPSE_RATE = 0.0065; // K/m
const R_AIR = 287.058; // J/(kg·K)
const G_ACCEL = 9.80665;
const GAMMA = 1.4;

export function sampleAtmosphere(altitudeMeters: number): AtmosphereState {
  const h = Math.max(-100, Math.min(11000, altitudeMeters));
  const temperatureK = SEA_LEVEL_T - LAPSE_RATE * h;
  const exponent = G_ACCEL / (R_AIR * LAPSE_RATE);
  const pressurePa = SEA_LEVEL_P * Math.pow(temperatureK / SEA_LEVEL_T, exponent);
  const densityKgM3 = pressurePa / (R_AIR * temperatureK);
  const speedOfSoundMs = Math.sqrt(GAMMA * R_AIR * temperatureK);
  return {
    temperatureK,
    pressurePa,
    densityKgM3,
    speedOfSoundMs,
  };
}
